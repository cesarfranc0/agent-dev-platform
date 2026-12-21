/* eslint-disable @typescript-eslint/require-await --
   The methods are async on purpose: a thrown GitHubError must become a rejected
   promise, as it does with the real client, never a synchronous throw. */
import { createHash } from 'node:crypto';
import {
  GitHubError,
  type Commit,
  type CommitInfo,
  type GitHubClient,
  type Issue,
  type NewCommit,
  type NewPullRequest,
  type PullRequest,
  type RepoRef,
  type Repository,
} from './client.ts';

// An in-memory GitHub with the same observable behavior as the real one, for
// tests that must run in milliseconds without network or tokens. It models only
// what the GitHubClient interface exposes: one repository, its issues, a commit
// graph of whole-file snapshots, branches and pull requests.

type StoredCommit = { tree: Map<string, string>; parent: string | null; message: string };

export type FakeGitHubSeed = {
  repo: RepoRef;
  /** GitHub's numeric id. Defaults to a stable hash of owner/name. */
  id?: number;
  defaultBranch?: string;
  private?: boolean;
  /** Files of the initial commit on the default branch. */
  files?: Record<string, string>;
  issues?: Array<Partial<Issue> & { title: string }>;
  /** Issue numbers that are pull requests (GitHub shares one number sequence). */
  pullRequestNumbers?: number[];
};

const hash = (text: string) => createHash('sha1').update(text).digest('hex');

export class FakeGitHub implements GitHubClient {
  readonly repo: Repository;
  private readonly issues = new Map<number, Issue>();
  private readonly prNumbers = new Set<number>();
  private readonly commits = new Map<string, StoredCommit>();
  private readonly branches = new Map<string, string>();
  private readonly pulls: PullRequest[] = [];
  private nextNumber = 1;
  private counter = 0;

  constructor(seed: FakeGitHubSeed) {
    this.repo = {
      id: seed.id ?? parseInt(hash(`${seed.repo.owner}/${seed.repo.name}`).slice(0, 8), 16),
      owner: seed.repo.owner,
      name: seed.repo.name,
      defaultBranch: seed.defaultBranch ?? 'main',
      private: seed.private ?? false,
    };
    const root = this.store(new Map(Object.entries(seed.files ?? {})), null, 'Initial commit');
    this.branches.set(this.repo.defaultBranch, root);
    for (const n of seed.pullRequestNumbers ?? []) this.prNumbers.add(n);
    for (const issue of seed.issues ?? []) this.addIssue(issue);
  }

  // ── Test helpers (not part of GitHubClient) ──

  addIssue(issue: Partial<Issue> & { title: string }): Issue {
    while (this.prNumbers.has(this.nextNumber)) this.nextNumber++;
    const number = issue.number ?? this.nextNumber;
    this.nextNumber = Math.max(this.nextNumber, number + 1);
    const full: Issue = {
      number,
      nodeId: `I_fake_${this.repo.id}_${number}`,
      authorAssociation: 'OWNER',
      body: '',
      state: 'open',
      labels: [],
      author: 'octocat',
      url: `https://github.com/${this.repo.owner}/${this.repo.name}/issues/${number}`,
      ...issue,
    };
    this.issues.set(number, full);
    return full;
  }

  /** Simulates someone else pushing to a branch (e.g. a human fixing up an agent PR). */
  pushExternally(branch: string, files: Record<string, string>): string {
    const head = this.requireBranch(branch);
    const tree = new Map(this.commits.get(head)!.tree);
    for (const [path, content] of Object.entries(files)) tree.set(path, content);
    const sha = this.store(tree, head, 'External push');
    this.branches.set(branch, sha);
    return sha;
  }

  /** Changes an issue in place, as a GitHub user editing or closing it would. */
  updateIssue(number: number, changes: Partial<Omit<Issue, 'number' | 'nodeId'>>): void {
    const issue = this.issues.get(number);
    if (!issue) throw new Error(`no issue #${number}`);
    Object.assign(issue, changes);
  }

  /** Files at a branch head, for assertions. */
  filesAt(branch: string): Record<string, string> {
    return Object.fromEntries(this.commits.get(this.requireBranch(branch))!.tree);
  }

  commitMessage(sha: string): string | undefined {
    return this.commits.get(sha)?.message;
  }

  // ── GitHubClient ──

  async getRepository(repo: RepoRef): Promise<Repository> {
    this.requireRepo(repo);
    return { ...this.repo };
  }

  async getIssue(repo: RepoRef, number: number): Promise<Issue> {
    this.requireRepo(repo);
    const issue = this.issues.get(number);
    if (!issue) throw new GitHubError('not_found', `Issue #${number} not found`);
    return structuredClone(issue);
  }

