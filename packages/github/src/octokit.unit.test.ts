import { createLogger } from '@adp/core';
import { describe, expect, it } from 'vitest';
import { isGitHubError, type GitHubErrorKind } from './client.ts';
import { createOctokitGitHub, loadGitHubToken, toGitHubError } from './octokit.ts';

// The Octokit client against a stub fetch: scripted HTTP responses, every
// request recorded. Checks what the live suite can't force GitHub to do:
// 5xx errors, rate limits, races, and what ends up in logs.

const TOKEN = 'github_pat_TEST_SECRET_value_123';
const repo = { owner: 'demo', name: 'service' };
const SHA = (c: string) => c.repeat(40);

type Reply = { status: number; body?: unknown; headers?: Record<string, string> } | 'network-error';

function stubGitHub(routes: Record<string, Reply[]>) {
  const calls: string[] = [];
  const fetch = (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(input instanceof Request ? input.url : input);
    const key = `${init?.method ?? 'GET'} ${decodeURIComponent(url.pathname)}`;
    calls.push(key);
    const queue = routes[key];
    if (!queue?.length) return Promise.reject(new Error(`unexpected request: ${key}`));
    const reply = queue.length > 1 ? queue.shift()! : queue[0]!;
    if (reply === 'network-error') return Promise.reject(new TypeError('fetch failed'));
    return Promise.resolve(
      new Response(reply.body === undefined ? null : JSON.stringify(reply.body), {
        status: reply.status,
        headers: { 'content-type': 'application/json', ...reply.headers },
      }),
    );
  };
  const lines: string[] = [];
  const logger = createLogger({ destination: { write: (line: string) => lines.push(line) } });
  const client = createOctokitGitHub({
    token: TOKEN,
    logger,
    fetch: fetch,
    sleep: async () => {},
  });
  return { client, calls, lines };
}

async function kindOf(promise: Promise<unknown>): Promise<GitHubErrorKind | 'resolved' | 'other'> {
  try {
    await promise;
    return 'resolved';
  } catch (error) {
    return isGitHubError(error) ? error.kind : 'other';
  }
}

const REPO = 'GET /repos/demo/service';
const repoBody = {
  id: 7,
  name: 'service',
  owner: { login: 'demo' },
  default_branch: 'main',
  private: false,
};

describe('error mapping', () => {
  it.each([
    [401, {}, 'unauthorized'],
    [403, {}, 'unauthorized'],
    [404, {}, 'not_found'],
    [409, {}, 'conflict'],
    [422, {}, 'conflict'],
    [500, {}, 'unavailable'],
    [503, {}, 'unavailable'],
    [403, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '9999999999' }, 'rate_limited'],
    [429, { 'retry-after': '30' }, 'rate_limited'],
  ] as const)('HTTP %i %o → %s', async (status, headers, kind) => {
    const { client } = stubGitHub({ [REPO]: [{ status, body: { message: 'x' }, headers }] });
    expect(await kindOf(client.getRepository(repo))).toBe(kind);
  });

  it('treats network failures as unavailable', async () => {
    const { client } = stubGitHub({ [REPO]: ['network-error'] });
    expect(await kindOf(client.getRepository(repo))).toBe('unavailable');
  });

  it('computes retryAfterMs from retry-after or the reset time', () => {
    const response = (headers: Record<string, string>) => ({
      status: 403,
      message: 'API rate limit exceeded',
      response: { headers },
    });
    const now = 1_000_000_000_000;
    const a = toGitHubError(response({ 'retry-after': '30' }), now);
    const b = toGitHubError(
      response({ 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(now / 1000 + 90) }),
      now,
    );
    const c = toGitHubError(response({}), now); // secondary limit without headers
    expect([a, b, c].map((e) => isGitHubError(e) && e.retryAfterMs)).toEqual([
      30_000, 90_000, 60_000,
    ]);
  });

  it('leaves bugs alone: a 400 or a thrown Error is not a GitHub condition', () => {
    const bad = { status: 400, message: 'Bad Request', response: { headers: {} } };
    expect(toGitHubError(bad)).toBe(bad);
    const bug = new Error('undefined is not a function');
    expect(toGitHubError(bug)).toBe(bug);
  });
});

