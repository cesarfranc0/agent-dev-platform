import { createLogger } from '@adp/core';
import { agentRuns, auditEvents, commits, type Database } from '@adp/db';
import {
  createTestDatabase,
  PG,
  pgErrorCode,
  insertAgent,
  insertRepository,
  insertRun,
  insertTask,
} from '@adp/db/testing';
import { GitHubError, type FileChange, type GitHubClient } from '@adp/github';
import { FakeGitHub } from '@adp/github/testing';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createRunBranch } from './run-branch.ts';
import { commitTrailers, createRunCommit } from './run-commit.ts';
import { RunOperationError } from './runs.ts';

// Commits against a real Postgres and the in-memory GitHub fake, including the
// partial failures and retries an agent's create_commit has to survive.
let db: Database;
let drop: () => Promise<void>;
let agentId: string;
const logger = createLogger({ level: 'silent' });

beforeAll(async () => {
  ({ db, drop } = await createTestDatabase());
  agentId = (await insertAgent(db)).id;
});
afterAll(async () => {
  await drop();
});

const FIX: FileChange[] = [{ path: 'src/user.ts', content: 'export const fixed = true;\n' }];

/** A registered repository, its fake twin, and an active run whose branch exists. */
async function setup() {
  const repository = await insertRepository(db);
  const github = new FakeGitHub({
    repo: { owner: repository.owner, name: repository.name },
    files: { 'src/user.ts': 'export const fixed = false;\n', 'README.md': 'hello' },
  });
  const task = await insertTask(db, repository.id);
  const run = await insertRun(db, task.id, agentId);
  const branch = await createRunBranch({ db, github, logger }, { runId: run.id });
  return { repository, github, run, branch: branch.branchName, baseSha: branch.baseSha };
}

const commit = (
  github: GitHubClient,
  runId: string,
  overrides: Partial<Parameters<typeof createRunCommit>[1]> = {},
) =>
  createRunCommit(
    { db, github, logger },
    {
      runId,
      files: FIX,
      message: 'fix: accept uppercase emails',
      idempotencyKey: 'commit-0001',
      ...overrides,
    },
  );

/** A client whose createCommitFromFiles is replaced; everything else is the fake. */
const withCommit = (github: FakeGitHub, impl: GitHubClient['createCommitFromFiles']) =>
  Object.assign(Object.create(github) as GitHubClient, { createCommitFromFiles: impl });

const commitRows = (runId: string) => db.select().from(commits).where(eq(commits.runId, runId));
const commitAudits = (runId: string) =>
  db
    .select()
    .from(auditEvents)
    .where(and(eq(auditEvents.runId, runId), eq(auditEvents.action, 'commit.created')));

