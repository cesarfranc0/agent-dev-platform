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
  - The live suite passes 16/16 against github.com (15, plus one added after review).
- **Verified:** each break failed the right test.
  - Retrying POSTs failed the unit test.
  - A missing token failed the live run instead of skipping it.
  - Leaking PRs into the issue list failed the live suite, after the fix below.
  - Returning PRs from `getIssue` failed two live tests.
- **Problems encountered:** the first "leak PRs into the issue list" break **passed** the live suite. The suite opened a PR and listed issues immediately. A probe showed GitHub's issue list includes a new PR only 2–5 seconds later, so the check could never fail on real GitHub. Fix: a permanent fixture PR (#9) that exists before the suite runs, the same idea as fixture issue #1.
- **Decisions:**
  - `unauthorized` covers both 401 (bad token) and a plain 403 (missing permission). Both need a human to fix the token, and retrying never helps.
  - Network failures and 5xx errors are not retried for POSTs. The request may have succeeded, and repeating it could create a second commit or PR. The tool layer will make those calls idempotent instead (F3.6).
- **CodeRabbit review** (the first one on this repo; it skips automatic reviews on open-source repos with under 10 stars, so it was triggered with `@coderabbitai review`). 5 findings, 4 fixed, each proven by reverting the fix:
  - The live cleanup removed every `agent/suite-*` branch and PR, so an overlapping local and nightly run could delete each other's work. Now each run has a unique prefix and only removes its own resources, plus leftovers from runs started over an hour ago. PRs from forks are never touched. Checked live with a planted "other run" branch, which survived, and a two-hour-old leftover, which was removed.
  - Paginated requests logged the full URL with its query string, not a route. Now the bare path is logged. I confirmed the old behavior with a failing test first.
  - Every 422 on the final ref update became `branch_moved`. Now it does so only if the branch really moved; otherwise the original conflict is rethrown.
  - GitHub allows a second open PR from the same head into a _different_ base, which the contract said was a conflict. The contract now matches GitHub (one open PR per head and base, enforced atomically by GitHub), and a new suite test proves the fake and GitHub agree.
  - **Deferred:** if someone force-rewinds the branch to an ancestor of the parent during the ~1 s commit, the final fast-forward still succeeds. Closing that needs an atomic expected-head update (GraphQL `createCommitOnBranch`), a different API for the whole commit flow. That's recorded on the interface and revisited in F3.6, where commits become a tool. Agents can't force-push, so a human would have to do it mid-commit.
- **Not yet done:** the `ADP_SUITE_TOKEN` secret, which is needed before the nightly run can pass.
- **Learned:** a check that passes when the code is broken is worse than no check. Breaking things on purpose found a check that real GitHub's timing made meaningless, and only the real service could show it.

## Feature summary (F1.1)

- `@adp/github` gives one `GitHubClient` with a fake and an Octokit implementation, and both pass the same 16-test behavior suite.
- Every GitHub call is logged without secrets. Only GETs are retried, and failures arrive as a small set of kinds the tools can act on.
- Remaining limitations: no tarball download yet (F2.3), no GitHub App (F5.3), the token is renewed by hand every 90 days, and the force-rewind race in `createCommitFromFiles` (F3.6).

### 2026-12-18 — F1.2 Repository registration (PR #11)

- **Implemented:**
  - `RepositoryCommandsSchema` in `@adp/contracts`: commands are argv arrays only, the executable must be `npm`, `npx` or `node`, the names are `test`, `lint` and `typecheck`, and `test` is required. Arguments are non-empty with no control characters, and there are at most 20. The `get_repository` contract, the `COMMAND_NOT_CONFIGURED` error and the database column type now share this definition. The generated agent docs didn't change, and no migration was needed.
  - `apps/server`, the composition root from PLAN §D, with `registerRepository`. It validates the commands, then reads the repository from GitHub, then inserts with `ON CONFLICT DO NOTHING` on GitHub's id and writes the `repository.registered` audit event in the same transaction. Registering again returns the existing record. If the name was taken by a different GitHub repository, the error is `name_taken`.
  - `npm run adp -- repo add owner/name [--commands '<json>']`, the operator command line.
  - `pgErrorCode` and `PG` moved from the test helpers into `@adp/db`, because runtime code needs them now.
