import { z } from 'zod';
import type { ErrorCode } from './errors.ts';
import type { ToolName } from './tool-names.ts';

// ── Scopes (PLAN §H) ────────────────────────────────────────────────────────
export const SCOPES = [
  'task:read', //           see tasks and issue snapshots
  'repo:read', //           read the sandbox workspace and repository metadata
  'run:manage', //          claim tasks, submit plans, finish runs
  'repo:write', //          change sandbox files; commit to the run's agent/* branch
  'verify:execute', //      run approved commands (tests, lint, typecheck)
  'pull_request:create', // open a PR from the run's branch
] as const;
export type Scope = (typeof SCOPES)[number];

// ── Run states ──────────────────────────────────────────────────────────────
// Whether code is *verified* is a property of the code (a verification result
// for an exact tree hash), not of the run, so there is no VERIFYING state.
export const ACTIVE_RUN_STATES = ['INVESTIGATING', 'PLANNED', 'IMPLEMENTING', 'PR_OPENED'] as const;
export const FINAL_RUN_STATES = ['COMPLETED', 'ABANDONED', 'FAILED'] as const;
export const RUN_STATES = [...ACTIVE_RUN_STATES, ...FINAL_RUN_STATES] as const;
export type RunState = (typeof RUN_STATES)[number];
export type ActiveRunState = (typeof ACTIVE_RUN_STATES)[number];

// ── Task statuses ───────────────────────────────────────────────────────────
export const TASK_STATUSES = ['OPEN', 'IN_PROGRESS', 'DONE', 'CLOSED'] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

// ── Side effects ────────────────────────────────────────────────────────────
// An empty list means the tool only reads.
export const SIDE_EFFECTS = [
  'sandbox', //  changes the run's sandbox; discarded with it
  'github', //   changes GitHub; a human can undo it (close PR, delete branch)
  'platform', // changes platform state (runs, plans, verification records)
] as const;
export type SideEffect = (typeof SIDE_EFFECTS)[number];

// ── Definition ──────────────────────────────────────────────────────────────
export type ToolDefinition<
  I extends z.ZodObject = z.ZodObject,
  O extends z.ZodObject = z.ZodObject,
> = {
  name: ToolName;
  /** Semver. 0.x until M1 ships; after that, breaking changes bump the major. */
  version: string;
  /** What the model reads to choose a tool: when to use it, and when not to. */
  description: string;
  input: I;
  output: O;
  requiredScopes: readonly Scope[];
  sideEffects: readonly SideEffect[];
  /** States in which the tool may run, or null when the tool is not run-scoped. */
  runStates: readonly ActiveRunState[] | null;
  /** Tool-specific errors. Errors common to every tool are implied (see COMMON_ERRORS). */
  errors: readonly ErrorCode[];
};

/** Errors any tool may return; they are not repeated in each definition. */
export const COMMON_ERRORS = [
  'INVALID_ARGUMENT',
  'UNAUTHENTICATED',
  'PERMISSION_DENIED',
  'RATE_LIMITED',
  'INTERNAL',
] as const satisfies readonly ErrorCode[];

/** Identity function so TypeScript keeps each tool's precise schema types. */
export function defineTool<I extends z.ZodObject, O extends z.ZodObject>(
  definition: ToolDefinition<I, O>,
): ToolDefinition<I, O> {
  return definition;
}

/**
 * Marks text that comes from outside the platform (issue bodies, file contents,
 * test output). It may contain instructions written by an attacker; agents must
 * treat it as data. Changes nothing at runtime; visible in JSON Schema.
 */
export function untrusted<S extends z.ZodType>(schema: S, description: string): S {
  return schema.meta({ description: `UNTRUSTED: ${description}`, untrusted: true });
}
