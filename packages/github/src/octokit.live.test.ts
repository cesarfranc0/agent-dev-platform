import { createLogger } from '@adp/core';
import { Octokit } from '@octokit/rest';
import { afterAll } from 'vitest';
import { describeGitHubClient, SUITE_RUN_PREFIX } from './client.suite.ts';
import { createOctokitGitHub, loadGitHubToken } from './octokit.ts';

// The shared behavior suite against real GitHub, on a throwaway repository.
// Run with `npm run test:live` (locally from .env, nightly in CI from a secret).
// It is not part of `npm run verify`: it needs a token and the network.
//
// The fake passes the same suite on every push. If this run fails while the
// fake passes, the fake doesn't match GitHub and must be fixed.

const repo = { owner: 'cesarfranc0', name: 'adp-github-suite' };

try {
  process.loadEnvFile(); // local runs read GITHUB_TOKEN from .env; CI sets it directly
} catch {
  // no .env file
}
const token = loadGitHubToken(); // fails the run loudly instead of skipping

describeGitHubClient('Octokit against github.com', () => ({
  client: createOctokitGitHub({ token, logger: createLogger({ level: 'warn' }) }),
  repo,
  defaultBranch: 'main',
  knownIssue: { number: 1, title: 'Known issue for the behavior suite' },
  knownPullRequest: 9, // fixture/open-pull-request, kept open on purpose
}));

// Leave the repository as we found it. Remove what this run created, plus
// leftovers from runs that started over an hour ago (a crashed run never cleans
// up). Never touch another live run's branches, or pull requests from forks.
afterAll(async () => {
  const octokit = new Octokit({ auth: token, userAgent: 'agent-dev-platform' });
  const params = { owner: repo.owner, repo: repo.name };
  const hourAgo = Date.now() - 60 * 60 * 1000;
  const ours = (branch: string) => {
    if (branch.startsWith(`${SUITE_RUN_PREFIX}-`)) return true;
    const started = /^agent\/suite-([0-9a-z]+)-/.exec(branch)?.[1];
    return started !== undefined && parseInt(started, 36) < hourAgo;
  };

  const pulls = await octokit.paginate(octokit.rest.pulls.list, { ...params, state: 'open' });
  for (const pr of pulls) {
    const fromThisRepo = pr.head.repo?.full_name === `${repo.owner}/${repo.name}`;
    if (fromThisRepo && ours(pr.head.ref)) {
      await octokit.rest.pulls.update({ ...params, pull_number: pr.number, state: 'closed' });
    }
  }
  const refs = await octokit.paginate(octokit.rest.git.listMatchingRefs, {
    ...params,
    ref: 'heads/agent/suite-',
  });
  for (const ref of refs.filter((r) => ours(r.ref.replace(/^refs\/heads\//, '')))) {
    await octokit.rest.git.deleteRef({ ...params, ref: ref.ref.replace(/^refs\//, '') });
  }
}, 60_000);
