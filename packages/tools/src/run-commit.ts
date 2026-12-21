import { commitPolicyViolations, isAgentWritableBranch, type Logger } from '@adp/core';
import { auditEvents, commits, type Database } from '@adp/db';
import { isGitHubError, type FileChange, type GitHubClient, type RepoRef } from '@adp/github';
import { and, desc, eq } from 'drizzle-orm';
import { branchRecorded, loadRun, requireActive, RunOperationError } from './runs.ts';

// Commits for a run (ROADMAP F1.5). An internal operation: create_commit (F3.4)
// calls it with the files it reads from the sandbox, so the sandbox itself never
// holds a GitHub credential.
//
// Commits go only to the run's settled agent/* branch, always on top of the
// last commit the platform recorded for the run (or the base commit). If anyone
// else pushed to the branch, nothing is written and the caller gets
// branch_moved.
//
// Retries never duplicate a commit:
//   - A key that already has a recorded commit returns that commit.
//   - Every commit message ends with trailers naming the run and the key. If an
//     earlier attempt's commit reached GitHub but was never recorded (lost
//     response, crash), the retry finds it at the branch head and records it.

export type RunCommit = {
  sha: string;
  parentSha: string;
  branch: string;
  treeSha: string;
  filesChanged: string[];
  url: string;
  /** False when an earlier attempt with the same key made this commit. */
  created: boolean;
};

const IDEMPOTENCY_KEY = /^[A-Za-z0-9._:-]{8,128}$/;

/** The trailer block that ends every platform commit message. */
export function commitTrailers(runId: string, idempotencyKey: string): string {
  return `Platform-Run: ${runId}\nPlatform-Idempotency-Key: ${idempotencyKey}`;
}

export async function createRunCommit(
  deps: { db: Database; github: GitHubClient; logger: Logger },
  input: {
    runId: string;
    files: FileChange[];
    message: string;
    idempotencyKey: string;
    requestId?: string;
  },
): Promise<RunCommit> {
  const { db, github, logger } = deps;
  if (!IDEMPOTENCY_KEY.test(input.idempotencyKey)) {
    // The create_commit contract already enforces this; it matters here because
    // the key is written into the commit message.
    throw new Error('Invalid idempotency key');
  }
  const { run, repository } = await loadRun(db, input.runId);
  const repo: RepoRef = { owner: repository.owner, name: repository.name };
  const urlOf = (sha: string) =>
    `https://github.com/${repository.owner}/${repository.name}/commit/${sha}`;

  // Same key again: return what the first call made, whatever the run's state now.
  const recorded = await findByKey(db, run.id, input.idempotencyKey);
  if (recorded) return { ...toResult(recorded, urlOf), created: false };

  requireActive(run);
  const branch = run.branchName;
  if (!branch || !run.baseSha || !(await branchRecorded(db, run.id))) {
    throw new RunOperationError('branch_not_ready', `Run ${run.id} has no branch yet.`);
  }
  if (!isAgentWritableBranch(branch, repository.defaultBranch)) {
    throw new RunOperationError('policy_violation', `Branch '${branch}' is not an agent branch.`);
  }
  if (input.files.length === 0) {
    throw new RunOperationError('no_changes', `Run ${run.id} has no file changes to commit.`);
  }
  const violations = commitPolicyViolations(
    input.files.map((f) => ({
      path: f.path,
      deleted: 'delete' in f,
      sizeBytes: 'delete' in f ? 0 : Buffer.byteLength(f.content, 'utf8'),
    })),
  );
  if (violations.length > 0) {
    throw new RunOperationError('policy_violation', 'The changes break commit policy.', {
      violations,
    });
  }

  // On top of the last commit this run recorded, or the commit the branch started at.
  const [tip] = await db
    .select({ sha: commits.sha })
    .from(commits)
    .where(eq(commits.runId, run.id))
    .orderBy(desc(commits.createdAt))
    .limit(1);
  const parentSha = tip?.sha ?? run.baseSha;
  const message = `${input.message.trim()}\n\n${commitTrailers(run.id, input.idempotencyKey)}`;

  let made: { sha: string; treeSha: string };
  let created = true;
  try {
    made = await github.createCommitFromFiles(repo, {
      branch,
      parentSha,
      files: input.files,
      message,
    });
  } catch (error) {
    if (!isGitHubError(error, 'branch_moved') || !error.branch) throw error;
    // Was it us? An earlier attempt with this key whose response was lost.
    const head = await github.getCommit(repo, error.branch.actualSha);
    const ours =
      head.message === message && head.parentShas.length === 1 && head.parentShas[0] === parentSha;
    if (!ours) {
      throw new RunOperationError(
        'branch_moved',
        `Branch '${branch}' moved on GitHub: someone else pushed to it.`,
        { branch: error.branch },
      );
    }
    logger.info({ runId: run.id, sha: head.sha }, 'found the commit of an earlier attempt');
    made = { sha: head.sha, treeSha: head.treeSha };
    created = false;
  }

  // Record it and audit once. Two attempts with the same key can both get here.
  const filesChanged = input.files.map((f) => f.path);
  const inserted = await db.transaction(async (tx) => {
    const [row] = await tx
      .insert(commits)
      .values({
        runId: run.id,
        sha: made.sha,
        parentSha,
        branch,
        message,
        filesChanged,
        treeHash: made.treeSha,
        idempotencyKey: input.idempotencyKey,
      })
      .onConflictDoNothing()
      .returning();
    if (!row) return null;
    await tx.insert(auditEvents).values({
      actorType: 'agent',
      actorId: run.agentId,
      action: 'commit.created',
      targetType: 'repository',
      targetId: repository.id,
      runId: run.id,
      requestId: input.requestId ?? null,
      metadata: { sha: made.sha, parent_sha: parentSha, branch, files_changed: filesChanged },
    });
    return row;
  });
  if (!inserted) {
    const winner = await findByKey(db, run.id, input.idempotencyKey);
    if (!winner) throw new Error(`Commit ${made.sha} conflicts with another run's record.`);
    return { ...toResult(winner, urlOf), created: false };
  }
  logger.info({ runId: run.id, sha: made.sha, branch }, 'commit created');
  return { ...toResult(inserted, urlOf), created };
}

type CommitRow = typeof commits.$inferSelect;

async function findByKey(db: Database, runId: string, key: string): Promise<CommitRow | undefined> {
  const [row] = await db
    .select()
    .from(commits)
    .where(and(eq(commits.runId, runId), eq(commits.idempotencyKey, key)));
  return row;
}

function toResult(row: CommitRow, urlOf: (sha: string) => string): Omit<RunCommit, 'created'> {
  return {
    sha: row.sha,
    parentSha: row.parentSha,
    branch: row.branch,
    treeSha: row.treeHash,
    filesChanged: row.filesChanged,
    url: urlOf(row.sha),
  };
}