describe('retries', () => {
  it('retries a failing GET and succeeds', async () => {
    const { client, calls } = stubGitHub({
      [REPO]: [{ status: 502 }, 'network-error', { status: 200, body: repoBody }],
    });
    expect((await client.getRepository(repo)).id).toBe(7);
    expect(calls).toHaveLength(3);
  });

  it('gives up on a GET after 3 attempts', async () => {
    const { client, calls } = stubGitHub({ [REPO]: [{ status: 502 }] });
    expect(await kindOf(client.getRepository(repo))).toBe('unavailable');
    expect(calls).toHaveLength(3);
  });

  it('does not retry what retrying cannot fix', async () => {
    const { client, calls } = stubGitHub({ [REPO]: [{ status: 404 }] });
    expect(await kindOf(client.getRepository(repo))).toBe('not_found');
    expect(calls).toHaveLength(1);
  });

  it('never retries a POST, even on a 502 (it may have succeeded)', async () => {
    const { client, calls } = stubGitHub({
      'POST /repos/demo/service/git/refs': [{ status: 502 }],
    });
    expect(await kindOf(client.createBranch(repo, 'agent/x', SHA('a')))).toBe('unavailable');
    expect(calls).toEqual(['POST /repos/demo/service/git/refs']);
  });
});

describe('createCommitFromFiles', () => {
  const REF = 'GET /repos/demo/service/git/ref/heads/agent/x';
  const flow = (refReplies: Reply[], update: Reply) =>
    stubGitHub({
      [REF]: refReplies,
      [`GET /repos/demo/service/git/commits/${SHA('a')}`]: [
        { status: 200, body: { sha: SHA('a'), tree: { sha: SHA('t') } } },
      ],
      'POST /repos/demo/service/git/trees': [{ status: 201, body: { sha: SHA('n') } }],
      'POST /repos/demo/service/git/commits': [{ status: 201, body: { sha: SHA('c') } }],
      'PATCH /repos/demo/service/git/refs/heads/agent/x': [update],
    });
  const commit = {
    branch: 'agent/x',
    parentSha: SHA('a'),
    message: 'fix',
    files: [{ path: 'a.ts', content: 'x' }],
  };
  const ref = (sha: string): Reply => ({ status: 200, body: { object: { sha } } });

  it('builds a tree on the parent, commits, then fast-forwards the branch', async () => {
    const { client, calls } = flow([ref(SHA('a'))], { status: 200, body: {} });
    expect(await client.createCommitFromFiles(repo, commit)).toEqual({
      sha: SHA('c'),
      treeSha: SHA('n'),
    });
    expect(calls.map((c) => c.split(' ')[0])).toEqual(['GET', 'GET', 'POST', 'POST', 'PATCH']);
  });

  it('writes nothing when the branch already moved', async () => {
    const { client, calls } = flow([ref(SHA('b'))], { status: 200, body: {} });
    expect(await kindOf(client.createCommitFromFiles(repo, commit))).toBe('branch_moved');
    expect(calls).toEqual([REF]);
  });

  it('reports branch_moved when someone pushes between the check and the update', async () => {
    const { client } = flow([ref(SHA('a')), ref(SHA('z'))], {
      status: 422,
      body: { message: 'Update is not a fast forward' },
    });
    const error = await client.createCommitFromFiles(repo, commit).catch((e: unknown) => e);
    expect(isGitHubError(error, 'branch_moved') && error.branch?.actualSha).toBe(SHA('z'));
  });
});

