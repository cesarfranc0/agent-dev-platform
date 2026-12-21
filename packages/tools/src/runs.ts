import { ACTIVE_RUN_STATES } from '@adp/contracts';
import type { CommitViolation } from '@adp/core';
import { agentRuns, auditEvents, repositories, tasks, type Database } from '@adp/db';
import { and, eq } from 'drizzle-orm';

// Shared by the internal run operations (branch creation, commits, pull requests).

export type Run = typeof agentRuns.$inferSelect;
export type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];

export type RunProblem =
  | 'run_not_found'
  | 'run_not_active'
  | 'policy_violation'
  | 'no_free_name'
  | 'branch_not_ready'
  | 'no_changes'
  | 'branch_moved';

/** Why a run operation refused. Tools (F3.x) map `problem` to an error code. */
export class RunOperationError extends Error {
  readonly problem: RunProblem;
  /** For policy_violation from the commit policy: every broken rule. */
  readonly violations?: CommitViolation[];
  /** For branch_moved: where the branch was expected and where it is. */
  readonly branch?: { name: string; expectedSha: string; actualSha: string };
  constructor(
    problem: RunProblem,
    message: string,
    extra: Pick<RunOperationError, 'violations' | 'branch'> = {},
  ) {
    super(message);
    this.name = 'RunOperationError';
    this.problem = problem;
    if (extra.violations) this.violations = extra.violations;
    if (extra.branch) this.branch = extra.branch;
  }
}

/** The run with its task and repository; run_not_found if it doesn't exist. */
export async function loadRun(db: Database, runId: string) {
  const [row] = await db
    .select({ run: agentRuns, task: tasks, repository: repositories })
    .from(agentRuns)
    .innerJoin(tasks, eq(tasks.id, agentRuns.taskId))
    .innerJoin(repositories, eq(repositories.id, tasks.repositoryId))
    .where(eq(agentRuns.id, runId));
  if (!row) throw new RunOperationError('run_not_found', `Run ${runId} not found.`);
  return row;
}

export function requireActive(run: Run): void {
  if (!(ACTIVE_RUN_STATES as readonly string[]).includes(run.state)) {
    throw new RunOperationError('run_not_active', `Run ${run.id} has ended (${run.state}).`);
  }
}

/** True once the run's branch.created event exists: the branch is then settled. */
export async function branchRecorded(db: Database | Tx, runId: string): Promise<boolean> {
  const [row] = await db
    .select({ id: auditEvents.id })
    .from(auditEvents)
    .where(and(eq(auditEvents.runId, runId), eq(auditEvents.action, 'branch.created')))
    .limit(1);
  return row !== undefined;
}
