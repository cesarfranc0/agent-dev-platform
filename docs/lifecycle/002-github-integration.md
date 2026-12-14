# 002 — GitHub Integration

Status: in progress · Roadmap: F1.1–F1.5 · Started: 2026-12-13 · Finished: —

## Why this feature exists

GitHub is the source of truth for code, issues, branches and pull requests. Phase 1 lets the platform read issues from a registered repository and turn them into tasks, then create branches, commits and pull requests, all through one interface so that tests can use a fake and policy can't be bypassed.

## Subtask log

### 2026-12-13 — F1.1a GitHubClient interface, in-memory fake and shared behavior suite (PR #9)

- **Why split F1.1:** at 1–2 hours a week, F1.1 is two sessions. F1.1a is the interface, the fake and the suite. F1.1b is the Octokit implementation, error mapping, retries, recorded HTTP fixtures, token handling and ADR 0004.
- **Implemented:**
  - New package `@adp/github` with no dependencies.
  - The `GitHubClient` interface: `getRepository`, `getIssue`, `listOpenIssues`, `getBranchSha`, `createBranch`, `createCommitFromFiles`, `openPullRequest` and `findPullRequestByHead`.
  - `GitHubError` with a `kind` (`not_found`, `conflict`, `branch_moved`, `unauthorized`, `rate_limited`, `unavailable`) instead of tool error codes. Tools map kinds to catalog codes, because the right code depends on context.
  - `FakeGitHub` (exported from `@adp/github/testing`): one repository, issues, a commit graph of file snapshots, branches and pull requests. It refuses what GitHub refuses, and has helpers for tests (`pushExternally`, `filesAt`).
  - `client.suite.ts`: one behavior suite that any implementation must pass. It only uses the interface and creates uniquely named branches, so it can run repeatedly against a real repository.
- **Deviations from the roadmap:**
  - `downloadTarball` moves to F2.3, its first user. The fake would need to write real tar archives, and nothing needs that until Phase 2.
  - `getRef` is named `getBranchSha`, which says what it returns.
- **Tests added:** 14 contract tests (the shared suite against the fake) and 6 unit tests for what the interface can't show (file contents, deletes, external pushes, seeding, copies).
- **Verified:** I broke the fake three ways: no stale-parent check, a second PR for the same branch, and PR numbers listed as issues. Each failed exactly one suite test. Adding `import 'vitest'` to a runtime file still failed the boundary test.
- **Decisions:**
  - The boundary test now lets `*.suite.ts` files use root dev dependencies such as vitest, like test files. They're shared test code, not runtime code, and they aren't exported from the package.
  - The fake's methods are `async` on purpose, so errors arrive as rejected promises as they will from the real client. The lint rule against that is disabled for that one file, with the reason.
- **Not yet done:** the real Octokit client and its nightly run against a throwaway repository (F1.1b).
- **Learned:** a fake is only as good as the evidence that it matches the real thing. The shared suite is that evidence, once the real client runs it too.

## Next step

F1.1b: the Octokit implementation of `GitHubClient`, with error mapping, retries for GET requests only, recorded HTTP fixtures, token redaction and ADR 0004 (fine-grained PAT now, GitHub App later).