describe('createCommitFromFiles, a 422 that is not a race', () => {
  it('rethrows the conflict when the branch did not move', async () => {
    const REF = 'GET /repos/demo/service/git/ref/heads/agent/x';
    const ref: Reply = { status: 200, body: { object: { sha: SHA('a') } } };
    const { client } = stubGitHub({
      [REF]: [ref],
      [`GET /repos/demo/service/git/commits/${SHA('a')}`]: [
        { status: 200, body: { sha: SHA('a'), tree: { sha: SHA('t') } } },
      ],
      'POST /repos/demo/service/git/trees': [{ status: 201, body: { sha: SHA('n') } }],
      'POST /repos/demo/service/git/commits': [{ status: 201, body: { sha: SHA('c') } }],
      'PATCH /repos/demo/service/git/refs/heads/agent/x': [
        { status: 422, body: { message: 'Validation Failed' } },
      ],
    });
    const commit = { branch: 'agent/x', parentSha: SHA('a'), message: 'm', files: [] };
    expect(await kindOf(client.createCommitFromFiles(repo, commit))).toBe('conflict');
  });
});

describe('issues', () => {
  const issue = (extra: object) => ({
    number: 1,
    node_id: 'I_kwDOabc',
    author_association: 'OWNER',
    title: 'Bug',
    body: null,
    state: 'open',
    labels: [{ name: 'bug' }, 'p1'],
    user: { login: 'octocat' },
    html_url: 'https://github.com/demo/service/issues/1',
    ...extra,
  });

  it('normalizes a null body and both label shapes', async () => {
    const { client } = stubGitHub({
      'GET /repos/demo/service/issues/1': [{ status: 200, body: issue({}) }],
    });
    expect(await client.getIssue(repo, 1)).toMatchObject({ body: '', labels: ['bug', 'p1'] });
  });

  it('reports a pull request number as not_found', async () => {
    const { client } = stubGitHub({
      'GET /repos/demo/service/issues/1': [{ status: 200, body: issue({ pull_request: {} }) }],
    });
    expect(await kindOf(client.getIssue(repo, 1))).toBe('not_found');
  });
});

describe('token handling', () => {
  it('logs each call without headers or the token', async () => {
    const { client, lines } = stubGitHub({
      [REPO]: [
        { status: 502 },
        { status: 200, body: repoBody, headers: { 'x-ratelimit-remaining': '4999' } },
      ],
    });
    await client.getRepository(repo);
    const logged = lines.map((l) => JSON.parse(l) as Record<string, unknown>);
    expect(logged).toMatchObject([
      { msg: 'github call failed', route: '/repos/{owner}/{repo}', status: 502, attempt: 1 },
      {
        msg: 'github call',
        route: '/repos/{owner}/{repo}',
        status: 200,
        rate_limit_remaining: 4999,
      },
    ]);
    expect(lines.join('\n')).not.toContain(TOKEN);
  });

  it('logs paginated requests without the host or query string', async () => {
    const { client, lines } = stubGitHub({
      'GET /repos/demo/service/issues': [{ status: 200, body: [] }],
    });
    await client.listOpenIssues(repo);
    const route = (JSON.parse(lines[0]!) as { route: string }).route;
    expect(route).toBe('/repos/demo/service/issues');
  });

  it('keeps the token out of errors, even when the error is logged in full', async () => {
    const { client } = stubGitHub({
      [REPO]: [{ status: 401, body: { message: 'Bad credentials' } }],
    });
    const error = await client.getRepository(repo).catch((e: unknown) => e);
    const lines: string[] = [];
    createLogger({ destination: { write: (l: string) => lines.push(l) } }).error({ err: error });
    expect(lines.join('')).toContain('Bad credentials');
    expect(lines.join('')).not.toContain(TOKEN);
    expect(JSON.stringify(error, Object.getOwnPropertyNames(error))).not.toContain(TOKEN);
  });

  it('fails fast when GITHUB_TOKEN is missing or blank', () => {
    expect(() => loadGitHubToken({})).toThrow(/GITHUB_TOKEN is not set/);
    expect(() => loadGitHubToken({ GITHUB_TOKEN: '  ' })).toThrow(/GITHUB_TOKEN is not set/);
    expect(loadGitHubToken({ GITHUB_TOKEN: ' abc ' })).toBe('abc');
  });
});
