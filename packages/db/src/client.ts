import { join } from 'node:path';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import { z } from 'zod';
import * as schema from './schema.ts';

export type Database = NodePgDatabase<typeof schema>;

const DatabaseUrl = z
  .string({ error: 'DATABASE_URL is not set. Copy .env.example to .env, or export it.' })
  .regex(/^postgres(ql)?:\/\//, 'DATABASE_URL must start with postgres:// or postgresql://');

/**
 * Reads and validates the connection string at startup, so a missing or
 * malformed DATABASE_URL fails immediately with a clear message instead of on
 * the first query.
 */
export function loadDatabaseUrl(env: Record<string, string | undefined> = process.env): string {
  const result = DatabaseUrl.safeParse(env['DATABASE_URL']);
  if (!result.success) throw new Error(result.error.issues.map((i) => i.message).join('; '));
  return result.data;
}

export function createDatabase(url: string): { db: Database; close: () => Promise<void> } {
  const pool = new pg.Pool({ connectionString: url, max: 10 });
  return { db: drizzle(pool, { schema }), close: () => pool.end() };
}

export const MIGRATIONS_FOLDER = join(import.meta.dirname, '..', 'migrations');

export async function runMigrations(db: Database): Promise<void> {
  await migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });
}

/** The Postgres error code (e.g. '23505') of a failed query, if it is a database error. */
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
