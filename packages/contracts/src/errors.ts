import { z } from 'zod';
import { COMMAND_KEYS } from './repository-commands.ts';
import { TOOL_NAMES, type ToolName } from './tool-names.ts';

/**
 * Structured error model (PLAN §I).
 *
 * An *error* means a tool could not do its job. An unwelcome *outcome* — such as
 * failing tests — is a successful result, not an error, and never appears here.
 */

// ── Categories ──────────────────────────────────────────────────────────────
// The category tells an agent what *kind* of problem happened and therefore what
// kind of move makes sense next. Retry rules per category are enforced by tests.
// This guidance is agent-facing: it is published in docs/agent/errors.md.
export const CATEGORY_GUIDANCE = {
  VALIDATION:
    'The arguments are wrong or the request is too large. Fix or narrow them; do not retry as-is.',
  UNAUTHENTICATED: 'The API key is missing or invalid. Stop; retrying cannot help.',
  PERMISSION: 'This agent lacks a required scope. Stop; a human operator must grant it.',
  NOT_FOUND:
    'An identifier or path does not exist. Discover the right one (list or search), then call again.',
  CONFLICT: 'State changed underneath you. Re-read the current state, then decide.',
  PRECONDITION: 'A prerequisite step is missing. Call the suggested tool first.',
  LIMIT: 'A rate or quota limit was reached. Wait for retry_after_ms, then retry the same call.',
  EXECUTION:
    'Something running in the sandbox failed. Check retryable and the details for each code.',
  UPSTREAM: 'GitHub failed. Retry with backoff, reusing the same idempotency_key.',
  INTERNAL: 'A platform bug. Retry once; if it fails again, finish the run as abandoned.',
} as const;
export const ERROR_CATEGORIES = Object.keys(CATEGORY_GUIDANCE) as [
  ErrorCategory,
  ...ErrorCategory[],
];
export type ErrorCategory = keyof typeof CATEGORY_GUIDANCE;

// ── Suggested next actions ──────────────────────────────────────────────────
export const SuggestedActionSchema = z.object({
  tool: z.enum(TOOL_NAMES),
  reason: z.string().min(1),
  arguments_hint: z.record(z.string(), z.unknown()).optional(),
});
export type SuggestedAction = z.infer<typeof SuggestedActionSchema>;

// ── Catalog ─────────────────────────────────────────────────────────────────
type ErrorSpec<S extends z.ZodType> = {
  category: ErrorCategory;
  /** True only if the *identical* call might succeed later. */
  retryable: boolean;
  /** Shape of `details`. Unknown keys are stripped before reaching the agent. */
  details: S;
  /** Message for the model: one precise sentence, built only from `details`. */
  message: (details: z.output<S>) => string;
  /** Default suggestions; a caller may replace them with context-specific ones. */
  next: readonly SuggestedAction[];
  /** A realistic example, used by tests and generated docs. */
  example: z.input<S>;
};

// Identity function: exists only so TypeScript infers each entry's details type.
function defineError<S extends z.ZodType>(spec: ErrorSpec<S>): ErrorSpec<S> {
  return spec;
}

const path = z.string();
const sha256 = z.string();
const logTail = z.string();
const command = z.enum(COMMAND_KEYS);

