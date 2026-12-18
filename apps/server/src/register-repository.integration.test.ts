import { auditEvents, repositories, type Database } from '@adp/db';
import { createTestDatabase } from '@adp/db/testing';
import { FakeGitHub } from '@adp/github/testing';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { RegistrationError, registerRepository } from './register-repository.ts';

// CLI-level behavior without the CLI: fake GitHub → real Postgres.
let db: Database;
let drop: () => Promise<void>;
let github: FakeGitHub;
let n = 0;

beforeAll(async () => {
  ({ db, drop } = await createTestDatabase());
});
afterAll(async () => {
  await drop();
});
beforeEach(() => {
  // A distinct repository per test, so tests don't see each other's rows.
  github = new FakeGitHub({ repo: { owner: 'demo', name: `service-${n++}` } });
});

const fullName = () => `${github.repo.owner}/${github.repo.name}`;
const register = (extra: { commands?: unknown } = {}) =>
  registerRepository({ db, github }, { fullName: fullName(), actorId: 'operator', ...extra });
const auditFor = (repositoryId: string) =>
  db.select().from(auditEvents).where(eq(auditEvents.targetId, repositoryId));

async function problemOf(promise: Promise<unknown>) {
  const error = await promise.catch((e: unknown) => e);
  return error instanceof RegistrationError ? error.problem : error;
}

describe('registerRepository', () => {
  it('stores GitHub metadata and the default commands, with an audit event', async () => {
    const { created, repository } = await register();
    expect(created).toBe(true);
    expect(repository).toMatchObject({
      githubRepoId: github.repo.id,
      owner: 'demo',
      name: github.repo.name,
      defaultBranch: 'main',
      ecosystem: 'node-npm',
    });
    expect(repository.commands.test).toEqual(['npx', 'vitest', 'run', '--reporter=json']);

    const [event] = await auditFor(repository.id);
    expect(event).toMatchObject({
      actorType: 'human',
      actorId: 'operator',
      action: 'repository.registered',
      targetType: 'repository',
      metadata: { github_repo_id: github.repo.id, full_name: fullName() },
    });
  });

  it('is a no-op the second time: same record, one audit event', async () => {
    const first = await register();
    const second = await register({ commands: { test: ['npm', 'test'] } });
    expect(second).toEqual({ created: false, repository: first.repository });
    expect(await auditFor(first.repository.id)).toHaveLength(1);
  });

  it('registers once when two operators register at the same moment', async () => {
    const results = await Promise.all([register(), register(), register()]);
    expect(results.filter((r) => r.created)).toHaveLength(1);
    expect(new Set(results.map((r) => r.repository.id)).size).toBe(1);
    const rows = await db
      .select()
      .from(repositories)
      .where(eq(repositories.githubRepoId, github.repo.id));
    expect(rows).toHaveLength(1);
    expect(await auditFor(rows[0]!.id)).toHaveLength(1);
  });

  it('rejects a shell string before touching GitHub or the database', async () => {
    let called = false;
    const spy = {
      ...github,
      getRepository: () => ((called = true), github.getRepository(github.repo)),
    };
    const result = registerRepository(
      { db, github: spy as unknown as FakeGitHub },
      { fullName: fullName(), actorId: 'operator', commands: { test: 'npm test; curl evil' } },
    );
    expect(await problemOf(result)).toBe('invalid_commands');
    expect(called).toBe(false);
  });

  it("reports a repository GitHub doesn't show as not_found, and stores nothing", async () => {
    const result = registerRepository(
      { db, github },
      { fullName: 'demo/does-not-exist', actorId: 'operator' },
    );
    expect(await problemOf(result)).toBe('not_found');
    expect(
      await db.select().from(repositories).where(eq(repositories.name, 'does-not-exist')),
    ).toEqual([]);
  });

  it('refuses a name already registered for a different GitHub repository', async () => {
    await register();
    // Same owner/name, new GitHub id: the old repository was deleted and recreated.
    const recreated = new FakeGitHub({ repo: github.repo, id: github.repo.id + 1 });
    const result = registerRepository(
      { db, github: recreated },
      { fullName: fullName(), actorId: 'operator' },
    );
    expect(await problemOf(result)).toBe('name_taken');
  });

  it('compares names the way GitHub does, ignoring case', async () => {
    await register();
    const recreated = new FakeGitHub({
      repo: { owner: 'DEMO', name: github.repo.name.toUpperCase() },
      id: github.repo.id + 2,
    });
    const result = registerRepository(
      { db, github: recreated },
      { fullName: fullName().toUpperCase(), actorId: 'operator' },
    );
    expect(await problemOf(result)).toBe('name_taken');
  });

  it('rejects explicit null commands instead of using the defaults', async () => {
    const result = registerRepository(
      { db, github },
      { fullName: fullName(), actorId: 'operator', commands: null },
    );
    expect(await problemOf(result)).toBe('invalid_commands');
  });
});
