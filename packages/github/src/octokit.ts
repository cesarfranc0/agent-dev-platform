import type { Logger } from '@adp/core';
import { Octokit } from '@octokit/rest';
import {
  GitHubError,
  isGitHubError,
  type Commit,
  type GitHubClient,
  type Issue,
  type NewCommit,
  type PullRequest,
  type RepoRef,
} from './client.ts';

// The real GitHubClient (ROADMAP F1.1b), built on @octokit/rest.
//
// Every request passes through one hook that times it, logs it, retries it if
// it is a GET, and converts failures into GitHubError. Methods never see raw
// HTTP errors, and no method can skip the logging or the mapping.
//
// The token is only handed to Octokit. Log lines carry the route: the template
// ('/repos/{owner}/{repo}') for single requests, the bare path for paginated
// ones. Never the host, the query string or headers. Octokit redacts the
// authorization header in the request it attaches to errors.

export type OctokitGitHubOptions = {
  token: string;
  logger: Logger;
  /** Replaces global fetch; tests pass a stub. */
  fetch?: typeof fetch;
  /** Total attempts for GET requests (1 = no retry). POSTs are never retried. */
  getAttempts?: number;
  /** Waits between GET retries; tests pass an instant one. */
  sleep?: (ms: number) => Promise<void>;
  baseDelayMs?: number;
};

type HttpLikeError = {
  status: number;
  message: string;
  response?: { headers?: Record<string, string | number | undefined> };
};

function isHttpError(error: unknown): error is HttpLikeError {
  return (
    typeof error === 'object' &&
    error !== null &&
    typeof (error as { status?: unknown }).status === 'number'
  );
}

/**
 * Translates an HTTP or network failure into a GitHubError. Other errors
 * (bugs in our code, 400 Bad Request) are returned unchanged so they surface as
 * platform bugs instead of being retried or explained away.
 */
export function toGitHubError(error: unknown, now = Date.now()): unknown {
  if (isGitHubError(error)) return error;
  if (!isHttpError(error)) {
    // fetch rejects with a TypeError on DNS, TLS and connection failures.
    return error instanceof TypeError
      ? new GitHubError('unavailable', `Network error: ${error.message}`, { cause: error })
      : error;
  }
  const { status } = error;
  const headers = error.response?.headers ?? {};
  const header = (name: string) => {
    const value = headers[name];
    return value === undefined ? undefined : String(value);
  };

  const retryAfter = header('retry-after');
  const remaining = header('x-ratelimit-remaining');
  const isRateLimit =
    (status === 403 || status === 429) &&
    (remaining === '0' || retryAfter !== undefined || /rate limit/i.test(error.message));
  if (isRateLimit) {
    let retryAfterMs = 60_000; // GitHub's advice when it gives no header
    if (retryAfter !== undefined) retryAfterMs = Number(retryAfter) * 1000;
    else if (remaining === '0' && header('x-ratelimit-reset') !== undefined)
      retryAfterMs = Math.max(0, Number(header('x-ratelimit-reset')) * 1000 - now);
    return new GitHubError('rate_limited', `GitHub rate limit reached: ${error.message}`, {
      retryAfterMs,
      cause: error,
    });
  }

  const kind =
    status === 401 || status === 403
      ? 'unauthorized'
      : status === 404
        ? 'not_found'
        : status === 409 || status === 422
          ? 'conflict'
          : status >= 500 // Octokit also reports network failures as 500
            ? 'unavailable'
            : undefined;
  return kind
    ? new GitHubError(kind, `GitHub ${status}: ${error.message}`, { cause: error })
    : error;
}