export const ERROR_CATALOG = {
  // ── Common to every tool ──
  INVALID_ARGUMENT: defineError({
    category: 'VALIDATION',
    retryable: false,
    details: z.object({ issues: z.array(z.object({ path: z.string(), message: z.string() })) }),
    message: (d) =>
      `Invalid arguments: ${d.issues.map((i) => `${i.path || '(root)'}: ${i.message}`).join('; ')}.`,
    next: [],
    example: { issues: [{ path: 'path', message: 'Required' }] },
  }),
  UNAUTHENTICATED: defineError({
    category: 'UNAUTHENTICATED',
    retryable: false,
    details: z.object({ reason: z.enum(['missing', 'invalid', 'expired', 'revoked']) }),
    message: (d) => `Authentication failed: the API key is ${d.reason}.`,
    next: [],
    example: { reason: 'invalid' },
  }),
  PERMISSION_DENIED: defineError({
    category: 'PERMISSION',
    retryable: false,
    details: z.object({ required_scope: z.string() }),
    message: (d) =>
      `This agent lacks the '${d.required_scope}' scope for this repository. A human operator must grant it.`,
    next: [],
    example: { required_scope: 'repo:write' },
  }),
  RATE_LIMITED: defineError({
    category: 'LIMIT',
    retryable: true,
    details: z.object({ limit: z.string() }),
    message: (d) => `Rate limit '${d.limit}' reached. Wait for retry_after_ms, then retry.`,
    next: [],
    example: { limit: 'tool_calls_per_minute' },
  }),
  INTERNAL: defineError({
    category: 'INTERNAL',
    retryable: true,
    // Deliberately empty: internal failures must never leak details to the agent.
    details: z.object({}),
    message: () =>
      'The platform hit an unexpected error and logged it under this request_id. Retry once; if it fails again, finish the run as abandoned.',
    next: [],
    example: {},
  }),

  // ── Not found ──
  REPOSITORY_NOT_FOUND: defineError({
    category: 'NOT_FOUND',
    retryable: false,
    details: z.object({ repository_id: z.string() }),
    message: (d) => `No repository '${d.repository_id}' is available to this agent.`,
    next: [{ tool: 'list_tasks', reason: 'List tasks to see which repositories you can access.' }],
    example: { repository_id: 'repo_123' },
  }),
  TASK_NOT_FOUND: defineError({
    category: 'NOT_FOUND',
    retryable: false,
    details: z.object({ task_id: z.string() }),
    message: (d) => `No task '${d.task_id}' is available to this agent.`,
    next: [{ tool: 'list_tasks', reason: 'List the tasks you can work on.' }],
    example: { task_id: 'task_123' },
  }),
  RUN_NOT_FOUND: defineError({
    category: 'NOT_FOUND',
    retryable: false,
    details: z.object({ run_id: z.string() }),
    message: (d) => `No run '${d.run_id}' belongs to this agent.`,
    next: [{ tool: 'get_task', reason: 'A task shows its active run, if any.' }],
    example: { run_id: 'run_123' },
  }),
  PATH_NOT_FOUND: defineError({
    category: 'NOT_FOUND',
    retryable: false,
    details: z.object({ path }),
    message: (d) => `No directory at '${d.path}' in the run workspace.`,
    next: [{ tool: 'list_files', reason: 'List the repository root to find the right path.' }],
    example: { path: 'src/auth' },
  }),
  FILE_NOT_FOUND: defineError({
    category: 'NOT_FOUND',
    retryable: false,
    details: z.object({ path, closest_matches: z.array(path) }),
    message: (d) =>
      d.closest_matches.length > 0
        ? `No file at '${d.path}' in the run workspace. Closest matches: ${d.closest_matches.join(', ')}.`
        : `No file at '${d.path}' in the run workspace.`,
    next: [
      { tool: 'list_files', reason: 'Browse the directory to find the correct path.' },
      { tool: 'search_code', reason: 'Search for the symbol you expected in that file.' },
    ],
    example: { path: 'src/auth/login.ts', closest_matches: ['src/auth.ts'] },
  }),

  // ── Conflict ──
  TASK_ALREADY_CLAIMED: defineError({
    category: 'CONFLICT',
    retryable: false,
    details: z.object({ task_id: z.string(), active_run_id: z.string() }),
    message: (d) => `Task '${d.task_id}' already has an active run '${d.active_run_id}'.`,
    next: [{ tool: 'get_task', reason: 'Check the state of the active run.' }],
    example: { task_id: 'task_123', active_run_id: 'run_456' },
  }),
  FILE_CHANGED: defineError({
    category: 'CONFLICT',
    retryable: false,
    details: z.object({ path, expected_sha256: sha256, actual_sha256: sha256 }),
    message: (d) =>
      `'${d.path}' changed since you read it (expected sha256 ${d.expected_sha256}, found ${d.actual_sha256}).`,
    next: [{ tool: 'read_file', reason: 'Read the current content before writing again.' }],
    example: { path: 'src/auth.ts', expected_sha256: 'ab12…', actual_sha256: 'cd34…' },
  }),
  BRANCH_MOVED: defineError({
    category: 'CONFLICT',
    retryable: false,
    details: z.object({ branch: z.string(), expected_sha: z.string(), actual_sha: z.string() }),
    message: (d) =>
      `Branch '${d.branch}' moved on GitHub (expected ${d.expected_sha}, found ${d.actual_sha}). Someone else pushed to it.`,
    next: [
      { tool: 'finish_run', reason: 'The run cannot safely continue; finish it as abandoned.' },
    ],
    example: { branch: 'agent/task-12-a1b2', expected_sha: '1a2b3c4', actual_sha: '5d6e7f8' },
  }),
  PULL_REQUEST_EXISTS: defineError({
    category: 'CONFLICT',
    retryable: false,
    details: z.object({ pr_number: z.number().int(), url: z.string() }),
    message: (d) => `A pull request already exists for this run: #${d.pr_number} (${d.url}).`,
    next: [
      { tool: 'finish_run', reason: 'The pull request is open; finish the run as completed.' },
    ],
    example: { pr_number: 7, url: 'https://github.com/owner/repo/pull/7' },
  }),

  // ── Precondition ──
  INVALID_RUN_STATE: defineError({
    category: 'PRECONDITION',
    retryable: false,
    details: z.object({
      run_id: z.string(),
      state: z.string(),
      allowed_tools: z.array(z.enum(TOOL_NAMES)),
    }),
    message: (d) =>
      `Run '${d.run_id}' is in state ${d.state}; allowed tools now: ${d.allowed_tools.join(', ')}.`,
    next: [{ tool: 'get_task', reason: 'See the run state and the tools allowed next.' }],
    example: { run_id: 'run_123', state: 'COMPLETED', allowed_tools: ['get_task'] },
  }),
  PLAN_REQUIRED: defineError({
    category: 'PRECONDITION',
    retryable: false,
    details: z.object({ run_id: z.string() }),
    message: (d) =>
      `Run '${d.run_id}' has no implementation plan yet; files cannot be changed before one is submitted.`,
    next: [{ tool: 'submit_plan', reason: 'Submit a plan, including reproduction evidence.' }],
    example: { run_id: 'run_123' },
  }),
  REPRODUCTION_EVIDENCE_INVALID: defineError({
    category: 'PRECONDITION',
    retryable: false,
    details: z.object({
      verification_run_id: z.string(),
      reason: z.enum(['not_found', 'not_this_run', 'not_a_failing_test_run']),
    }),
    message: (d) =>
      `Verification run '${d.verification_run_id}' is not valid reproduction evidence (${d.reason}).`,
    next: [{ tool: 'run_tests', reason: 'Run a test that fails because of the reported bug.' }],
    example: { verification_run_id: 'vr_123', reason: 'not_a_failing_test_run' },
  }),
  SANDBOX_NOT_READY: defineError({
    category: 'PRECONDITION',
    retryable: false,
    details: z.object({ run_id: z.string(), sandbox_status: z.string() }),
    message: (d) =>
      `The sandbox for run '${d.run_id}' is not available (status: ${d.sandbox_status}).`,
    next: [{ tool: 'get_task', reason: 'Check the run state.' }],
    example: { run_id: 'run_123', sandbox_status: 'destroyed' },
  }),
  LOCKFILE_REQUIRED: defineError({
    category: 'PRECONDITION',
    retryable: false,
    details: z.object({}),
    message: () =>
      'The repository has no package-lock.json, so dependencies cannot be installed reproducibly.',
    next: [],
    example: {},
  }),
  COMMAND_NOT_CONFIGURED: defineError({
    category: 'PRECONDITION',
    retryable: false,
    details: z.object({ command }),
    message: (d) => `No '${d.command}' command is configured for this repository.`,
    next: [
      { tool: 'get_repository', reason: 'See which commands are approved for this repository.' },
    ],
    example: { command: 'lint' },
  }),
  VERIFICATION_REQUIRED: defineError({
    category: 'PRECONDITION',
    retryable: false,
    details: z.object({ run_id: z.string(), reasons: z.array(z.string()) }),
    message: (d) =>
      `Run '${d.run_id}' has no passing verification for its current code: ${d.reasons.join('; ')}.`,
    next: [
      {
        tool: 'run_verification',
        reason: 'Verify the current code before opening a pull request.',
      },
    ],
    example: { run_id: 'run_123', reasons: ['files changed after the last verification'] },
  }),
  NO_CHANGES: defineError({
    category: 'PRECONDITION',
    retryable: false,
    details: z.object({ run_id: z.string() }),
    message: (d) => `Run '${d.run_id}' has no file changes to commit.`,
    next: [{ tool: 'get_git_diff', reason: 'Confirm what has changed in the workspace.' }],
    example: { run_id: 'run_123' },
  }),
  NO_COMMITS: defineError({
    category: 'PRECONDITION',
    retryable: false,
    details: z.object({ run_id: z.string() }),
    message: (d) => `Run '${d.run_id}' has no commits to open a pull request from.`,
    next: [{ tool: 'create_commit', reason: 'Commit the verified changes first.' }],
    example: { run_id: 'run_123' },
  }),
  COMMIT_POLICY_VIOLATION: defineError({
    category: 'PRECONDITION',
    retryable: false,
    details: z.object({ violations: z.array(z.object({ path, rule: z.string() })) }),
    message: (d) =>
      `The changes break commit policy: ${d.violations.map((v) => `${v.path} (${v.rule})`).join(', ')}.`,
    next: [
      { tool: 'get_git_diff', reason: 'Review the changed files and revert the disallowed ones.' },
    ],
    example: { violations: [{ path: '.github/workflows/ci.yml', rule: 'ci_files_protected' }] },
  }),

  // ── Validation (paths, queries, sizes) ──
  PATH_OUTSIDE_REPOSITORY: defineError({
    category: 'VALIDATION',
    retryable: false,
    details: z.object({ path }),
    message: (d) =>
      `'${d.path}' is not a path inside the repository. Use a relative POSIX path such as 'src/index.ts'.`,
    next: [{ tool: 'list_files', reason: 'List the repository to find valid paths.' }],
    example: { path: '../../etc/passwd' },
  }),
  PATH_DENIED_BY_POLICY: defineError({
    category: 'VALIDATION',
    retryable: false,
    details: z.object({ path, rule: z.string() }),
    message: (d) => `Access to '${d.path}' is denied by policy rule '${d.rule}'.`,
    next: [],
    example: { path: '.env', rule: 'secret_like_file' },
  }),
  INVALID_QUERY: defineError({
    category: 'VALIDATION',
    retryable: false,
    details: z.object({ query: z.string(), reason: z.string() }),
    message: (d) => `The search query is invalid: ${d.reason}.`,
    next: [],
    example: { query: 'login(', reason: 'unclosed group in regex; use mode "literal"' },
  }),
  EDIT_TARGET_NOT_FOUND: defineError({
    category: 'VALIDATION',
    retryable: false,
    details: z.object({ path }),
    message: (d) =>
      `old_string was not found in '${d.path}'. It must match the file exactly, including whitespace.`,
    next: [{ tool: 'read_file', reason: 'Read the current content and copy old_string exactly.' }],
    example: { path: 'src/auth.ts' },
  }),
  EDIT_TARGET_AMBIGUOUS: defineError({
    category: 'VALIDATION',
    retryable: false,
    details: z.object({
      path,
      occurrences: z.number().int(),
      line_numbers: z.array(z.number().int()),
    }),
    message: (d) =>
      `old_string occurs ${d.occurrences} times in '${d.path}' (lines ${d.line_numbers.join(', ')}). Include more surrounding text so it matches once.`,
    next: [{ tool: 'read_file', reason: 'Read around those lines to pick a unique snippet.' }],
    example: { path: 'src/users.ts', occurrences: 2, line_numbers: [14, 31] },
  }),
  FILE_TOO_LARGE: defineError({
    category: 'VALIDATION',
    retryable: false,
    details: z.object({ path, size_bytes: z.number().int(), max_bytes: z.number().int() }),
    message: (d) =>
      `'${d.path}' is ${d.size_bytes} bytes, over the ${d.max_bytes}-byte limit. Read it in line ranges.`,
    next: [
      {
        tool: 'read_file',
        reason: 'Read a line range instead.',
        arguments_hint: { start_line: 1, end_line: 200 },
      },
    ],
    example: { path: 'src/generated.ts', size_bytes: 900000, max_bytes: 262144 },
  }),
  BINARY_FILE: defineError({
    category: 'VALIDATION',
    retryable: false,
    details: z.object({ path }),
    message: (d) => `'${d.path}' is a binary file and cannot be read as text.`,
    next: [],
    example: { path: 'public/logo.png' },
  }),
  CONTENT_TOO_LARGE: defineError({
    category: 'VALIDATION',
    retryable: false,
    details: z.object({ size_bytes: z.number().int(), max_bytes: z.number().int() }),
    message: (d) => `The content is ${d.size_bytes} bytes, over the ${d.max_bytes}-byte limit.`,
    next: [{ tool: 'edit_file', reason: 'Change only the part of the file that needs it.' }],
    example: { size_bytes: 600000, max_bytes: 262144 },
  }),
  DIFF_TOO_LARGE: defineError({
    category: 'VALIDATION',
    retryable: false,
    details: z.object({ size_bytes: z.number().int(), max_bytes: z.number().int() }),
    message: (d) => `The diff is ${d.size_bytes} bytes, over the ${d.max_bytes}-byte limit.`,
    next: [
      {
        tool: 'get_git_diff',
        reason: 'Get a per-file summary first.',
        arguments_hint: { format: 'stat' },
      },
    ],
    example: { size_bytes: 400000, max_bytes: 200000 },
  }),

  // ── Execution (inside the sandbox) ──
  SANDBOX_CREATE_FAILED: defineError({
    category: 'EXECUTION',
    retryable: true,
    // Empty on purpose: container-runtime errors can contain host details.
    details: z.object({}),
    message: () =>
      'The sandbox could not be created. Retry start_run with the same idempotency_key.',
    next: [],
    example: {},
  }),
  DEPENDENCY_INSTALL_FAILED: defineError({
    category: 'EXECUTION',
    retryable: false,
    details: z.object({ exit_code: z.number().int(), log_tail: logTail }),
    message: (d) =>
      `npm ci failed with exit code ${d.exit_code}; see log_tail. The run cannot continue.`,
    next: [
      {
        tool: 'finish_run',
        reason: 'Dependencies cannot be installed; finish the run as abandoned.',
      },
    ],
    example: { exit_code: 1, log_tail: 'npm ERR! code EUSAGE\nnpm ERR! lockfile out of sync' },
  }),
  COMMAND_TIMEOUT: defineError({
    category: 'EXECUTION',
    retryable: true,
    details: z.object({ command, timeout_ms: z.number().int() }),
    message: (d) =>
      `The '${d.command}' command did not finish within ${d.timeout_ms} ms and was stopped. Retry once, ideally on fewer files.`,
    next: [
      {
        tool: 'run_tests',
        reason: 'Run only the relevant test files.',
        arguments_hint: { test_files: ['tests/auth.test.ts'] },
      },
    ],
    example: { command: 'test', timeout_ms: 300000 },
  }),
  COMMAND_CRASHED: defineError({
    category: 'EXECUTION',
    retryable: false,
    details: z.object({ command, exit_signal: z.string().nullable(), log_tail: logTail }),
    message: (d) =>
      `The '${d.command}' command crashed${d.exit_signal ? ` (signal ${d.exit_signal})` : ''}; see log_tail. Memory exhaustion is a common cause.`,
    next: [],
    example: {
      command: 'test',
      exit_signal: 'SIGKILL',
      log_tail: 'FATAL ERROR: heap out of memory',
    },
  }),
  TEST_RESULTS_UNPARSEABLE: defineError({
    category: 'EXECUTION',
    retryable: false,
    details: z.object({ command, log_tail: logTail }),
    message: (d) =>
      `The '${d.command}' command ran but its results could not be parsed; see log_tail.`,
    next: [],
    example: { command: 'test', log_tail: 'Error: Cannot find module "./setup"' },
  }),
  QUERY_TIMEOUT: defineError({
    category: 'EXECUTION',
    retryable: false,
    details: z.object({ timeout_ms: z.number().int() }),
    message: (d) =>
      `The search did not finish within ${d.timeout_ms} ms. Use a literal query or narrow path_glob.`,
    next: [
      {
        tool: 'search_code',
        reason: 'Search with a literal query.',
        arguments_hint: { mode: 'literal' },
      },
    ],
    example: { timeout_ms: 10000 },
  }),

  // ── Upstream (GitHub) ──
  GITHUB_UNAVAILABLE: defineError({
    category: 'UPSTREAM',
    retryable: true,
    details: z.object({}),
    message: () =>
      'GitHub did not respond successfully. Retry with backoff using the same idempotency_key.',
    next: [],
    example: {},
  }),
  GITHUB_RATE_LIMITED: defineError({
    category: 'LIMIT',
    retryable: true,
    details: z.object({}),
    message: () => 'The GitHub API rate limit was reached. Wait for retry_after_ms, then retry.',
    next: [],
    example: {},
  }),
};

