import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from './client.ts';
import { agentGrants, agentRuns, tasks } from './schema.ts';
import {
  createTestDatabase,
  insertAgent,
  insertRepository,
  insertRun,
  insertTask,
  PG,
  pgErrorCode,
} from './testing.ts';

let db: Database;
let drop: () => Promise<void>;

beforeAll(async () => {
  ({ db, drop } = await createTestDatabase());
});
afterAll(async () => {
  await drop();
});

async function expectPgError(promise: Promise<unknown>, code: string) {
  const error = await promise.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(error, 'expected the query to fail').toBeDefined();
  expect(pgErrorCode(error)).toBe(code);
}

describe('database foundation', () => {
  it('connects to a migrated PostgreSQL 18 database', async () => {
    // server_version_num is e.g. 180007 for 18.7, so it compares as a number.
    const result = await db.execute<{ version_num: number }>(
      sql`select current_setting('server_version_num')::int as version_num`,
    );
    expect(result.rows[0]?.version_num).toBeGreaterThanOrEqual(180000);
  });

  it('generates prefixed, time-ordered IDs', async () => {
    const repo = await insertRepository(db);
    const first = await insertTask(db, repo.id);
    const second = await insertTask(db, repo.id);
    expect(repo.id).toMatch(/^repo_[0-9a-f]{32}$/);
    expect(first.id).toMatch(/^task_[0-9a-f]{32}$/);
    expect(first.id < second.id).toBe(true); // UUIDv7 sorts by creation time
  });
});

describe('tasks', () => {
  it('cannot be created twice for the same issue (sync is idempotent)', async () => {
    const repo = await insertRepository(db);
    await insertTask(db, repo.id, { issueNumber: 42 });
    await expectPgError(insertTask(db, repo.id, { issueNumber: 42 }), PG.UNIQUE_VIOLATION);
  });

  it('must belong to an existing repository', async () => {
    await expectPgError(insertTask(db, 'repo_does_not_exist'), PG.FOREIGN_KEY_VIOLATION);
  });

  it('rejects unknown statuses', async () => {
    const repo = await insertRepository(db);
    const task = await insertTask(db, repo.id);
    await expectPgError(
      db.execute(sql`update tasks set status = 'BOGUS' where id = ${task.id}`),
      PG.CHECK_VIOLATION,
    );
    const [unchanged] = await db.select().from(tasks).where(eq(tasks.id, task.id));
    expect(unchanged?.status).toBe('OPEN');
  });
});

describe('agent runs', () => {
  async function taskAndAgent() {
    const repo = await insertRepository(db);
    return { task: await insertTask(db, repo.id), agent: await insertAgent(db) };
  }

  it('start in INVESTIGATING', async () => {
    const { task, agent } = await taskAndAgent();
    expect((await insertRun(db, task.id, agent.id)).state).toBe('INVESTIGATING');
  });

  it('allow only one active run per task', async () => {
    const { task, agent } = await taskAndAgent();
    const other = await insertAgent(db);
    await insertRun(db, task.id, agent.id);
    await expectPgError(insertRun(db, task.id, other.id), PG.UNIQUE_VIOLATION);
  });

  it('allow a new run once the previous one has ended', async () => {
    const { task, agent } = await taskAndAgent();
    const first = await insertRun(db, task.id, agent.id);
    await db
      .update(agentRuns)
      .set({ state: 'ABANDONED', endedAt: new Date() })
      .where(eq(agentRuns.id, first.id));
    const second = await insertRun(db, task.id, agent.id);
    expect(second.state).toBe('INVESTIGATING');
  });

  it('reject states that do not exist', async () => {
    const { task, agent } = await taskAndAgent();
    await expectPgError(
      db.execute(
        sql`insert into agent_runs (task_id, agent_id, state) values (${task.id}, ${agent.id}, 'VERIFYING')`,
      ),
      PG.CHECK_VIOLATION,
    );
  });
});

describe('agent grants', () => {
  it('accept only known scopes', async () => {
    const repo = await insertRepository(db);
    const agent = await insertAgent(db);
    await expectPgError(
      db.execute(
        sql`insert into agent_grants (agent_id, repository_id, scopes, granted_by)
            values (${agent.id}, ${repo.id}, array['repo:read', 'pull_request:merge'], 'test')`,
      ),
      PG.CHECK_VIOLATION,
    );
  });

  it('are unique per agent and repository', async () => {
    const repo = await insertRepository(db);
    const agent = await insertAgent(db);
    const grant = {
      agentId: agent.id,
      repositoryId: repo.id,
      scopes: ['repo:read' as const],
      grantedBy: 'test',
    };
    await db.insert(agentGrants).values(grant);
    await expectPgError(db.insert(agentGrants).values(grant), PG.UNIQUE_VIOLATION);
  });
});
