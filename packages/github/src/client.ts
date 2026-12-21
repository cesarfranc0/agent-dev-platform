// The one interface the platform uses to talk to GitHub (PLAN §B, ROADMAP F1.1).
//
// Implementations: an in-memory fake (fake.ts) for tests, and an Octokit client
// (F1.1b). Both must pass the shared behavior suite in testing.ts.
//
// The adapter reports *what happened* (GitHubError.kind), not agent-facing error
// codes. Tools map kinds to catalog codes, because the right code depends on
// context: a missing repository and a missing issue are both 'not_found' here.
// Policy (which branches an agent may touch, which paths it may commit) also
// lives in the tools, never here.

export type RepoRef = { owner: string; name: string };

export type Repository = {
  /** GitHub's numeric id; stable across renames. */
  id: number;
  owner: string;
  name: string;
  defaultBranch: string;
  private: boolean;
};

export type Issue = {
  number: number;
  /** GitHub's global id for the issue; stable across transfers between repositories. */
  nodeId: string;
  title: string;
  /** GitHub returns null for an empty body; normalized to ''. Untrusted text. */
  body: string;
  state: 'open' | 'closed';
  labels: string[];
  author: string;
  /**
   * The author's relationship to the repository: OWNER, MEMBER, COLLABORATOR,
   * CONTRIBUTOR, FIRST_TIME_CONTRIBUTOR, FIRST_TIMER or NONE. A trust signal
   * for later prompt-injection defenses (Phase 11), not a permission.
   */
  authorAssociation: string;
  url: string;
};

export type FileChange =
  | { path: string; content: string } // create or overwrite (UTF-8 text)
  | { path: string; delete: true };

export type NewCommit = {
  branch: string;
  /** The commit the change is based on. If the branch has moved since, nothing is written. */
  parentSha: string;
  files: FileChange[];
  message: string;
};

export type Commit = { sha: string; treeSha: string };

/** A commit as stored on GitHub. Used to recognize a commit an earlier attempt made. */
export type CommitInfo = { sha: string; treeSha: string; parentShas: string[]; message: string };

export type NewPullRequest = {
  head: string;
  base: string;
  title: string;
  body: string;
  draft: boolean;
};

export type PullRequest = {
  number: number;
  url: string;
  head: string;
  headSha: string;
  base: string;
  state: 'open' | 'closed';
  draft: boolean;
};

export interface GitHubClient {
  getRepository(repo: RepoRef): Promise<Repository>;
  /** Pull requests are not issues: asking for a PR's number throws 'not_found'. */
  getIssue(repo: RepoRef, number: number): Promise<Issue>;
  /** Every open issue (all pages), oldest first, without pull requests. */
  listOpenIssues(repo: RepoRef): Promise<Issue[]>;
  /** The commit sha a branch points at. */
  getBranchSha(repo: RepoRef, branch: string): Promise<string>;
  /** Throws 'conflict' if the branch already exists. */
  createBranch(repo: RepoRef, branch: string, sha: string): Promise<void>;
  /** A commit by sha; 'not_found' if it doesn't exist. */
  getCommit(repo: RepoRef, sha: string): Promise<CommitInfo>;
  /**
   * Creates one commit on `branch` and moves the branch to it, only if the
   * branch still points at `parentSha` (otherwise 'branch_moved'). Never forces.
   *
   * Known gap (Octokit client): if someone force-rewinds the branch to an
   * ancestor of `parentSha` during the call, the final update is still a
   * fast-forward and succeeds. Closing it needs an atomic expected-head update
   * (GraphQL createCommitOnBranch); revisited in F3.6.
   */
  createCommitFromFiles(repo: RepoRef, commit: NewCommit): Promise<Commit>;
  /**
   * Throws 'conflict' if an open PR from `head` into the same `base` exists, or
   * head has no new commits. (GitHub enforces this atomically; a second PR from
   * the same head into a *different* base is allowed. The platform only ever
   * targets the default branch.)
   */
  openPullRequest(repo: RepoRef, pr: NewPullRequest): Promise<PullRequest>;
  /** An open PR whose head is `branch` (the oldest, if several), or null. Used to make PR creation idempotent. */
  findPullRequestByHead(repo: RepoRef, branch: string): Promise<PullRequest | null>;
}

/**
 * - not_found:    the repository, issue, branch or commit doesn't exist, or the
 *                 token can't see it (GitHub answers 404 for both)
 * - conflict:     GitHub refused because of current state (409/422): the branch
 *                 exists, a PR exists, there are no commits to propose
 * - branch_moved: the branch no longer points at the expected parent commit
 * - unauthorized: the token is missing, invalid, expired or lacks a permission
 * - rate_limited: wait retryAfterMs, then retry
 * - unavailable:  GitHub or the network failed; safe to retry with backoff
 */
export const GITHUB_ERROR_KINDS = [
  'not_found',
  'conflict',
  'branch_moved',
  'unauthorized',
  'rate_limited',
  'unavailable',
] as const;
export type GitHubErrorKind = (typeof GITHUB_ERROR_KINDS)[number];

export class GitHubError extends Error {
  readonly kind: GitHubErrorKind;
  /** Set for 'rate_limited': how long to wait before retrying. */
  readonly retryAfterMs: number | undefined;
  /** Set for 'branch_moved'. */
  readonly branch: { name: string; expectedSha: string; actualSha: string } | undefined;

  constructor(
    kind: GitHubErrorKind,
    message: string,
    extra: { retryAfterMs?: number; branch?: GitHubError['branch']; cause?: unknown } = {},
  ) {
    super(message, { cause: extra.cause });
    this.name = 'GitHubError';
    this.kind = kind;
    this.retryAfterMs = extra.retryAfterMs;
    this.branch = extra.branch;
  }
}

export function isGitHubError(error: unknown, kind?: GitHubErrorKind): error is GitHubError {
  return error instanceof GitHubError && (kind === undefined || error.kind === kind);
}
