import { describeGitHubClient } from './client.suite.ts';
import { FakeGitHub } from './fake.ts';

const repo = { owner: 'demo', name: 'service' };

describeGitHubClient('FakeGitHub', () => {
  const client = new FakeGitHub({
    repo,
    files: { 'README.md': '# demo\n' },
    issues: [{ title: 'Login fails for uppercase emails' }],
    pullRequestNumbers: [2],
  });
  return {
    client,
    repo,
    defaultBranch: 'main',
    knownIssue: { number: 1, title: 'Login fails for uppercase emails' },
    knownPullRequest: 2,
  };
});