describe('createRunCommit', () => {
  it('commits to the run branch on top of the base commit, with trailers, and records it', async () => {
    const { github, run, branch, baseSha, repository } = await setup();

    const result = await commit(github, run.id, { requestId: 'req_c1' });

    expect(result).toMatchObject({
      parentSha: baseSha,
      branch,
      filesChanged: ['src/user.ts'],
      created: true,
    });
    expect(result.url).toBe(
      `https://github.com/${repository.owner}/${repository.name}/commit/${result.sha}`,
    );
    expect(await github.getBranchSha(github.repo, branch)).toBe(result.sha);
    expect(github.filesAt(branch)['src/user.ts']).toBe('export const fixed = true;\n');
    expect(github.commitMessage(result.sha)).toBe(
      `fix: accept uppercase emails\n\n${commitTrailers(run.id, 'commit-0001')}`,
    );
    const [row] = await commitRows(run.id);
    expect(row).toMatchObject({
      sha: result.sha,
      treeHash: result.treeSha,
      idempotencyKey: 'commit-0001',
    });
    const audits = await commitAudits(run.id);
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({
      actorType: 'agent',
      actorId: agentId,
      requestId: 'req_c1',
      metadata: { sha: result.sha, parent_sha: baseSha, branch, files_changed: ['src/user.ts'] },
    });
  });

  it('returns the same commit for the same key, without touching GitHub', async () => {
    const { github, run, branch } = await setup();
    const first = await commit(github, run.id);
    const untouchable = withCommit(github, () => Promise.reject(new Error('must not be called')));

    const again = await commit(untouchable, run.id);
    expect(again).toEqual({ ...first, created: false });
    expect(await github.getBranchSha(github.repo, branch)).toBe(first.sha);
    expect(await commitRows(run.id)).toHaveLength(1);
  });

  it('stacks a second commit (new key) on the first', async () => {
    const { github, run, branch } = await setup();
    const first = await commit(github, run.id);
    const second = await commit(github, run.id, {
      idempotencyKey: 'commit-0002',
      files: [{ path: 'test/user.test.ts', content: 'test' }],
      message: 'test: cover uppercase emails',
    });
    expect(second.parentSha).toBe(first.sha);
    expect(Object.keys(github.filesAt(branch)).sort()).toEqual([
      'README.md',
      'src/user.ts',
      'test/user.test.ts',
    ]);
  });

  it('retries after a failure before the branch moved (e.g. the ref update failed): one commit', async () => {
    const { github, run, branch, baseSha } = await setup();
    const failing = withCommit(github, () =>
      Promise.reject(new GitHubError('unavailable', 'ref update failed')),
    );
    await expect(commit(failing, run.id)).rejects.toThrow('ref update failed');
    expect(await github.getBranchSha(github.repo, branch)).toBe(baseSha);

    const result = await commit(github, run.id);
    expect(result).toMatchObject({ parentSha: baseSha, created: true });
    expect(await commitRows(run.id)).toHaveLength(1);
  });

  it('recognizes its own commit when GitHub made it but the response was lost: one commit', async () => {
    const { github, run, branch, baseSha } = await setup();
    const lossy = withCommit(github, async (...args) => {
      await github.createCommitFromFiles(...args);
      throw new GitHubError('unavailable', 'connection reset');
    });
    await expect(commit(lossy, run.id)).rejects.toThrow('connection reset');
    const lost = await github.getBranchSha(github.repo, branch);
    expect(lost).not.toBe(baseSha);
    expect(await commitRows(run.id)).toHaveLength(0);

    const result = await commit(github, run.id);
    expect(result).toMatchObject({ sha: lost, parentSha: baseSha, created: false });
    expect(await github.getBranchSha(github.repo, branch)).toBe(lost);
    expect(await commitRows(run.id)).toHaveLength(1);
    expect(await commitAudits(run.id)).toHaveLength(1);
  });

  it('reports branch_moved when someone else pushed, and writes nothing', async () => {
    const { github, run, branch, baseSha } = await setup();
    const theirs = github.pushExternally(branch, { 'README.md': 'human edit' });

    const error = await commit(github, run.id).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(RunOperationError);
    expect(error).toMatchObject({
      problem: 'branch_moved',
      branch: { name: branch, expectedSha: baseSha, actualSha: theirs },
    });
    expect(await github.getBranchSha(github.repo, branch)).toBe(theirs);
    expect(await commitRows(run.id)).toHaveLength(0);
  });

  it("doesn't mistake a different key's commit for its own", async () => {
    const { github, run } = await setup();
    // Another key's commit reached GitHub, but its response was lost.
    const lossy = withCommit(github, async (...args) => {
      await github.createCommitFromFiles(...args);
      throw new GitHubError('unavailable', 'connection reset');
    });
    await expect(commit(lossy, run.id, { idempotencyKey: 'commit-other' })).rejects.toThrow();

    await expect(commit(github, run.id)).rejects.toMatchObject({ problem: 'branch_moved' });
  });

  it('agrees on one commit and one audit event when the same key is sent three times at once', async () => {
    const { github, run } = await setup();
    // Open every connection first, and hold each attempt's last GitHub call
    // until all three have made theirs, so they reach the database together.
    await Promise.all([1, 2, 3].map(() => db.execute(sql`select pg_sleep(0.05)`)));
    let arrived = 0;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const lastCall = async () => {
      if (++arrived === 3) release();
      await gate;
    };
    const gated: GitHubClient = Object.assign(Object.create(github) as GitHubClient, {
      // The winner's last call is the commit; the others find it via getCommit.
      createCommitFromFiles: async (...args: Parameters<GitHubClient['createCommitFromFiles']>) => {
        const made = await github.createCommitFromFiles(...args);
        await lastCall();
        return made;
      },
      getCommit: async (...args: Parameters<GitHubClient['getCommit']>) => {
        const info = await github.getCommit(...args);
        await lastCall();
        return info;
      },
    });

    const results = await Promise.all([1, 2, 3].map(() => commit(gated, run.id)));
    expect(new Set(results.map((r) => r.sha)).size).toBe(1);
    expect(await commitRows(run.id)).toHaveLength(1);
    expect(await commitAudits(run.id)).toHaveLength(1);
  });

  it('refuses policy violations before touching GitHub, listing every one', async () => {
    const { github, run, branch, baseSha } = await setup();
    const untouchable = withCommit(github, () => Promise.reject(new Error('must not be called')));
    const error = await commit(untouchable, run.id, {
      files: [
        { path: '.github/workflows/ci.yml', content: 'on: push' },
        { path: 'src/ok.ts', content: 'ok' },
        { path: '../outside', content: 'x' },
      ],
    }).catch((e: unknown) => e);

    expect(error).toMatchObject({
      problem: 'policy_violation',
      violations: [
        { path: '.github/workflows/ci.yml', rule: 'ci_files_protected' },
        { path: '../outside', rule: 'path_invalid' },
      ],
    });
    expect(await github.getBranchSha(github.repo, branch)).toBe(baseSha);
  });

  it('refuses an empty change, a run without a settled branch, and an ended run', async () => {
    const { github, run, repository } = await setup();
    await expect(commit(github, run.id, { files: [] })).rejects.toMatchObject({
      problem: 'no_changes',
    });

    const task = await insertTask(db, repository.id);
    const noBranch = await insertRun(db, task.id, agentId);
    await expect(commit(github, noBranch.id)).rejects.toMatchObject({
      problem: 'branch_not_ready',
    });
    // A reserved name alone isn't enough: the branch must be recorded as created.
    await db
      .update(agentRuns)
      .set({ branchName: `agent/task-${task.issueNumber}-abcdef`, baseSha: 'a'.repeat(40) })
      .where(eq(agentRuns.id, noBranch.id));
    await expect(commit(github, noBranch.id)).rejects.toMatchObject({
      problem: 'branch_not_ready',
    });

    await db.update(agentRuns).set({ state: 'ABANDONED' }).where(eq(agentRuns.id, run.id));
    await expect(commit(github, run.id)).rejects.toMatchObject({ problem: 'run_not_active' });
  });

  it('still returns the recorded commit for its key after the run ended', async () => {
    const { github, run } = await setup();
    const first = await commit(github, run.id);
    await db.update(agentRuns).set({ state: 'COMPLETED' }).where(eq(agentRuns.id, run.id));
    expect(await commit(github, run.id)).toEqual({ ...first, created: false });
  });

  it('rejects a key that could forge a trailer line', async () => {
    const { github, run } = await setup();
    await expect(
      commit(github, run.id, { idempotencyKey: 'commit-1\nPlatform-Run: run_x' }),
    ).rejects.toThrow('Invalid idempotency key');
  });

  it('the database refuses two commits with the same key in one run', async () => {
    const { run, branch, baseSha } = await setup();
    const row = (sha: string) => ({
      runId: run.id,
      sha,
      parentSha: baseSha,
      branch,
      message: 'm',
      filesChanged: ['a'],
      treeHash: 'f'.repeat(40),
      idempotencyKey: 'commit-dup1',
    });
    await db.insert(commits).values(row('1'.repeat(40)));
    const error = await db
      .insert(commits)
      .values(row('2'.repeat(40)))
      .catch((e: unknown) => e);
    expect(pgErrorCode(error)).toBe(PG.UNIQUE_VIOLATION);
  });
});