export function createOctokitGitHub(options: OctokitGitHubOptions): GitHubClient {
  const attempts = options.getAttempts ?? 3;
  const baseDelayMs = options.baseDelayMs ?? 250;
  const sleep = options.sleep ?? ((ms) => new Promise<void>((r) => setTimeout(r, ms)));
  const log = options.logger.child({ component: 'github' });

  const octokit = new Octokit({
    auth: options.token,
    userAgent: 'agent-dev-platform',
    request: options.fetch ? { fetch: options.fetch } : {},
    log: { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} },
  });

  octokit.hook.wrap('request', async (request, endpoint) => {
    const method = endpoint.method;
    // octokit.paginate passes an absolute URL with a query string; keep the path.
    const route = endpoint.url.startsWith('http') ? new URL(endpoint.url).pathname : endpoint.url;
    const maxAttempts = method === 'GET' ? attempts : 1;
    for (let attempt = 1; ; attempt++) {
      const started = performance.now();
      try {
        const response = await request(endpoint);
        log.info(
          {
            method,
            route,
            status: response.status,
            duration_ms: Math.round(performance.now() - started),
            rate_limit_remaining: Number(response.headers['x-ratelimit-remaining'] ?? NaN),
            attempt,
          },
          'github call',
        );
        return response;
      } catch (raw) {
        const error = toGitHubError(raw);
        log.warn(
          {
            method,
            route,
            status: isHttpError(raw) ? raw.status : undefined,
            kind: isGitHubError(error) ? error.kind : 'unexpected',
            duration_ms: Math.round(performance.now() - started),
            attempt,
          },
          'github call failed',
        );
        if (attempt >= maxAttempts || !isGitHubError(error, 'unavailable')) throw error;
        // Exponential backoff with jitter, so retries from many runs don't line up.
        await sleep(baseDelayMs * 2 ** (attempt - 1) * (0.5 + Math.random() / 2));
      }
    }
  });

  const params = (repo: RepoRef) => ({ owner: repo.owner, repo: repo.name });

  type RawIssue = {
    number: number;
    node_id: string;
    author_association?: string;
    title: string;
    body?: string | null;
    state: string;
    labels: Array<string | { name?: string }>;
    user: { login: string } | null;
    html_url: string;
    pull_request?: unknown;
  };
  const toIssue = (raw: RawIssue): Issue => ({
    number: raw.number,
    nodeId: raw.node_id,
    authorAssociation: raw.author_association ?? 'NONE', // least trust when GitHub omits it
    title: raw.title,
    body: raw.body ?? '',
    state: raw.state === 'closed' ? 'closed' : 'open',
    labels: raw.labels.map((l) => (typeof l === 'string' ? l : (l.name ?? ''))).filter(Boolean),
    author: raw.user?.login ?? 'ghost',
    url: raw.html_url,
  });

  type RawPull = {
    number: number;
    html_url: string;
    head: { ref: string; sha: string };
    base: { ref: string };
    state: string;
    draft?: boolean;
  };
  const toPull = (raw: RawPull): PullRequest => ({
    number: raw.number,
    url: raw.html_url,
    head: raw.head.ref,
    headSha: raw.head.sha,
    base: raw.base.ref,
    state: raw.state === 'closed' ? 'closed' : 'open',
    draft: raw.draft ?? false,
  });

  async function getBranchSha(repo: RepoRef, branch: string): Promise<string> {
    const { data } = await octokit.rest.git.getRef({ ...params(repo), ref: `heads/${branch}` });
    return data.object.sha;
  }

  function branchMoved(commit: NewCommit, actualSha: string) {
    return new GitHubError('branch_moved', `Branch '${commit.branch}' moved`, {
      branch: { name: commit.branch, expectedSha: commit.parentSha, actualSha },
    });
  }

  return {
    async getRepository(repo) {
      const { data } = await octokit.rest.repos.get(params(repo));
      return {
        id: data.id,
        owner: data.owner.login,
        name: data.name,
        defaultBranch: data.default_branch,
        private: data.private,
      };
    },

    async getIssue(repo, number) {
      const { data } = await octokit.rest.issues.get({ ...params(repo), issue_number: number });
      // GitHub serves pull requests from the issues API too; they are not tasks.
      if (data.pull_request) throw new GitHubError('not_found', `#${number} is a pull request`);
      return toIssue(data);
    },

    async listOpenIssues(repo) {
      const all = await octokit.paginate(octokit.rest.issues.listForRepo, {
        ...params(repo),
        state: 'open',
        per_page: 100,
      });
      return all
        .filter((raw) => !raw.pull_request)
        .map(toIssue)
        .sort((a, b) => a.number - b.number);
    },

    getBranchSha,

    async createBranch(repo, branch, sha) {
      await octokit.rest.git.createRef({ ...params(repo), ref: `refs/heads/${branch}`, sha });
    },

    async getCommit(repo, sha) {
      const { data } = await octokit.rest.git.getCommit({ ...params(repo), commit_sha: sha });
      return {
        sha: data.sha,
        treeSha: data.tree.sha,
        parentShas: data.parents.map((p) => p.sha),
        message: data.message,
      };
    },

    // Git Data API: read the branch, build a tree on top of the parent's tree,
    // create the commit, then move the branch without force. Nothing becomes
    // visible on the branch unless the final, fast-forward-only update succeeds.
    async createCommitFromFiles(repo, commit): Promise<Commit> {
      const head = await getBranchSha(repo, commit.branch);
      if (head !== commit.parentSha) throw branchMoved(commit, head);

      const { data: parent } = await octokit.rest.git.getCommit({
        ...params(repo),
        commit_sha: commit.parentSha,
      });
      const { data: tree } = await octokit.rest.git.createTree({
        ...params(repo),
        base_tree: parent.tree.sha,
        tree: commit.files.map((f) =>
          'delete' in f
            ? { path: f.path, mode: '100644' as const, type: 'blob' as const, sha: null }
            : { path: f.path, mode: '100644' as const, type: 'blob' as const, content: f.content },
        ),
      });
      const { data: created } = await octokit.rest.git.createCommit({
        ...params(repo),
        message: commit.message,
        tree: tree.sha,
        parents: [commit.parentSha],
      });
      try {
        await octokit.rest.git.updateRef({
          ...params(repo),
          ref: `heads/${commit.branch}`,
          sha: created.sha,
          force: false,
        });
      } catch (error) {
        // A 422 here usually means "not a fast-forward": someone pushed between
        // our check and our update. GitHub also uses 422 for other validation
        // failures, so only report branch_moved if the branch really moved.
        if (isGitHubError(error, 'conflict')) {
          const actual = await getBranchSha(repo, commit.branch);
          if (actual !== commit.parentSha) throw branchMoved(commit, actual);
        }
        throw error;
      }
      return { sha: created.sha, treeSha: tree.sha };
    },

    async openPullRequest(repo, pr) {
      const { data } = await octokit.rest.pulls.create({ ...params(repo), ...pr });
      return toPull(data);
    },

    async findPullRequestByHead(repo, branch) {
      const { data } = await octokit.rest.pulls.list({
        ...params(repo),
        state: 'open',
        head: `${repo.owner}:${branch}`,
        per_page: 1,
      });
      return data[0] ? toPull(data[0]) : null;
    },
  };
}

/** Reads the platform's GitHub token from the environment. Fails fast at startup if it's missing. */
export function loadGitHubToken(env: NodeJS.ProcessEnv = process.env): string {
  const token = env['GITHUB_TOKEN']?.trim();
  if (!token) throw new Error('GITHUB_TOKEN is not set. See .env.example.');
  return token;
}
