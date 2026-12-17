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

### 2026-12-17 — F1.1b Octokit client, error mapping, retries, live suite (PR #10)

- **Implemented:**
  - `createOctokitGitHub` on `@octokit/rest` 22.0.1. I chose the plain REST client because the bigger `octokit` package's retry plugin also retries POSTs.
  - One Octokit `hook` wraps every request. It logs method, route template, status, duration and remaining rate limit. It retries GETs that fail with `unavailable`, at most 3 attempts with exponential backoff and jitter. It converts failures into `GitHubError`: 401/403 → `unauthorized`, 404 → `not_found`, 409/422 → `conflict`, 5xx and network errors → `unavailable`, 403/429 with rate-limit signs → `rate_limited` with `retryAfterMs`. Anything else, like a 400, is passed through unchanged as a bug.
  - `createCommitFromFiles` uses the Git Data API: check the branch head, build a tree on the parent's tree, create the commit, then a fast-forward-only ref update. If someone pushes between the check and the update, the 422 becomes `branch_moved` with the new head.
  - `loadGitHubToken` fails fast when `GITHUB_TOKEN` is missing or blank.
  - A `live` Vitest project (`*.live.test.ts`, `npm run test:live`) runs the shared suite against `cesarfranc0/adp-github-suite` and cleans up its branches and PRs afterwards. It's not part of `verify`.
  - A nightly workflow runs it with the `ADP_SUITE_TOKEN` secret.
  - [ADR 0003](../adr/0003-pat-now-github-app-later.md): a fine-grained token now, a GitHub App before hosting.
- **Setup done outside the code:**
  - Created the public repo `adp-github-suite` with fixture issue #1, fixture PR #9 and a protected `main`.
  - Created a fine-grained token limited to the demo and suite repos. A request that couldn't succeed confirmed it can write to both, and gets "Resource not accessible by personal access token" on `agent-dev-platform`.
- **Deviations from the roadmap:**
  - Unit tests use a stub `fetch` (scripted responses, every request recorded) instead of recorded HTTP fixtures with msw or nock. That needs no extra dependency, and the live suite checks real GitHub responses anyway.
  - The ADR is 0003, not 0004 as the roadmap said: there was no 0003, and the docs test from F0.5 failed on the gap.
- **Tests added:**
  - 24 unit tests: the error-mapping table, retry rules, the commit steps including both race windows, issue normalization, and the token never appearing in logs or in a fully logged error.
  - 2 new suite tests with a fixture pull request.
  - The live suite passes 15/15 against github.com.
- **Verified:** each break failed the right test.
  - Retrying POSTs failed the unit test.
  - A missing token failed the live run instead of skipping it.
  - Leaking PRs into the issue list failed the live suite, after the fix below.
  - Returning PRs from `getIssue` failed two live tests.
- **Problems encountered:** the first "leak PRs into the issue list" break **passed** the live suite. The suite opened a PR and listed issues immediately. A probe showed GitHub's issue list includes a new PR only 2–5 seconds later, so the check could never fail on real GitHub. Fix: a permanent fixture PR (#9) that exists before the suite runs, the same idea as fixture issue #1.
- **Decisions:**
  - `unauthorized` covers both 401 (bad token) and a plain 403 (missing permission). Both need a human to fix the token, and retrying never helps.
  - Network failures and 5xx errors are not retried for POSTs. The request may have succeeded, and repeating it could create a second commit or PR. The tool layer will make those calls idempotent instead (F3.6).
- **Not yet done:** the `ADP_SUITE_TOKEN` secret, which is needed before the nightly run can pass.
- **Learned:** a check that passes when the code is broken is worse than no check. Breaking things on purpose found a check that real GitHub's timing made meaningless, and only the real service could show it.

## Feature summary (F1.1)

- `@adp/github` gives one `GitHubClient` with a fake and an Octokit implementation, and both pass the same 15-test behavior suite.
- Every GitHub call is logged without secrets. Only GETs are retried, and failures arrive as a small set of kinds the tools can act on.
- Remaining limitations: no tarball download yet (F2.3), no GitHub App (F5.3), and the token is renewed by hand every 90 days.

## Next step

F1.2: repository registration, a CLI script that records a GitHub repository and its approved commands in the `repositories` table.