export type ErrorCode = keyof typeof ERROR_CATALOG;
export const ERROR_CODES = Object.keys(ERROR_CATALOG) as [ErrorCode, ...ErrorCode[]];
export type ErrorDetails<C extends ErrorCode> = z.input<(typeof ERROR_CATALOG)[C]['details']>;

// ── Wire format ─────────────────────────────────────────────────────────────
export const ToolErrorSchema = z.object({
  code: z.enum(ERROR_CODES),
  category: z.enum(ERROR_CATEGORIES),
  message: z.string().min(1),
  retryable: z.boolean(),
  retry_after_ms: z.number().int().nonnegative().nullable(),
  details: z.record(z.string(), z.unknown()),
  suggested_next_actions: z.array(SuggestedActionSchema).max(3),
  tool: z.enum(TOOL_NAMES),
  request_id: z.string().min(1),
  docs: z.string(),
});
export const ToolErrorEnvelopeSchema = z.object({ error: ToolErrorSchema });
export type ToolError = z.infer<typeof ToolErrorSchema>;
export type ToolErrorEnvelope = z.infer<typeof ToolErrorEnvelopeSchema>;

// ── Builder ─────────────────────────────────────────────────────────────────
export type ErrorContext = {
  tool: ToolName;
  request_id: string;
  /** Only for retryable errors where the wait is known (rate limits). */
  retry_after_ms?: number;
  /** Replaces the catalog's default suggestions when the caller knows better. */
  suggested_next_actions?: SuggestedAction[];
};

