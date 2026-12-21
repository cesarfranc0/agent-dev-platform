import { beforeAll, describe, expect, it } from 'vitest';
import { isGitHubError, type GitHubClient, type GitHubErrorKind, type RepoRef } from './client.ts';

// The behavior every GitHubClient must have. The fake runs it in CI on every
// push (fake.contract.test.ts); the Octokit client runs it nightly against a
// throwaway repository (F1.1b). If the fake passes and the real client fails,
// the fake is lying, and tests built on it can't be trusted.
//
// The suite only uses the interface, creates uniquely named branches, and never
// deletes anything, so it can run repeatedly against a real repository.

/**
 * Every branch this process creates starts with this prefix, so a run's
 * cleanup can tell its own branches from another run's, even when a local run
 * and the nightly run overlap.
 */
export const SUITE_RUN_PREFIX = `agent/suite-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

export type SuiteContext = {
  client: GitHubClient;
  repo: RepoRef;
  defaultBranch: string;
  /** An open issue that exists before the suite runs. */
  knownIssue: { number: number; title: string };
  /**
   * An open pull request that exists before the suite runs. GitHub's issue list
   * shows a new pull request only after a few seconds, so a PR opened during the
   * run can't prove that pull requests are filtered out of issue lists.
   */
  knownPullRequest: number;
};

async function expectKind(promise: Promise<unknown>, kind: GitHubErrorKind) {
  const error = await promise.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(error, `expected a '${kind}' GitHubError`).toBeDefined();
  expect(isGitHubError(error) ? error.kind : error).toBe(kind);
}

export function describeGitHubClient(
  name: string,
  setup: () => SuiteContext | Promise<SuiteContext>,
) {
  describe(`GitHubClient behavior: ${name}`, () => {
    let ctx: SuiteContext;
    let n = 0;
    const branchName = () => `${SUITE_RUN_PREFIX}-${n++}`;
    const missingRepo = () => ({ ...ctx.repo, name: `${ctx.repo.name}-does-not-exist` });

    /** A new branch off the default branch, plus its starting sha. */
    async function newBranch() {
      const branch = branchName();
      const base = await ctx.client.getBranchSha(ctx.repo, ctx.defaultBranch);
      await ctx.client.createBranch(ctx.repo, branch, base);
      return { branch, base };
    }

    const commit = (branch: string, parentSha: string, content = 'x') =>
      ctx.client.createCommitFromFiles(ctx.repo, {
        branch,
        parentSha,
        files: [{ path: `suite/${branch.replaceAll('/', '-')}.txt`, content }],
        message: 'test: suite commit',
      });

    beforeAll(async () => {
      ctx = await setup();
    });

    describe('repositories', () => {
      it('returns identity and default branch', async () => {
        const repo = await ctx.client.getRepository(ctx.repo);
        expect(repo).toMatchObject({ owner: ctx.repo.owner, name: ctx.repo.name });
        expect(repo.defaultBranch).toBe(ctx.defaultBranch);
        expect(Number.isInteger(repo.id)).toBe(true);
      });

      it("reports a repository it can't see as not_found", async () => {
        await expectKind(ctx.client.getRepository(missingRepo()), 'not_found');
      });
    });

    describe('issues', () => {
      it('returns a known issue with a string body', async () => {
        const issue = await ctx.client.getIssue(ctx.repo, ctx.knownIssue.number);
        expect(issue).toMatchObject({ ...ctx.knownIssue, state: 'open' });
        expect(typeof issue.body).toBe('string');
        expect(issue.nodeId).toMatch(/\S/);
        expect(issue.authorAssociation).toMatch(/^[A-Z_]+$/);
        expect(issue.url).toContain(`/issues/${ctx.knownIssue.number}`);
      });

      it('reports a missing issue as not_found', async () => {
        await expectKind(ctx.client.getIssue(ctx.repo, 999_999), 'not_found');
      });

      it('reports a pull request number as not_found', async () => {
        await expectKind(ctx.client.getIssue(ctx.repo, ctx.knownPullRequest), 'not_found');
      });

      it('lists open issues oldest first, without pull requests', async () => {
        const issues = await ctx.client.listOpenIssues(ctx.repo);
        expect(issues.map((i) => i.number)).toContain(ctx.knownIssue.number);
        expect(issues.map((i) => i.number)).not.toContain(ctx.knownPullRequest);
        const numbers = issues.map((i) => i.number);
        expect(numbers).toEqual([...numbers].sort((a, b) => a - b));
        expect(issues.every((i) => i.state === 'open')).toBe(true);
      });
    });

    describe('branches', () => {
      it('creates a branch at the given commit', async () => {
        const { branch, base } = await newBranch();
        expect(await ctx.client.getBranchSha(ctx.repo, branch)).toBe(base);
      });

      it('refuses to create a branch that exists', async () => {
        const { branch, base } = await newBranch();
        await expectKind(ctx.client.createBranch(ctx.repo, branch, base), 'conflict');
      });

      it('reports a missing branch as not_found', async () => {
        await expectKind(ctx.client.getBranchSha(ctx.repo, branchName()), 'not_found');
      });
    });

    describe('commits', () => {
      it('commits on top of the parent and moves the branch', async () => {
        const { branch, base } = await newBranch();
        const created = await commit(branch, base);
        expect(created.sha).toMatch(/^[0-9a-f]{40}$/);
        expect(created.sha).not.toBe(base);
        expect(await ctx.client.getBranchSha(ctx.repo, branch)).toBe(created.sha);
      });

      it('refuses a stale parent with branch_moved and writes nothing', async () => {
        const { branch, base } = await newBranch();
        const first = await commit(branch, base, 'first');
        const error = await commit(branch, base, 'second').catch((e: unknown) => e);
        expect(isGitHubError(error, 'branch_moved')).toBe(true);
        if (isGitHubError(error)) {
          expect(error.branch).toEqual({ name: branch, expectedSha: base, actualSha: first.sha });
        }
        expect(await ctx.client.getBranchSha(ctx.repo, branch)).toBe(first.sha);
      });

      it('reports a missing branch as not_found', async () => {
        const base = await ctx.client.getBranchSha(ctx.repo, ctx.defaultBranch);
        await expectKind(commit(branchName(), base), 'not_found');
      });

      it('reads a commit back: parent, tree and exact message', async () => {
        const { branch, base } = await newBranch();
        const message = 'test: read back\n\nPlatform-Run: run_suite';
        const created = await ctx.client.createCommitFromFiles(ctx.repo, {
          branch,
          parentSha: base,
          files: [{ path: `suite/${branch.replaceAll('/', '-')}.txt`, content: 'y' }],
          message,
        });
        expect(await ctx.client.getCommit(ctx.repo, created.sha)).toEqual({
          sha: created.sha,
          treeSha: created.treeSha,
          parentShas: [base],
          message,
        });
      });

      it('reports an unknown commit as not_found', async () => {
        await expectKind(ctx.client.getCommit(ctx.repo, '0'.repeat(39) + '1'), 'not_found');
      });
    });

    describe('pull requests', () => {
      const open = (head: string) =>
        ctx.client.openPullRequest(ctx.repo, {
          head,
          base: ctx.defaultBranch,
          title: 'test: suite pull request',
          body: 'Opened by the GitHubClient behavior suite.',
          draft: true,
        });

      it('refuses a pull request with no new commits', async () => {
        const { branch } = await newBranch();
        await expectKind(open(branch), 'conflict');
      });

      it('opens one pull request per branch and finds it again', async () => {
        const { branch, base } = await newBranch();
        const head = await commit(branch, base);
        expect(await ctx.client.findPullRequestByHead(ctx.repo, branch)).toBeNull();

        const pr = await open(branch);
        expect(pr).toMatchObject({ head: branch, headSha: head.sha, state: 'open', draft: true });
        expect(pr.url).toContain(`/pull/${pr.number}`);

        expect(await ctx.client.findPullRequestByHead(ctx.repo, branch)).toEqual(pr);
        await expectKind(open(branch), 'conflict');
      });

      it('allows the same head into a different base, as GitHub does', async () => {
        const { branch: otherBase } = await newBranch();
        const { branch, base } = await newBranch();
        await commit(branch, base);
        await open(branch);
        const second = await ctx.client.openPullRequest(ctx.repo, {
          head: branch,
          base: otherBase,
          title: 'test: suite pull request into another base',
          body: 'Opened by the GitHubClient behavior suite.',
          draft: true,
        });
        expect(second.base).toBe(otherBase);
      });

      it('never treats a new pull request as an issue', async () => {
        const { branch, base } = await newBranch();
        await commit(branch, base);
        const pr = await open(branch);
        await expectKind(ctx.client.getIssue(ctx.repo, pr.number), 'not_found');
        // On a fake this is checked immediately; on GitHub the list may lag, so
        // 'lists open issues ... without pull requests' uses an existing PR.
        const issues = await ctx.client.listOpenIssues(ctx.repo);
        expect(issues.map((i) => i.number)).not.toContain(pr.number);
      });
    });
  });
}
