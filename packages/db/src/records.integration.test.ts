import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from './client.ts';
import { auditEvents, pullRequests, runPlans, sandboxSessions, toolCalls } from './schema.ts';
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

/** A repository, agent, task and active run to attach records to. */
async function newRun() {
  const repo = await insertRepository(db);
  const agent = await insertAgent(db);
  const task = await insertTask(db, repo.id);
  const run = await insertRun(db, task.id, agent.id);
  return { repo, agent, run };
}

const plan = (runId: string, version: number) => ({
  runId,
  version,
  summary: 'Normalize email case.',
  rootCauseHypothesis: 'Case-sensitive comparison.',
  filesToChange: ['src/auth.ts'],
  testStrategy: 'Regression test.',
  reproduction: { kind: 'failing_test', verification_run_id: 'vr_1' },
});

describe('run plans', () => {
  it('keep every revision, numbered per run', async () => {
    const { run } = await newRun();
    await db.insert(runPlans).values([plan(run.id, 1), plan(run.id, 2)]);
    await expectPgError(db.insert(runPlans).values(plan(run.id, 2)), PG.UNIQUE_VIOLATION);
    await expectPgError(db.insert(runPlans).values(plan(run.id, 0)), PG.CHECK_VIOLATION);
  });
});

describe('tool calls', () => {
  const call = (agentId: string, overrides: Partial<typeof toolCalls.$inferInsert> = {}) => ({
    requestId: 'req_1',
    agentId,
    toolName: 'create_commit',
    toolVersion: '0.1.0',
    input: { message: 'fix' },
    status: 'ok' as const,
    durationMs: 12,
    ...overrides,
  });

  it('require an error code exactly when the call failed', async () => {
    const { agent } = await newRun();
    await db
      .insert(toolCalls)
      .values(call(agent.id, { status: 'error', errorCode: 'GITHUB_UNAVAILABLE' }));
    await expectPgError(
      db.insert(toolCalls).values(call(agent.id, { status: 'error' })),
      PG.CHECK_VIOLATION,
    );
    await expectPgError(
      db.insert(toolCalls).values(call(agent.id, { errorCode: 'GITHUB_UNAVAILABLE' })),
      PG.CHECK_VIOLATION,
    );
  });

  it('allow retrying a failed call with the same idempotency key', async () => {
    const { agent } = await newRun();
    const key = { idempotencyKey: 'commit-attempt-1' };
    await db
      .insert(toolCalls)
      .values(call(agent.id, { ...key, status: 'error', errorCode: 'GITHUB_UNAVAILABLE' }));
    await db.insert(toolCalls).values(call(agent.id, key)); // the retry succeeds
  });

  it('never record two successful calls for one idempotency key', async () => {
    const { agent } = await newRun();
    const key = { idempotencyKey: 'commit-attempt-2' };
    await db.insert(toolCalls).values(call(agent.id, key));
    await expectPgError(db.insert(toolCalls).values(call(agent.id, key)), PG.UNIQUE_VIOLATION);
  });
});

describe('sandbox sessions', () => {
  const session = (runId: string) => ({
    runId,
    provider: 'docker' as const,
    limits: { memory_mb: 2048 },
  });

  it('allow only one live sandbox per run', async () => {
    const { run } = await newRun();
    const [first] = await db.insert(sandboxSessions).values(session(run.id)).returning();
    await expectPgError(db.insert(sandboxSessions).values(session(run.id)), PG.UNIQUE_VIOLATION);

    await db
      .update(sandboxSessions)
      .set({ status: 'destroyed', destroyedAt: new Date(), destroyReason: 'run finished' })
      .where(eq(sandboxSessions.id, first!.id));
    await db.insert(sandboxSessions).values(session(run.id)); // allowed after the first is destroyed
  });
});

describe('verification runs', () => {
  it('reject unknown kinds', async () => {
    const { run } = await newRun();
    // Raw SQL bypasses TypeScript, like a buggy query or a manual edit would.
    await expectPgError(
      db.execute(
        sql`insert into verification_runs (run_id, kind, status, workspace_tree_hash, summary)
            values (${run.id}, 'vibes', 'passed', ${'a'.repeat(40)}, '{}')`,
      ),
      PG.CHECK_VIOLATION,
    );
  });
});

describe('pull requests', () => {
  const pr = (runId: string, repositoryId: string, number: number) => ({
    runId,
    repositoryId,
    number,
    url: `https://github.com/demo/repo/pull/${number}`,
    headSha: 'b'.repeat(40),
    draft: false,
  });

  it('allow one pull request per run and one row per PR number in a repository', async () => {
    const { repo, run } = await newRun();
    await db.insert(pullRequests).values(pr(run.id, repo.id, 7));
    await expectPgError(
      db.insert(pullRequests).values(pr(run.id, repo.id, 8)),
      PG.UNIQUE_VIOLATION,
    );

    const other = await insertRun(
      db,
      (await insertTask(db, repo.id)).id,
      (await insertAgent(db)).id,
    );
    await expectPgError(
      db.insert(pullRequests).values(pr(other.id, repo.id, 7)),
      PG.UNIQUE_VIOLATION,
    );
  });
});

describe('audit events', () => {
  const event = (overrides: Partial<typeof auditEvents.$inferInsert> = {}) => ({
    actorType: 'agent' as const,
    actorId: 'agent_1',
    action: 'branch.created',
    targetType: 'branch',
    targetId: 'agent/task-1-abc',
    ...overrides,
  });

  it('can be inserted and read', async () => {
    const [row] = await db.insert(auditEvents).values(event()).returning();
    expect(row?.id).toMatch(/^evt_/);
    expect(row?.metadata).toEqual({});
  });

  it('require actions shaped like "object.verb"', async () => {
    await expectPgError(
      db.insert(auditEvents).values(event({ action: 'branchXcreated' })),
      PG.CHECK_VIOLATION,
    );
    await expectPgError(
      db.insert(auditEvents).values(event({ action: 'Branch.Created' })),
      PG.CHECK_VIOLATION,
    );
  });

  it('cannot be updated', async () => {
    const [row] = await db.insert(auditEvents).values(event()).returning();
    await expectPgError(
      db.update(auditEvents).set({ action: 'branch.deleted' }).where(eq(auditEvents.id, row!.id)),
      PG.INSUFFICIENT_PRIVILEGE,
    );
  });

  it('cannot be deleted', async () => {
    const [row] = await db.insert(auditEvents).values(event()).returning();
    await expectPgError(
      db.delete(auditEvents).where(eq(auditEvents.id, row!.id)),
      PG.INSUFFICIENT_PRIVILEGE,
    );
  });

  it('cannot be truncated', async () => {
    await db.insert(auditEvents).values(event());
    await expectPgError(db.execute(sql`truncate audit_events`), PG.INSUFFICIENT_PRIVILEGE);
    const [count] = await db.select({ n: sql<number>`count(*)::int` }).from(auditEvents);
    expect(count?.n).toBeGreaterThan(0);
  });
});
