import { createLogger } from '@adp/core';
import { Octokit } from '@octokit/rest';
import { afterAll } from 'vitest';
import { describeGitHubClient } from './client.suite.ts';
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

// Leave the repository as we found it: close suite PRs, delete suite branches
// (including ones left behind by an earlier run that crashed).
afterAll(async () => {
  const octokit = new Octokit({ auth: token, userAgent: 'agent-dev-platform' });
  const params = { owner: repo.owner, repo: repo.name };
  const pulls = await octokit.paginate(octokit.rest.pulls.list, { ...params, state: 'open' });
  for (const pr of pulls.filter((p) => p.head.ref.startsWith('agent/suite-'))) {
    await octokit.rest.pulls.update({ ...params, pull_number: pr.number, state: 'closed' });
  }
  const refs = await octokit.paginate(octokit.rest.git.listMatchingRefs, {
    ...params,
    ref: 'heads/agent/suite-',
  });
  for (const ref of refs) {
    await octokit.rest.git.deleteRef({ ...params, ref: ref.ref.replace(/^refs\//, '') });
  }
}, 60_000);
