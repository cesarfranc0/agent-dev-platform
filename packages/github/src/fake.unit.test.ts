import { describe, expect, it } from 'vitest';
import { isGitHubError } from './client.ts';
import { FakeGitHub } from './fake.ts';

// What the shared suite can't see through the interface: file contents,
// deletions, external pushes and seeding rules.
const repo = { owner: 'demo', name: 'service' };
const seed = () =>
  new FakeGitHub({
    repo,
    files: { 'src/auth.ts': 'old', 'src/unused.ts': 'x' },
    issues: [{ title: 'Bug', body: 'Steps…' }],
    pullRequestNumbers: [2],
  });

async function branchOffMain(gh: FakeGitHub, name: string) {
  const sha = await gh.getBranchSha(repo, 'main');
  await gh.createBranch(repo, name, sha);
  return sha;
}

describe('FakeGitHub', () => {
  it('applies writes and deletes to a snapshot of the parent', async () => {
    const gh = seed();
    const parentSha = await branchOffMain(gh, 'agent/x');
    await gh.createCommitFromFiles(repo, {
      branch: 'agent/x',
      parentSha,
      message: 'fix: normalize email',
      files: [
        { path: 'src/auth.ts', content: 'new' },
        { path: 'test/auth.test.ts', content: 'test' },
        { path: 'src/unused.ts', delete: true },
      ],
    });
    expect(gh.filesAt('agent/x')).toEqual({ 'src/auth.ts': 'new', 'test/auth.test.ts': 'test' });
    expect(gh.filesAt('main')).toEqual({ 'src/auth.ts': 'old', 'src/unused.ts': 'x' });
  });

  it('gives identical trees the same tree hash but distinct commits', async () => {
    const gh = seed();
    const parentSha = await branchOffMain(gh, 'agent/a');
    await branchOffMain(gh, 'agent/b');
    const change = { message: 'same', files: [{ path: 'f', content: '1' }] };
    const a = await gh.createCommitFromFiles(repo, { ...change, branch: 'agent/a', parentSha });
    const b = await gh.createCommitFromFiles(repo, { ...change, branch: 'agent/b', parentSha });
    expect(a.treeSha).toBe(b.treeSha);
    expect(a.sha).not.toBe(b.sha);
  });

  it('detects a push by someone else as branch_moved', async () => {
    const gh = seed();
    const parentSha = await branchOffMain(gh, 'agent/x');
    const theirs = gh.pushExternally('agent/x', { 'src/auth.ts': 'human edit' });
    const error = await gh
      .createCommitFromFiles(repo, { branch: 'agent/x', parentSha, message: 'm', files: [] })
      .catch((e: unknown) => e);
    expect(isGitHubError(error, 'branch_moved') && error.branch?.actualSha).toBe(theirs);
    expect(gh.filesAt('agent/x')['src/auth.ts']).toBe('human edit');
  });

  it('gives different repositories different ids, and the same repository the same id', () => {
    const id = (name: string) => new FakeGitHub({ repo: { owner: 'demo', name } }).repo.id;
    expect(id('service-1')).not.toBe(id('service-2'));
    expect(id('service-1')).toBe(id('service-1'));
    expect(new FakeGitHub({ repo, id: 42 }).repo.id).toBe(42);
  });

  it('skips numbers already used by pull requests when seeding issues', () => {
    const gh = seed();
    expect(gh.addIssue({ title: 'second' }).number).toBe(3);
  });

  it('returns copies, so callers cannot mutate its state', async () => {
    const gh = seed();
    const issue = await gh.getIssue(repo, 1);
    issue.labels.push('tampered');
    expect((await gh.getIssue(repo, 1)).labels).toEqual([]);
  });

  it('keeps the head sha of an open pull request current', async () => {
    const gh = seed();
    const parentSha = await branchOffMain(gh, 'agent/x');
    const first = await gh.createCommitFromFiles(repo, {
      branch: 'agent/x',
      parentSha,
      message: 'one',
      files: [{ path: 'a', content: '1' }],
    });
    await gh.openPullRequest(repo, {
      head: 'agent/x',
      base: 'main',
      title: 't',
      body: '',
      draft: false,
    });
    const pushed = gh.pushExternally('agent/x', { a: '2' });
    expect(first.sha).not.toBe(pushed);
    expect((await gh.findPullRequestByHead(repo, 'agent/x'))?.headSha).toBe(pushed);
  });
});
