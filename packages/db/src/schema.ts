import {
  ACTIVE_RUN_STATES,
  RUN_STATES,
  SCOPES,
  TASK_STATUSES,
  type RepositoryCommands,
} from '@adp/contracts';
import { sql, type SQL } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

/**
 * Platform database schema (PLAN §C): identity, tasks and runs (F0.3a), plus
 * execution records and the append-only audit log (F0.3b). Verification steps,
 * risk assessments and approvals arrive with Phases 6 and 7.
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
    commands: jsonb('commands').$type<RepositoryCommands>().notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    // GitHub treats owner/name case-insensitively ('Demo/Service' is 'demo/service').
    uniqueIndex('repositories_owner_name_unique').on(sql`lower(${t.owner})`, sql`lower(${t.name})`),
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
    labels: text('labels')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    /** OWNER, MEMBER, NONE…: how the author relates to the repository (untrusted-input signal). */
    authorAssociation: text('author_association').notNull(),
    authorLogin: text('author_login').notNull(),
    issueUrl: text('issue_url').notNull(),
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
    // A branch name belongs to one run, so two runs never share (and push to) a branch.
    uniqueIndex('agent_runs_branch_name_unique').on(t.branchName),
  ],
);

// ── Plans ───────────────────────────────────────────────────────────────────
export const runPlans = pgTable(
  'run_plans',
  {
    id: prefixedId('plan'),
    runId: text('run_id')
      .notNull()
      .references(() => agentRuns.id),
    /** 1 for the first plan; each revision adds a new row, so history is kept. */
    version: integer('version').notNull(),
    summary: text('summary').notNull(),
    rootCauseHypothesis: text('root_cause_hypothesis').notNull(),
    filesToChange: text('files_to_change').array().notNull(),
    testStrategy: text('test_strategy').notNull(),
    /** {kind: "failing_test", verification_run_id} or {kind: "not_practical", reason}. */
    reproduction: jsonb('reproduction').$type<Record<string, unknown>>().notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique('run_plans_run_version_unique').on(t.runId, t.version),
    check('run_plans_version_check', sql`${t.version} >= 1`),
  ],
);

// ── Tool calls ──────────────────────────────────────────────────────────────
export const TOOL_CALL_STATUSES = ['ok', 'error'] as const;

export const toolCalls = pgTable(
  'tool_calls',
  {
    id: prefixedId('call'),
    requestId: text('request_id').notNull(),
    agentId: text('agent_id')
      .notNull()
      .references(() => agents.id),
    /** Null for tools that are not run-scoped (list_tasks, start_run before the run exists). */
    runId: text('run_id').references(() => agentRuns.id),
    // tool_name and error_code are validated in code, not by CHECK constraints:
    // they change often, and a database list would need a migration per new code.
    toolName: text('tool_name').notNull(),
    toolVersion: text('tool_version').notNull(),
    /** Arguments with large fields (e.g. file content) truncated before storage. */
    input: jsonb('input').$type<Record<string, unknown>>().notNull(),
    status: text('status', { enum: TOOL_CALL_STATUSES }).notNull(),
    errorCode: text('error_code'),
    /** The result (or a summary of a large one). Replayed for idempotent retries. */
    result: jsonb('result').$type<Record<string, unknown>>(),
    durationMs: integer('duration_ms').notNull(),
    idempotencyKey: text('idempotency_key'),
    createdAt: createdAt(),
  },
  (t) => [
    check('tool_calls_status_check', sql`${t.status} in (${sqlList(TOOL_CALL_STATUSES)})`),
    // An error always has a code; a success never does.
    check(
      'tool_calls_error_code_check',
      sql`(${t.status} = 'error') = (${t.errorCode} is not null)`,
    ),
    check('tool_calls_duration_check', sql`${t.durationMs} >= 0`),
    // At most one *successful* call per key. Failed calls may be retried with the same key.
    uniqueIndex('tool_calls_idempotency_unique')
      .on(t.agentId, t.toolName, t.idempotencyKey)
      .where(sql`${t.idempotencyKey} is not null and ${t.status} = 'ok'`),
    index('tool_calls_run_timeline').on(t.runId, t.createdAt),
  ],
);

// ── Sandboxes and commands ──────────────────────────────────────────────────
export const SANDBOX_PROVIDERS = ['docker', 'fake'] as const;
export const SANDBOX_STATUSES = ['creating', 'ready', 'destroyed', 'failed'] as const;

export const sandboxSessions = pgTable(
  'sandbox_sessions',
  {
    id: prefixedId('sbx'),
    runId: text('run_id')
      .notNull()
      .references(() => agentRuns.id),
    provider: text('provider', { enum: SANDBOX_PROVIDERS }).notNull(),
    /** Container ID (Docker) or equivalent; null until created. */
    containerRef: text('container_ref'),
    /** Exact image used, for reproducibility. */
    imageDigest: text('image_digest'),
    status: text('status', { enum: SANDBOX_STATUSES }).notNull().default('creating'),
    /** CPU, memory, pids and timeout limits applied to the container. */
    limits: jsonb('limits').$type<Record<string, number>>().notNull(),
    createdAt: createdAt(),
    destroyedAt: timestamp('destroyed_at', { withTimezone: true }),
    destroyReason: text('destroy_reason'),
  },
  (t) => [
    check('sandbox_sessions_provider_check', sql`${t.provider} in (${sqlList(SANDBOX_PROVIDERS)})`),
    check('sandbox_sessions_status_check', sql`${t.status} in (${sqlList(SANDBOX_STATUSES)})`),
    // A run has at most one live sandbox.
    uniqueIndex('sandbox_sessions_one_live_per_run')
      .on(t.runId)
      .where(sql`${t.status} in ('creating', 'ready')`),
  ],
);