- **Verified with the real command** against the local database and github.com:
  - `cesarfranc0/adp-demo-repo` is registered (GitHub id 1487887597) with one audit event.
  - Registering again prints "Already registered".
  - `{"test": "npm test; curl evil"}` is rejected as not an array, and `["npm test; curl evil"]` is rejected with "argv arrays only, never a shell string".
  - A repository the token can't see is reported clearly.
- **Tests added:**
  - 16 unit tests for the commands schema, covering a shell string, `sh -c`, `bash`, `curl`, an absolute path, an empty argv, a newline, an unknown name and a missing `test`.
  - 10 unit tests for owner/name parsing.
  - 6 integration tests: registration with its audit event, the second-time no-op, three registrations at once, a shell string rejected before GitHub is called, an unknown repository, and a taken name.
  - 1 unit test for fake repository ids.
- **Proven by breaking:** removing `ON CONFLICT DO NOTHING` failed the no-op and concurrency tests. Removing the executable allowlist failed 6 schema tests. Skipping the audit insert failed 3 integration tests.
- **Problems encountered:**
  - `FakeGitHub` (F1.1a) gave every repository the id `1000 + name length`, so `service-0` through `service-9` all collided, and the concurrency test saw "already registered". Ids are now a stable hash of `owner/name`, and seeds can set one explicitly.
  - The local `.env` had only `GITHUB_TOKEN`; the database URLs from `.env.example` were added.
- **Decisions:**
  - The command line only shows errors by default. A GitHub 404 used to print a raw JSON log line above the readable message. `LOG_LEVEL=info` still shows every call.
  - Registering again with _different_ commands is still a no-op. Changing commands should be its own explicit operator action, added when needed.
  - The actor id is `operator`, since v1 has a single operator.
- **CodeRabbit review:** 4 findings, all fixed, each proven by reverting the fix.
  - A stray extra argument (JSON without `--commands`) was silently dropped, so the repo was registered with default commands, and registering again wouldn't correct it. Now exactly three positional arguments are required.
  - `--commands 'null'` fell back to the defaults (`??` treats null as missing). Now defaults apply only when commands are omitted.
  - `--commands` without a value, or an unknown option, crashed the argument parser instead of printing usage. Now that's a usage error with exit code 2.
  - GitHub names are case-insensitive, but the uniqueness constraint wasn't. Migration 0003 replaces it with a unique index on `lower(owner), lower(name)`. I proved it by making the migration case-sensitive, which failed the new test.
  - New tests: 7 unit tests for command-line usage errors and 2 integration tests (case-insensitive names, explicit null).
- **Learned:** a fake can be wrong in ways the behavior suite never looks at. The id rule never mattered until a caller stored ids.

### 2026-12-21 — F1.4 Branch creation as an internal operation

- **Implemented:**
  - `core`: `agentBranchCandidates(issue, runId)` gives `agent/task-<issue>-<suffix>` names, and `agentBranchViolation` / `isAgentWritableBranch(branch, defaultBranch)` is the policy. Only that exact, anchored shape passes, and never the default branch.
  - `@adp/tools`: `createRunBranch({db, github, logger}, {runId})`, the operation `start_run` will call in F3.3. It's not an agent tool, so an agent never names a branch. Three retryable steps: reserve the name and base commit on the run, create the branch on GitHub, then write `branch.created` once.
  - Migration 0005: a unique index on `agent_runs.branch_name`.
  - The `start_run` contract now says what `branch_name` looks like (`agent/task-<issue>-<suffix>`), and the generated agent docs show it.
- **Deviation from the roadmap:** the roadmap says `<run-short-id>`. Run ids are UUIDv7, and their first 12 hex digits are a millisecond timestamp, so a prefix would be shared by every run started within a few hours. The suffix is taken from the random end of the id instead. It's 6 hex digits, then 10, 15, and finally the whole id, which can't collide.
- **Retries and collisions:**
  - A name held by another run fails the unique index, so the next, longer name is tried.
  - A branch already on GitHub at the run's base commit is adopted: normally an earlier attempt of this run made it. At any other commit, it belongs to someone else, so the run moves to the next name.
  - A retry keeps the base commit chosen the first time, even if the default branch moved since.
  - The audit check and insert run in one transaction that locks the run row, so three attempts at once write one event.
