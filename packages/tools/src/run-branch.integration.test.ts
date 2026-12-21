import { agentBranchCandidates, createLogger } from '@adp/core';
import { agentRuns, auditEvents, repositories, type Database } from '@adp/db';
import {
  createTestDatabase,
  insertAgent,
  insertRepository,
  insertRun,
  insertTask,
} from '@adp/db/testing';
import { GitHubError, type GitHubClient } from '@adp/github';
import { FakeGitHub } from '@adp/github/testing';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createRunBranch } from './run-branch.ts';
import { RunOperationError } from './runs.ts';

// Branch creation against a real Postgres and the in-memory GitHub fake,
// including the retries and collisions the operation has to survive.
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

/** A registered repository, its fake GitHub twin, one task and one active run. */
async function setup(options: { defaultBranch?: string } = {}) {
  const repository = await insertRepository(db, { defaultBranch: options.defaultBranch ?? 'main' });
  const github = new FakeGitHub({
    repo: { owner: repository.owner, name: repository.name },
    files: { 'README.md': 'hello' },
  });
  const task = await insertTask(db, repository.id);
  const run = await insertRun(db, task.id, agentId);
  const mainSha = await github.getBranchSha(github.repo, 'main');
  const candidates = agentBranchCandidates(task.issueNumber, run.id);
  return { repository, github, task, run, mainSha, candidates };
}

const runRow = async (id: string) =>
  (await db.select().from(agentRuns).where(eq(agentRuns.id, id)))[0]!;
const branchAudits = (runId: string) =>
  db.select().from(auditEvents).where(eq(auditEvents.runId, runId));

