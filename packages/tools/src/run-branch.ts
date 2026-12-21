import { ACTIVE_RUN_STATES } from '@adp/contracts';
import { agentBranchCandidates, agentBranchViolation, type Logger } from '@adp/core';
import {
  agentRuns,
  auditEvents,
  PG,
  pgErrorCode,
  repositories,
  tasks,
  type Database,
} from '@adp/db';
import { isGitHubError, type GitHubClient, type RepoRef } from '@adp/github';
import { and, eq, isNull } from 'drizzle-orm';

// Branch creation for a run (ROADMAP F1.4). An internal operation, not an agent
// tool: start_run (F3.3) calls it, so the agent never names a branch.
//
// GitHub and Postgres can't share a transaction, so every step can be retried:
//   1. Reserve:  store the branch name and base commit on the run. The unique
//                index on agent_runs.branch_name means no two runs get one name.
//   2. Create:   create the branch on GitHub at the base commit. If it already
//                exists at that commit, an earlier attempt created it.
//   3. Record:   write the branch.created audit event, once per run.
// A retry after a crash at any point picks up where the last attempt stopped.

export type RunBranch = {
  branchName: string;
  baseSha: string;
  /** False when an earlier attempt had already created the branch. */
  created: boolean;
};

export class RunBranchError extends Error {
  readonly problem: 'run_not_found' | 'run_not_active' | 'policy_violation' | 'no_free_name';
  constructor(problem: RunBranchError['problem'], message: string) {
    super(message);
    this.name = 'RunBranchError';
    this.problem = problem;
  }
}

export async function createRunBranch(
  deps: { db: Database; github: GitHubClient; logger: Logger },
  input: { runId: string; requestId?: string },
): Promise<RunBranch> {
  const { db, github, logger } = deps;
  const loaded = await loadRun(db, input.runId);
  const { repository, task } = loaded;
  let run = loaded.run;
  if (!(ACTIVE_RUN_STATES as readonly string[]).includes(run.state)) {
    throw new RunBranchError('run_not_active', `Run ${run.id} has ended (${run.state}).`);
  }

  // Every name this run could get must pass the policy before anything happens.
  const candidates = agentBranchCandidates(task.issueNumber, run.id);
  for (const name of candidates) {
    const violation = agentBranchViolation(name, repository.defaultBranch);
    if (violation) throw new RunBranchError('policy_violation', `Branch '${name}' ${violation}.`);
  }
  // Already finished (branch.created recorded): the branch is settled, even if
  // commits have moved its head since. Never touch GitHub or the reservation again.
  if (run.branchName && run.baseSha && (await branchRecorded(db, run.id))) {
    return { branchName: run.branchName, baseSha: run.baseSha, created: false };
  }
  const repo: RepoRef = { owner: repository.owner, name: repository.name };

  // 1. Reserve a name (and the commit to branch from) unless an earlier attempt did.
  if (!run.branchName || !run.baseSha) {
    const baseSha = await github.getBranchSha(repo, repository.defaultBranch);
    run = await reserve(db, run, candidates, baseSha);
  }

  // 2. Create the branch on GitHub, moving to the next name if a stranger took it.
  let created = false;
  for (;;) {
    const branchName = run.branchName!;
    const baseSha = run.baseSha!;
    try {
      await github.createBranch(repo, branchName, baseSha);
      created = true;
      break;
    } catch (error) {
      if (!isGitHubError(error, 'conflict')) throw error;
    }
    // It exists. At our base commit, we adopt it: normally an earlier attempt
    // of this run made it (no commit lands on it before this operation
    // finishes). That's not proof: someone with write access could have created
    // this exact name at this exact commit first. We accept that, because the
    // name holds 24+ random bits of a run id that didn't exist moments ago, the
    // content is exactly what we'd have created, and anyone with write access
    // could push to the branch later anyway, which F1.5's parent check catches.
    const existingSha = await github.getBranchSha(repo, branchName);
    if (existingSha === baseSha) break;
    logger.warn({ runId: run.id, branchName }, 'branch name taken on GitHub; trying the next one');
    run = await reserve(db, run, candidates.slice(candidates.indexOf(branchName) + 1), baseSha);
  }

  // 3. Audit, exactly once per run, even if two attempts get here together.
  const branchName = run.branchName!;
  const baseSha = run.baseSha!;
  const audited = await db.transaction(async (tx) => {
    await tx
      .select({ id: agentRuns.id })
      .from(agentRuns)
      .where(eq(agentRuns.id, run.id))
      .for('update');
    if (await branchRecorded(tx, run.id)) return false;
    await tx.insert(auditEvents).values({
      actorType: 'agent',
      actorId: run.agentId,
      action: 'branch.created',
      targetType: 'repository',
      targetId: repository.id,
      runId: run.id,
      requestId: input.requestId ?? null,
      metadata: { branch: branchName, base_sha: baseSha, issue_number: task.issueNumber },
    });
    return true;
  });
  if (audited) logger.info({ runId: run.id, branchName, baseSha }, 'branch created');

  return { branchName, baseSha, created };
}

type Run = typeof agentRuns.$inferSelect;
type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];

/** True once the run's branch.created event exists: the branch is then settled. */
async function branchRecorded(db: Database | Tx, runId: string): Promise<boolean> {
  const [row] = await db
    .select({ id: auditEvents.id })
    .from(auditEvents)
    .where(and(eq(auditEvents.runId, runId), eq(auditEvents.action, 'branch.created')))
    .limit(1);
  return row !== undefined;
}

async function loadRun(db: Database, runId: string) {
  const [row] = await db
    .select({ run: agentRuns, task: tasks, repository: repositories })
    .from(agentRuns)
    .innerJoin(tasks, eq(tasks.id, agentRuns.taskId))
    .innerJoin(repositories, eq(repositories.id, tasks.repositoryId))
    .where(eq(agentRuns.id, runId));
  if (!row) throw new RunBranchError('run_not_found', `Run ${runId} not found.`);
  return row;
}

/**
 * Stores the first free candidate name on the run. Only replaces the name the
 * run had when it was read, so a concurrent attempt that already reserved one
 * wins and this one adopts it.
 */
async function reserve(
  db: Database,
  run: Run,
  candidates: string[],
  baseSha: string,
): Promise<Run> {
  for (const name of candidates) {
    try {
      const [updated] = await db
        .update(agentRuns)
        .set({ branchName: name, baseSha: run.baseSha ?? baseSha })
        .where(
          and(
            eq(agentRuns.id, run.id),
            run.branchName === null
              ? isNull(agentRuns.branchName)
              : eq(agentRuns.branchName, run.branchName),
          ),
        )
        .returning();
      if (updated) return updated;
      // Another attempt changed the reservation first: use what it chose.
      return (await loadRun(db, run.id)).run;
    } catch (error) {
      if (pgErrorCode(error) !== PG.UNIQUE_VIOLATION) throw error;
      // Another run holds this name; try the next one.
    }
  }
  throw new RunBranchError('no_free_name', `Every branch name for run ${run.id} is taken.`);
}