/**
 * Build the error an agent receives. Category, retryability and message come
 * from the catalog, so callers cannot get them wrong.
 *
 * Throws (a programmer bug, not an agent-facing error) when `details` do not
 * match the code's schema or when retry_after_ms is set on a non-retryable code.
 */
export function toolError<C extends ErrorCode>(
  code: C,
  details: ErrorDetails<C>,
  ctx: ErrorContext,
): ToolErrorEnvelope {
  const spec = ERROR_CATALOG[code];
  // parse() validates and strips keys the schema does not list (no accidental leaks).
  const parsed = spec.details.parse(details);
  if (ctx.retry_after_ms !== undefined && !spec.retryable) {
    throw new Error(`retry_after_ms set on non-retryable error ${code}`);
  }
  // The catalog is a union of entries; this cast pairs each message with its own parsed details.
  const message = (spec.message as (d: unknown) => string)(parsed);

  return ToolErrorEnvelopeSchema.parse({
    error: {
      code,
      category: spec.category,
      message,
      retryable: spec.retryable,
      retry_after_ms: ctx.retry_after_ms ?? null,
      details: parsed,
      suggested_next_actions: ctx.suggested_next_actions ?? [...spec.next],
      tool: ctx.tool,
      request_id: ctx.request_id,
      docs: `adp://errors/${code}`,
    },
  });
}