- **Verified live:** a test run for demo issue #1 created [`agent/task-1-2e212f`](https://github.com/cesarfranc0/adp-demo-repo/tree/agent/task-1-2e212f) at `main`'s head, with one audit event. Calling again got GitHub's 422 "already exists", recognized the branch as its own and returned `created: false`. The test run was then marked abandoned. The branch stays as evidence.
- **Tests added:** 41 unit tests for the names and the policy (`main`, `master`, the default branch, no `agent/` prefix, `agent/../main`, `refs/heads/…`, `.lock`, newline, NUL, uppercase, leading zero, wrong suffix lengths) and 10 integration tests (creation and audit, a second call, a second call after commits moved the branch, a retry after the default branch moved, a lost GitHub response, a name held by another run, a stranger's branch on GitHub, three calls at once, a policy refusal before any GitHub call, unknown and finished runs). The policy has 100% branch coverage (measured once with `@vitest/coverage-v8`, not added to the project).
- **Proven by breaking:**
  - Treating every existing branch as a stranger's failed 3 tests. Skipping the policy check, not retrying a unique violation, and removing migration 0005 each failed 1.
  - Removing the `$` anchor failed 4 policy tests. Taking the suffix from the start of the id failed 2. Removing the default-branch check failed 3.
  - Removing the row lock was **not** caught at first: the three "simultaneous" calls never reached the audit step together. As in F1.3, the test now opens every connection first and holds each attempt's last GitHub call until all three have made theirs. Without the lock it now fails 5 out of 5 runs.
- **Decisions:**
  - The policy lives in `core` and is checked before any GitHub call. GitHub branch protection on the demo repo's `main` stays the second layer.
  - The audit actor is the run's agent, and the target is the repository.
  - Once `branch.created` exists, the branch is settled, and a later call returns it without calling GitHub (see the CodeRabbit review).
- **CodeRabbit review:** 2 findings.
  - **Fixed (major):** after the branch was created and the agent committed, a retry saw the branch at a different commit, took it for a stranger's, and moved the run to a new branch. The audit event still named the old one. Now a recorded `branch.created` means the branch is settled, and the call returns it without touching GitHub. New integration test; removing the check makes it fail.
  - **Wording fixed, behavior kept (minor):** a branch at our base commit doesn't _prove_ an earlier attempt made it; someone with write access could create that exact name at that commit first. Telling them apart would need a lease or marker shared between attempts. That's not worth it here: the name holds random digits of a run id that existed only moments before, the content is exactly what we'd have created, and anyone with write access could push to the branch later anyway, which F1.5's parent check reports as `BRANCH_MOVED`. The code comment and approach notes now say "adopted", not "proves".
- **Learned:** a UUIDv7's beginning is a clock, not randomness. "Short id" has to mean the end. And an idempotent operation needs a durable "done" marker: re-deriving "done" from the outside world breaks once that world moves on.

### 2026-12-21 — F1.5a Commits through the GitHub API

- **Why split F1.5:** commits and pull requests are each a session's work. F1.5a is the commit policy, the commit operation and its retries. F1.5b is the PR body, PR creation and the live PR on the demo repo.
- **Implemented:**
  - `core` commit policy, `commitPolicyViolations(files)`, which lists every violation, not just the first:
    - Paths must be relative and normalized: no `..`, `.` or empty segments, no leading or trailing `/`, no backslashes or control characters, at most 1,024 characters.
    - Nothing in `.git/` or `.gitmodules` (case-insensitive).
    - Nothing in `.github/workflows/` or `.github/actions/` (case-insensitive). A pull request from a branch in the same repository runs that branch's workflows, with the repository's secrets.
    - At most 50 files, 1 MiB per file and 5 MiB in total. Deletions don't count toward size, but path rules apply to them too.
  - `createRunCommit({db, github, logger}, {runId, files, message, idempotencyKey})` in `@adp/tools`, the operation `create_commit` will call in F3.4. It only commits to the run's settled `agent/*` branch, always on top of the last commit the platform recorded for the run (or the base commit). If anyone else pushed, nothing is written and the problem is `branch_moved`.
  - `GitHubClient.getCommit` (fake and Octokit), with 2 new suite tests. The live suite passes 18/18 against github.com, and GitHub returns the message byte for byte.
  - Migration 0006: `commits.idempotency_key` with `UNIQUE (run_id, idempotency_key)`. It's `NOT NULL` without a default, which works because no database has commit rows yet.
  - `RunBranchError` became `RunOperationError`, shared by the run operations in `runs.ts`.
  - The idempotency key contract allows only letters, digits, `.`, `_`, `:` and `-`, because the key is written into commit trailers. Agent docs regenerated.
- **How retries avoid duplicate commits:**
  - A key with a recorded commit returns that commit without calling GitHub, even after the run ended.
  - Every commit message ends with `Platform-Run: <run id>` and `Platform-Idempotency-Key: <key>`. If GitHub made the commit but the response was lost, the retry gets `branch_moved`. It reads the branch head, finds the same parent and the exact same message, and records that commit instead of making a new one.
  - A failure before the branch moved (for example, the final ref update) leaves unreachable objects on GitHub and nothing else, so the retry simply commits.
  - Recording uses `ON CONFLICT DO NOTHING` and writes the `commit.created` audit event in the same transaction, so three identical calls at once make one commit and one event.
- **Deviation from the roadmap:** subtask 2 (comparing GitHub's tree hash with the sandbox's `git write-tree`) needs a sandbox. It moves to F3.4, where `create_commit` reads files from one. GitHub's tree hash is stored in `commits.tree_hash` now, so the comparison has a value to check.
- **Verified live** on [`agent/task-1-46f638`](https://github.com/cesarfranc0/adp-demo-repo/commits/agent/task-1-46f638):
  - A commit was sent straight to GitHub with the trailers, as if its response had been lost. `createRunCommit` with the same key recognized it (`created: false`, same sha) instead of committing again.
  - A replay returned the record.
  - A second key stacked a [second commit](https://github.com/cesarfranc0/adp-demo-repo/commit/64a534ab8b401712afbe40bfab82cc1df48db9b6) on the first.
  - The test run was then marked abandoned.
- **Tests added:**
  - 37 unit tests for the commit policy, including exact size limits and one byte over.
  - 2 contract tests: the new suite tests run against the fake.
  - 13 integration tests: commit and audit; same key; a second commit stacked on the first; failure before the branch moved; lost response; someone else pushed; another key's lost commit isn't adopted; three identical calls at once; policy refusal before GitHub; empty change, unsettled branch and ended run; replay after the run ended; a key that could forge a trailer; the database constraint.
  - 5 unit tests for the key format.
- **Proven by breaking:** each of the following made at least one test fail:
  - skipping the replay by key;
  - never recognizing our own commit, or adopting a commit without comparing the message;
  - removing `ON CONFLICT` (fails 5 out of 5 runs, thanks to the gated concurrency test written from the start);
  - skipping the policy check, or the settled-branch check;
  - always using the base commit as the parent;
  - removing the workflows rule, or making the rules case-sensitive;
  - removing the unique constraint from migration 0006.
- **Known limitation:** suppose a commit with key A was lost, and the agent then sends key B before retrying A. B gets `branch_moved`, because the head is A's commit, not B's expected parent. Retrying A records it, and B then works. Agents are told to retry a failed call with the same key, so this only costs a retry.
- **Decisions:**
  - The commit policy doesn't yet know about the plan. "Lockfiles only if the plan lists them" belongs to the write tools (F3.4), which see the plan.
  - Trailers make every platform commit traceable to its run on GitHub, which is useful beyond retries.

## Next step

F1.3 (issue ingestion) is recorded in its own file, [003-task-model.md](003-task-model.md), as the roadmap says. Next here: F1.5b, pull requests: the body composer (agent text plus platform sections), creation that is safe to retry through `findPullRequestByHead`, the `pull_requests` record, and a live PR on the demo repo.
