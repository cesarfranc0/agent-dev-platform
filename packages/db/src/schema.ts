import { ACTIVE_RUN_STATES, RUN_STATES, SCOPES, TASK_STATUSES } from '@adp/contracts';
import { sql, type SQL } from 'drizzle-orm';
import {
  bigint,
  check,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

/**
 * Platform database schema (PLAN §C). F0.3a: identity, tasks and runs.
 * Execution records and the audit log follow in F0.3b.
 *
 * Conventions:
 * - IDs are text like "run_0193…": a type prefix + a time-ordered UUIDv7
 *   (PostgreSQL 18). The prefix lets humans and agents spot a task_id passed
 *   where a run_id was expected.
 * - Enumerations are text columns with CHECK constraints built from the same
 *   constants the contracts use, so the database and the API cannot disagree.
 * - Foreign keys use the default NO ACTION: history is never deleted by cascade.
 */

function prefixedId(prefix: string) {
  return text('id')
    .primaryKey()
    .default(sql.raw(`'${prefix}_' || replace(uuidv7()::text, '-', '')`));
}

/** `'A', 'B'` for a CHECK or WHERE clause. Values are our own constants, never user input. */
function sqlList(values: readonly string[]): SQL {
  for (const v of values)
    if (!/^[A-Za-z_:-]+$/.test(v)) throw new Error(`Unsafe SQL literal: ${v}`);
  return sql.raw(values.map((v) => `'${v}'`).join(', '));
}

const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();
const updatedAt = () => timestamp('updated_at', { withTimezone: true }).notNull().defaultNow();

export const AGENT_KINDS = ['external', 'reference', 'scripted'] as const;
export const AGENT_STATUSES = ['active', 'disabled'] as const;

// ── Repositories ────────────────────────────────────────────────────────────
export const repositories = pgTable(
  'repositories',
  {
    id: prefixedId('repo'),
    githubRepoId: bigint('github_repo_id', { mode: 'number' }).notNull().unique(),
    owner: text('owner').notNull(),
    name: text('name').notNull(),
    defaultBranch: text('default_branch').notNull(),
    ecosystem: text('ecosystem').notNull().default('node-npm'),
    /** Approved commands as argv arrays, e.g. {"test": ["npx", "vitest", "run"]}. Operator-controlled. */
    commands: jsonb('commands').$type<Record<string, string[]>>().notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('repositories_owner_name_unique').on(t.owner, t.name),
    check('repositories_ecosystem_check', sql`${t.ecosystem} in ('node-npm')`),
  ],
);

// ── Agents, credentials, grants ─────────────────────────────────────────────
export const agents = pgTable(
  'agents',
  {
    id: prefixedId('agent'),
    name: text('name').notNull().unique(),
    kind: text('kind', { enum: AGENT_KINDS }).notNull(),
    status: text('status', { enum: AGENT_STATUSES }).notNull().default('active'),
    createdAt: createdAt(),
  },
  (t) => [
    check('agents_kind_check', sql`${t.kind} in (${sqlList(AGENT_KINDS)})`),
    check('agents_status_check', sql`${t.status} in (${sqlList(AGENT_STATUSES)})`),
  ],
);

export const agentCredentials = pgTable('agent_credentials', {
  id: prefixedId('cred'),
  agentId: text('agent_id')
    .notNull()
    .references(() => agents.id),
  /** First characters of the key, shown in UIs and logs to identify it. Never the full key. */
  keyPrefix: text('key_prefix').notNull().unique(),
  /** Hash of the full key. The plaintext key is shown once at creation and never stored. */
  keyHash: text('key_hash').notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
  lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
  createdAt: createdAt(),
});

export const agentGrants = pgTable(
  'agent_grants',
  {
    id: prefixedId('grant'),
    agentId: text('agent_id')
      .notNull()
      .references(() => agents.id),
    repositoryId: text('repository_id')
      .notNull()
      .references(() => repositories.id),
    scopes: text('scopes', { enum: SCOPES }).array().notNull(),
    grantedBy: text('granted_by').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique('agent_grants_agent_repository_unique').on(t.agentId, t.repositoryId),
    // Every element must be a known scope (<@ means "is contained by").
    check('agent_grants_scopes_check', sql`${t.scopes} <@ array[${sqlList(SCOPES)}]::text[]`),
  ],
);

// ── Tasks ───────────────────────────────────────────────────────────────────
export const tasks = pgTable(
  'tasks',
  {
    id: prefixedId('task'),
    repositoryId: text('repository_id')
      .notNull()
      .references(() => repositories.id),
    issueNumber: integer('issue_number').notNull(),
    issueNodeId: text('issue_node_id').notNull(),
    title: text('title').notNull(),
    /** The issue body as it was when synced, so runs and evals see fixed text. */
    bodySnapshot: text('body_snapshot').notNull(),
    bodySha256: text('body_sha256').notNull(),
    snapshotAt: timestamp('snapshot_at', { withTimezone: true }).notNull(),
    status: text('status', { enum: TASK_STATUSES }).notNull().default('OPEN'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    // Syncing the same issue twice can never create two tasks.
    unique('tasks_repository_issue_unique').on(t.repositoryId, t.issueNumber),
    check('tasks_status_check', sql`${t.status} in (${sqlList(TASK_STATUSES)})`),
  ],
);

// ── Agent runs ──────────────────────────────────────────────────────────────
export const agentRuns = pgTable(
  'agent_runs',
  {
    id: prefixedId('run'),
    taskId: text('task_id')
      .notNull()
      .references(() => tasks.id),
    agentId: text('agent_id')
      .notNull()
      .references(() => agents.id),
    state: text('state', { enum: RUN_STATES }).notNull().default('INVESTIGATING'),
    baseSha: text('base_sha'),
    branchName: text('branch_name'),
    /** Error code when the run ended in FAILED. */
    failureCode: text('failure_code'),
    /** Token usage reported by the agent in finish_run, if any. */
    usage: jsonb('usage').$type<{ model: string; input_tokens: number; output_tokens: number }>(),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
    endedAt: timestamp('ended_at', { withTimezone: true }),
  },
  (t) => [
    check('agent_runs_state_check', sql`${t.state} in (${sqlList(RUN_STATES)})`),
    // At most one active run per task: two agents can never work on the same task at once.
    uniqueIndex('agent_runs_one_active_per_task')
      .on(t.taskId)
      .where(sql`${t.state} in (${sqlList(ACTIVE_RUN_STATES)})`),
  ],
);
