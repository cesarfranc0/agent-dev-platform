import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { createDatabase, runMigrations, type Database } from './client.ts';
import { agentRuns, agents, repositories, tasks } from './schema.ts';

/**
 * Test-database helpers for integration tests.
 *
 * Strategy: migrate one template database per test run, then give every test
 * file its own copy (CREATE DATABASE … TEMPLATE …). Copies are fast, isolated,
 * and safe to use in parallel.
 */

export const TEMPLATE_DATABASE = 'adp_test_template';
const TEST_DATABASE_PREFIX = 'adp_test_';

/** Admin connection (to the "postgres" database) used to create and drop test databases. */
export function testAdminUrl(env: Record<string, string | undefined> = process.env): string {
  return env['TEST_DATABASE_URL'] ?? 'postgres://postgres:postgres@localhost:5432/postgres';
}

function urlFor(adminUrl: string, database: string): string {
  const url = new URL(adminUrl);
  url.pathname = `/${database}`;
  return url.toString();
}

async function withAdmin<T>(adminUrl: string, fn: (client: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: adminUrl });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

/** Run once per test run (Vitest global setup): rebuild and migrate the template. */
export async function prepareTemplateDatabase(adminUrl = testAdminUrl()): Promise<void> {
  await withAdmin(adminUrl, async (admin) => {
    // Remove copies left behind by crashed runs. Names are ours: prefix + hex.
    const leftovers = await admin.query<{ datname: string }>(
      `select datname from pg_database where datname like '${TEST_DATABASE_PREFIX}%'`,
    );
    for (const { datname } of leftovers.rows) {
      await admin.query(`drop database if exists "${datname}" with (force)`);
    }
    await admin.query(`create database "${TEMPLATE_DATABASE}"`);
  });
  const { db, close } = createDatabase(urlFor(adminUrl, TEMPLATE_DATABASE));
  try {
    await runMigrations(db);
  } finally {
    await close();
  }
}

/** A fresh, migrated, empty database for one test file. Call `drop()` in afterAll. */
export async function createTestDatabase(
  adminUrl = testAdminUrl(),
): Promise<{ db: Database; drop: () => Promise<void> }> {
  const name = `${TEST_DATABASE_PREFIX}${randomUUID().replaceAll('-', '').slice(0, 16)}`;
  await withAdmin(adminUrl, (admin) =>
    admin.query(`create database "${name}" template "${TEMPLATE_DATABASE}"`),
  );
  const { db, close } = createDatabase(urlFor(adminUrl, name));
  return {
    db,
    drop: async () => {
      await close();
      await withAdmin(adminUrl, (admin) =>
        admin.query(`drop database if exists "${name}" with (force)`),
      );
    },
  };
}

/** The PostgreSQL error code (e.g. 23505 unique_violation) of a failed query, if any. */
export function pgErrorCode(error: unknown): string | undefined {
  // Drizzle wraps driver errors; the pg error may be the error itself or its cause.
  for (let e: unknown = error; e && typeof e === 'object'; e = (e as { cause?: unknown }).cause) {
    const code = (e as { code?: unknown }).code;
    if (typeof code === 'string' && /^[0-9A-Z]{5}$/.test(code)) return code;
  }
  return undefined;
}

export const PG = {
  UNIQUE_VIOLATION: '23505',
  FOREIGN_KEY_VIOLATION: '23503',
  CHECK_VIOLATION: '23514',
  INSUFFICIENT_PRIVILEGE: '42501',
} as const;

// ── Factories: insert valid rows with sensible defaults ─────────────────────
let counter = 0;
const next = () => ++counter;

export async function insertRepository(
  db: Database,
  overrides: Partial<typeof repositories.$inferInsert> = {},
) {
  const n = next();
  const [row] = await db
    .insert(repositories)
    .values({
      githubRepoId: 1_000_000 + n,
      owner: 'demo-owner',
      name: `demo-repo-${n}`,
      defaultBranch: 'main',
      commands: { test: ['npx', 'vitest', 'run'] },
      ...overrides,
    })
    .returning();
  return row!;
}

export async function insertAgent(
  db: Database,
  overrides: Partial<typeof agents.$inferInsert> = {},
) {
  const [row] = await db
    .insert(agents)
    .values({ name: `agent-${next()}`, kind: 'scripted', ...overrides })
    .returning();
  return row!;
}

export async function insertTask(
  db: Database,
  repositoryId: string,
  overrides: Partial<typeof tasks.$inferInsert> = {},
) {
  const n = next();
  const [row] = await db
    .insert(tasks)
    .values({
      repositoryId,
      issueNumber: n,
      issueNodeId: `I_node_${n}`,
      title: `Issue ${n}`,
      bodySnapshot: 'Steps to reproduce…',
      bodySha256: 'a'.repeat(64),
      snapshotAt: new Date(),
      ...overrides,
    })
    .returning();
  return row!;
}

export async function insertRun(
  db: Database,
  taskId: string,
  agentId: string,
  overrides: Partial<typeof agentRuns.$inferInsert> = {},
) {
  const [row] = await db
    .insert(agentRuns)
    .values({ taskId, agentId, ...overrides })
    .returning();
  return row!;
}