export const commandExecutions = pgTable(
  'command_executions',
  {
    id: prefixedId('cmd'),
    sandboxSessionId: text('sandbox_session_id')
      .notNull()
      .references(() => sandboxSessions.id),
    /** The tool call that caused this command, if any. */
    toolCallId: text('tool_call_id').references(() => toolCalls.id),
    /** Which approved command ran, e.g. "install", "test", "search". */
    commandKey: text('command_key').notNull(),
    /** Exact argument vector. Never a shell string. */
    argv: text('argv').array().notNull(),
    exitCode: integer('exit_code'),
    exitSignal: text('exit_signal'),
    timedOut: boolean('timed_out').notNull().default(false),
    durationMs: integer('duration_ms'),
    /** Last part of the output only; full logs are not stored in the database. */
    stdoutTail: text('stdout_tail'),
    stderrTail: text('stderr_tail'),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  (t) => [index('command_executions_sandbox').on(t.sandboxSessionId)],
);

// ── Verification ────────────────────────────────────────────────────────────
export const VERIFICATION_KINDS = ['tests', 'lint', 'typecheck', 'full', 'fail_to_pass'] as const;
export const VERIFICATION_STATUSES = ['passed', 'failed', 'error'] as const;

export const verificationRuns = pgTable(
  'verification_runs',
  {
    id: prefixedId('vr'),
    runId: text('run_id')
      .notNull()
      .references(() => agentRuns.id),
    toolCallId: text('tool_call_id').references(() => toolCalls.id),
    kind: text('kind', { enum: VERIFICATION_KINDS }).notNull(),
    status: text('status', { enum: VERIFICATION_STATUSES }).notNull(),
    /** The exact code state that was verified (git tree hash of the workspace). */
    workspaceTreeHash: text('workspace_tree_hash').notNull(),
    /** Structured results, e.g. counts and failed test names. */
    summary: jsonb('summary').$type<Record<string, unknown>>().notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    check('verification_runs_kind_check', sql`${t.kind} in (${sqlList(VERIFICATION_KINDS)})`),
    check(
      'verification_runs_status_check',
      sql`${t.status} in (${sqlList(VERIFICATION_STATUSES)})`,
    ),
    index('verification_runs_run').on(t.runId, t.createdAt),
  ],
);

// ── GitHub artifacts (references only: GitHub is the source of truth) ───────
export const commits = pgTable(
  'commits',
  {
    id: prefixedId('commit'),
    runId: text('run_id')
      .notNull()
      .references(() => agentRuns.id),
    sha: text('sha').notNull().unique(),
    parentSha: text('parent_sha').notNull(),
    branch: text('branch').notNull(),
    message: text('message').notNull(),
    filesChanged: text('files_changed').array().notNull(),
    /** Must equal the verified workspace tree hash (checked when committing). */
    treeHash: text('tree_hash').notNull(),
    /** The caller's key: a retry with the same key returns this commit instead of making another. */
    idempotencyKey: text('idempotency_key').notNull(),
    createdAt: createdAt(),
  },
  (t) => [unique('commits_run_idempotency_key_unique').on(t.runId, t.idempotencyKey)],
);

export const PULL_REQUEST_STATES = ['open', 'closed', 'merged'] as const;

export const pullRequests = pgTable(
  'pull_requests',
  {
    id: prefixedId('pr'),
    /** One pull request per run. */
    runId: text('run_id')
      .notNull()
      .unique()
      .references(() => agentRuns.id),
    repositoryId: text('repository_id')
      .notNull()
      .references(() => repositories.id),
    number: integer('number').notNull(),
    url: text('url').notNull(),
    headSha: text('head_sha').notNull(),
    draft: boolean('draft').notNull(),
    /** Cached from GitHub; refreshed from there, never decided by the platform. */
    state: text('state', { enum: PULL_REQUEST_STATES }).notNull().default('open'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('pull_requests_repository_number_unique').on(t.repositoryId, t.number),
    check('pull_requests_state_check', sql`${t.state} in (${sqlList(PULL_REQUEST_STATES)})`),
  ],
);

// ── Audit log ───────────────────────────────────────────────────────────────
// Security-relevant changes by anyone (agent, human, system). Append-only:
// a trigger rejects UPDATE, DELETE and TRUNCATE (migration 0002).
export const ACTOR_TYPES = ['agent', 'human', 'system'] as const;

export const auditEvents = pgTable(
  'audit_events',
  {
    id: prefixedId('evt'),
    occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull().defaultNow(),
    actorType: text('actor_type', { enum: ACTOR_TYPES }).notNull(),
    actorId: text('actor_id').notNull(),
    /** What happened, as "<object>.<verb>", e.g. "branch.created", "grant.changed". */
    action: text('action').notNull(),
    targetType: text('target_type').notNull(),
    targetId: text('target_id').notNull(),
    runId: text('run_id').references(() => agentRuns.id),
    requestId: text('request_id'),
    metadata: jsonb('metadata').$type<Record<string, unknown>>().notNull().default({}),
  },
  (t) => [
    check('audit_events_actor_type_check', sql`${t.actorType} in (${sqlList(ACTOR_TYPES)})`),
    check('audit_events_action_format_check', sql`${t.action} ~ '^[a-z_]+[.][a-z_]+$'`),
    index('audit_events_target').on(t.targetType, t.targetId),
    index('audit_events_run').on(t.runId),
  ],
);