  async listOpenIssues(repo: RepoRef): Promise<Issue[]> {
    this.requireRepo(repo);
    return [...this.issues.values()]
      .filter((i) => i.state === 'open')
      .sort((a, b) => a.number - b.number)
      .map((i) => structuredClone(i));
  }

  async getBranchSha(repo: RepoRef, branch: string): Promise<string> {
    this.requireRepo(repo);
    return this.requireBranch(branch);
  }

  async createBranch(repo: RepoRef, branch: string, sha: string): Promise<void> {
    this.requireRepo(repo);
    if (this.branches.has(branch))
      throw new GitHubError('conflict', `Branch '${branch}' already exists`);
    if (!this.commits.has(sha)) throw new GitHubError('conflict', `Commit ${sha} does not exist`);
    this.branches.set(branch, sha);
  }

  async getCommit(repo: RepoRef, sha: string): Promise<CommitInfo> {
    this.requireRepo(repo);
    const stored = this.commits.get(sha);
    if (!stored) throw new GitHubError('not_found', `Commit ${sha} not found`);
    return {
      sha,
      treeSha: treeHash(stored.tree),
      parentShas: stored.parent ? [stored.parent] : [],
      message: stored.message,
    };
  }

  async createCommitFromFiles(repo: RepoRef, commit: NewCommit): Promise<Commit> {
    this.requireRepo(repo);
    const head = this.requireBranch(commit.branch);
    if (head !== commit.parentSha) {
      throw new GitHubError('branch_moved', `Branch '${commit.branch}' moved`, {
        branch: { name: commit.branch, expectedSha: commit.parentSha, actualSha: head },
      });
    }
    const tree = new Map(this.commits.get(head)!.tree);
    for (const change of commit.files) {
      if ('delete' in change) tree.delete(change.path);
      else tree.set(change.path, change.content);
    }
    const sha = this.store(tree, head, commit.message);
    this.branches.set(commit.branch, sha);
    return { sha, treeSha: treeHash(tree) };
  }

  async openPullRequest(repo: RepoRef, pr: NewPullRequest): Promise<PullRequest> {
    this.requireRepo(repo);
    const headSha = this.branches.get(pr.head);
    const baseSha = this.branches.get(pr.base);
    if (!headSha || !baseSha) throw new GitHubError('conflict', 'Head or base branch not found');
    if (headSha === baseSha)
      throw new GitHubError('conflict', `No commits between ${pr.base} and ${pr.head}`);
    if (this.pulls.some((p) => p.head === pr.head && p.base === pr.base && p.state === 'open'))
      throw new GitHubError(
        'conflict',
        `A pull request already exists for ${pr.head} into ${pr.base}`,
      );

    while (this.issues.has(this.nextNumber) || this.prNumbers.has(this.nextNumber))
      this.nextNumber++;
    const number = this.nextNumber++;
    this.prNumbers.add(number);
    const created: PullRequest = {
      number,
      url: `https://github.com/${this.repo.owner}/${this.repo.name}/pull/${number}`,
      head: pr.head,
      headSha,
      base: pr.base,
      state: 'open',
      draft: pr.draft,
    };
    this.pulls.push(created);
    return { ...created };
  }

  async findPullRequestByHead(repo: RepoRef, branch: string): Promise<PullRequest | null> {
    this.requireRepo(repo);
    const pr = this.pulls.find((p) => p.head === branch && p.state === 'open');
    return pr ? { ...pr, headSha: this.branches.get(branch) ?? pr.headSha } : null;
  }

  // ── Internals ──

  private requireRepo(repo: RepoRef) {
    if (repo.owner !== this.repo.owner || repo.name !== this.repo.name) {
      // Like GitHub with a token scoped to one repository: others look missing.
      throw new GitHubError('not_found', `Repository ${repo.owner}/${repo.name} not found`);
    }
  }

  private requireBranch(branch: string): string {
    const sha = this.branches.get(branch);
    if (!sha) throw new GitHubError('not_found', `Branch '${branch}' not found`);
    return sha;
  }

  private store(tree: Map<string, string>, parent: string | null, message: string): string {
    const sha = hash(`${treeHash(tree)}\n${parent}\n${message}\n${this.counter++}`);
    this.commits.set(sha, { tree, parent, message });
    return sha;
  }
}

function treeHash(tree: Map<string, string>): string {
  const entries = [...tree].sort(([a], [b]) => a.localeCompare(b));
  return hash(entries.map(([path, content]) => `${path}\0${hash(content)}`).join('\n'));
}