describe('createRunBranch', () => {
  it('creates agent/task-<issue>-<suffix> at the default-branch head and records it', async () => {
    const { github, run, task, repository, mainSha, candidates } = await setup();

    const result = await createRunBranch(
      { db, github, logger },
      { runId: run.id, requestId: 'req_1' },
    );

    expect(result).toEqual({ branchName: candidates[0], baseSha: mainSha, created: true });
    expect(result.branchName).toMatch(new RegExp(`^agent/task-${task.issueNumber}-[0-9a-f]{6}$`));
    expect(await github.getBranchSha(github.repo, result.branchName)).toBe(mainSha);
    const row = await runRow(run.id);
    expect([row.branchName, row.baseSha]).toEqual([result.branchName, mainSha]);
    const audits = await branchAudits(run.id);
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({
      action: 'branch.created',
      actorType: 'agent',
      actorId: agentId,
      targetType: 'repository',
      targetId: repository.id,
      requestId: 'req_1',
      metadata: { branch: result.branchName, base_sha: mainSha, issue_number: task.issueNumber },
    });
  });

  it('is idempotent: a second call returns the same branch and audits nothing new', async () => {
    const { github, run } = await setup();
    const first = await createRunBranch({ db, github, logger }, { runId: run.id });
    const second = await createRunBranch({ db, github, logger }, { runId: run.id });

    expect(second).toEqual({ ...first, created: false });
    expect(await branchAudits(run.id)).toHaveLength(1);
  });

  it('keeps a finished run on its branch after commits moved the branch head', async () => {
    const { github, run, mainSha } = await setup();
    const first = await createRunBranch({ db, github, logger }, { runId: run.id });
    // The agent commits; the branch head is no longer the base commit.
    github.pushExternally(first.branchName, { 'fix.ts': 'export {}' });
    const calls: string[] = [];
    const watched: GitHubClient = Object.assign(Object.create(github) as GitHubClient, {
      getBranchSha: (...a: Parameters<GitHubClient['getBranchSha']>) => (
        calls.push('getBranchSha'),
        github.getBranchSha(...a)
      ),
      createBranch: (...a: Parameters<GitHubClient['createBranch']>) => (
        calls.push('createBranch'),
        github.createBranch(...a)
      ),
    });

    const again = await createRunBranch({ db, github: watched, logger }, { runId: run.id });
    expect(again).toEqual({ branchName: first.branchName, baseSha: mainSha, created: false });
    expect((await runRow(run.id)).branchName).toBe(first.branchName);
    expect(calls).toEqual([]);
    expect(await branchAudits(run.id)).toHaveLength(1);
  });

  it('keeps the original base commit on retry, even if the default branch moved', async () => {
    const { github, run, mainSha } = await setup();
    const flaky: GitHubClient = Object.assign(Object.create(github) as GitHubClient, {
      createBranch: () => Promise.reject(new GitHubError('unavailable', 'GitHub is down')),
    });
    await expect(createRunBranch({ db, github: flaky, logger }, { runId: run.id })).rejects.toThrow(
      'GitHub is down',
    );
    github.pushExternally('main', { 'README.md': 'changed' });

    const result = await createRunBranch({ db, github, logger }, { runId: run.id });
    expect(result.baseSha).toBe(mainSha);
    expect(await github.getBranchSha(github.repo, result.branchName)).toBe(mainSha);
  });

  it('recovers when GitHub created the branch but the attempt failed before recording it', async () => {
    const { github, run, candidates } = await setup();
    // The branch is created, then the response is lost (timeout, crash).
    const lossy: GitHubClient = Object.assign(Object.create(github) as GitHubClient, {
      createBranch: async (...args: Parameters<GitHubClient['createBranch']>) => {
        await github.createBranch(...args);
        throw new GitHubError('unavailable', 'connection reset');
      },
    });
    await expect(createRunBranch({ db, github: lossy, logger }, { runId: run.id })).rejects.toThrow(
      'connection reset',
    );
    expect(await branchAudits(run.id)).toHaveLength(0);

    const result = await createRunBranch({ db, github, logger }, { runId: run.id });
    expect(result).toMatchObject({ branchName: candidates[0], created: false });
    expect(await branchAudits(run.id)).toHaveLength(1);
  });

  it('takes the next name when another run already holds the first', async () => {
    const { github, run, task, candidates } = await setup();
    const otherTask = await insertTask(db, task.repositoryId);
    await insertRun(db, otherTask.id, agentId, { branchName: candidates[0] });

    const result = await createRunBranch({ db, github, logger }, { runId: run.id });
    expect(result.branchName).toBe(candidates[1]);
  });

  it('takes the next name when a branch with that name exists on GitHub at another commit', async () => {
    const { github, run, mainSha, candidates } = await setup();
    await github.createBranch(github.repo, candidates[0]!, mainSha);
    github.pushExternally(candidates[0]!, { 'stranger.txt': 'not ours' });

    const result = await createRunBranch({ db, github, logger }, { runId: run.id });
    expect(result).toMatchObject({ branchName: candidates[1], created: true });
    expect((await runRow(run.id)).branchName).toBe(candidates[1]);
    expect(github.filesAt(candidates[0]!)).toHaveProperty('stranger.txt');
  });

  it('agrees on one branch and one audit event when called three times at once', async () => {
    const { github, run } = await setup();
    // Make them really overlap at the audit step: open every connection first,
    // and hold each attempt's last GitHub call until all three have made theirs.
    // (Without this, the first attempt finished before the others started, and
    // removing the row lock went unnoticed.)
    await Promise.all([1, 2, 3].map(() => db.execute(sql`select pg_sleep(0.05)`)));
    let arrived = 0;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const lastCall = async () => {
      if (++arrived === 3) release();
      await gate;
    };
    const gated: GitHubClient = Object.assign(Object.create(github) as GitHubClient, {
      // The attempt that creates the branch: its last call is createBranch.
      createBranch: async (...args: Parameters<GitHubClient['createBranch']>) => {
        await github.createBranch(...args);
        await lastCall();
      },
      // The others find it exists and read its head: that is their last call.
      getBranchSha: async (...args: Parameters<GitHubClient['getBranchSha']>) => {
        const sha = await github.getBranchSha(...args);
        if (args[1] !== 'main') await lastCall();
        return sha;
      },
    });
    const results = await Promise.all(
      [1, 2, 3].map(() => createRunBranch({ db, github: gated, logger }, { runId: run.id })),
    );

    expect(new Set(results.map((r) => r.branchName)).size).toBe(1);
    expect(results.filter((r) => r.created)).toHaveLength(1);
    expect(await branchAudits(run.id)).toHaveLength(1);
  });

  it('refuses a name the policy rejects, before touching GitHub or the run', async () => {
    // A repository whose default branch happens to be one of this run's names.
    const { github, run, repository, candidates } = await setup();
    await db
      .update(repositories)
      .set({ defaultBranch: candidates[2] })
      .where(eq(repositories.id, repository.id));
    let githubCalls = 0;
    const counting: GitHubClient = Object.assign(Object.create(github) as GitHubClient, {
      getBranchSha: () => (githubCalls++, Promise.reject(new Error('unexpected'))),
      createBranch: () => (githubCalls++, Promise.reject(new Error('unexpected'))),
    });

    const error = await createRunBranch({ db, github: counting, logger }, { runId: run.id }).catch(
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(RunOperationError);
    expect(error).toMatchObject({ problem: 'policy_violation' });
    expect((error as Error).message).toContain('is the default branch');
    expect(githubCalls).toBe(0);
    expect((await runRow(run.id)).branchName).toBeNull();
  });

  it('rejects unknown and finished runs', async () => {
    const { github, task } = await setup();
    await expect(
      createRunBranch({ db, github, logger }, { runId: 'run_0000000000007000800000000000000' }),
    ).rejects.toMatchObject({ problem: 'run_not_found' });

    const finished = await insertRun(db, task.id, agentId, { state: 'ABANDONED' });
    await expect(
      createRunBranch({ db, github, logger }, { runId: finished.id }),
    ).rejects.toMatchObject({ problem: 'run_not_active' });
  });
});
