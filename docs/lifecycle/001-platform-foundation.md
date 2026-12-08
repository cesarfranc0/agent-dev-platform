# 001 — Platform Foundation

Status: done · Roadmap: F0.1–F0.5 · Started: 2026-12-06 · Finished: 2026-12-07

## Why this feature exists

Every later feature needs strict typing, fast tests, linting, CI that blocks bad merges, and logs that can be traced back to a single request.

## Subtask log

### 2026-12-06 — F0.1 Repository scaffold, toolchain & CI (commit e7f005b)

- **Implemented:**
  - npm workspaces with a single strict root `tsconfig.json`. It only type-checks; Node 26 runs the `.ts` files directly by stripping the types, so there's no build step.
  - Vitest test categories (unit, contract, integration), picked by file name.
  - ESLint with typed linting, and Prettier.
  - `npm run verify` runs every check in order and stops at the first failure. CI runs the same command.
  - `@adp/core` with a pino logger that redacts secret-looking keys.
  - GitHub repo `agent-dev-platform` (created private, made public the same day) and a PR template.
- **Tests added:** 8 unit tests for the logger: JSON output, `request_id`/`run_id` carried by child loggers, redaction of 5 key names at two nesting levels, and log levels.
- **Verified:**
  - `verify` passes locally.
  - I added a deliberate type error, and `verify` stopped at typecheck without running lint or tests.
  - Node ran `@adp/core` directly from TypeScript and redacted a logged `token`.
  - First CI run passed in 14s.
- **Problems encountered:**
  - Local Node was 25, an odd-numbered release that Vitest 5 doesn't support. I installed Node 26 LTS and pinned it in `.nvmrc`.
  - TypeScript 7.0 is the latest, but typescript-eslint only supports TypeScript up to 6.0. I pinned TypeScript 6.0.3.
  - The first push was rejected because the GitHub CLI login lacked the `workflow` permission, which is needed to push CI files. Fixed with `gh auth refresh -s workflow`.
- **Decisions:**
  - Only `packages/core` was created. Other packages get created by the feature that first needs them.
  - The database-connection CI test moves to F0.3, when Postgres exists. Dependabot is still to do.
  - The platform repo was created private, then made public so that free-plan branch protection works and recruiters can read the code.
- **Learned:** the draft notes claimed TypeScript project references would stop packages from importing undeclared dependencies. They don't. I corrected the notes, and a boundary-check test is planned for F0.2.

- **Branch protection (resolved the same day):**
  - The first attempt failed with HTTP 403 ("Upgrade to GitHub Pro or make this repository public"), because the free plan doesn't offer branch protection on private repos.
  - I made the platform repo public. Before that, I rewrote the 3 existing commits to use my GitHub no-reply email instead of my personal one (a force-push, done while no protection was in place yet). The original SHAs (1942740, 0c55216, a6dbbc6) no longer exist.
  - `main` now requires a PR, the `verify` CI check on an up-to-date branch, and 0 approvals (a solo developer can't approve their own PR). Admins are included, and force-pushes and deletion are blocked.
- **Open question for F0.4:** the demo repo will be private on the free plan, so it can't have branch protection. That removes layer 3 of the defenses in PLAN §H. Decide in F0.4: make it public, or document the gap in the threat model.

### 2026-12-06 — F0.2a Error model and package boundaries (PR #2)

- **Why split F0.2:** at 1–2 hours a week, F0.2 is three sessions: F0.2a (error model), F0.2b (tool schemas), F0.2c (JSON Schema snapshots and generated docs).
- **Implemented:**
  - `@adp/contracts`, whose only dependency is `zod` 4.6.7.
  - `TOOL_NAMES` (19 v1 tools), so error suggestions can only name real tools. The type system enforces this.
  - `ERROR_CATALOG`: 41 error codes in 10 categories. Each code has its retryability, a details schema, a message built from the details, default next actions, and an example.
  - `toolError()`, which takes category, retryability and message from the catalog, validates the details, and strips unknown keys.
  - `test/boundaries.unit.test.ts`: every import must be declared, internal dependencies must follow `ALLOWED_INTERNAL`, and no relative import may leave its package.
  - ADR 0001 (modular monolith) and ADR 0002 (Zod as the contract source).
- **Tests added:**
  - 186 unit tests, most generated per error code: the example matches its schema, the message is clean, there are at most 3 suggestions, and retryability matches the category. Also builder behavior and the boundary rules.
  - 43 contract tests: every code builds a valid envelope, the envelope has exactly the documented fields, and codes are UPPER_SNAKE_CASE.
- **Verified:** I deliberately broke the boundary rules (an undeclared `pino` import, and a relative import into `core`), and the boundary test reported both.
- **Problems encountered:**
  - The first `npm install -w @adp/contracts zod` linked the new workspace but didn't add the dependency. Running it a second time worked.
  - I'd marked the "leaky details" test as a compile error (`@ts-expect-error`), but TypeScript doesn't flag extra keys on an object passed in a variable. That's exactly the case the runtime stripping exists for, so I removed the annotation and explained it in a comment.
- **Decision:** while writing the catalog, I found that PLAN §I's `LIMIT` category mixed "wait and retry" with "narrow the request". "Too large" errors are now `VALIDATION`, and `LIMIT` means rate or quota limits only. Recorded in ADR 0002, and PLAN §I is updated.
- **Learned:** a test only counts if it can fail. Breaking the rule on purpose is a cheap way to prove it.

### 2026-12-06 — F0.2b Tool definitions for the M1 tools (PR #3)

- **Implemented:**
  - The `ToolDefinition` type: name, version, description, input/output Zod schemas, required scopes, side effects, allowed run states, and tool-specific errors.
  - Scopes, run states and side effects as shared constants.
  - An `untrusted()` marker for text that comes from outside the platform.
  - Definitions for 16 M1 tools, with descriptions written for a model to read. `run_linter`, `run_typecheck` and `run_verification` are explicitly deferred, and a test fails if that list changes silently.
- **Tests added:**
  - Contract tests apply 6 rules to every tool: semver version and bounded description; at least one scope; run-scoped exactly when it takes a `run_id`; an idempotency key when it changes GitHub; tool-specific errors only, with no duplicates; read-only scopes mean no side effects. There's also a registry test.
  - Unit tests check defaults, range checks, idempotency key length, the reproduction-evidence union, and that a failing test run is a valid result.
  - Totals for `verify`: 193 unit and 141 contract tests.
- **Verified:** I broke two rules on purpose (removed `idempotency_key` from `create_commit`, and added `run_id` to `get_task`). The contract tests failed on exactly those two.
- **Problems encountered:**
  - My restore after the deliberate breakage used `git checkout`, which can't restore an untracked file. I restored `tools.ts` from a backup copy made beforehand and verified it. Lesson: for new files, back up before breaking things on purpose.
- **Decisions:**
  - Run states simplified to INVESTIGATING → PLANNED → IMPLEMENTING → PR_OPENED → COMPLETED / ABANDONED / FAILED. `VERIFYING` and `READY` were dropped, because whether code is verified depends on its exact tree hash, not on the run. PLAN §B is updated.
  - The contracts package is now the authoritative tool registry. PLAN §G notes this.
- **Learned:** writing descriptions for a model makes you decide behavior early. For example, "failing tests are a normal result" had to be stated in the `run_tests` description itself, not only in the docs.

### 2026-12-07 — F0.2c Generated JSON Schemas and agent docs (PR #4)

- **Implemented:**
  - `packages/contracts/src/generate.ts`: pure renderers for `docs/agent/tools.json` (each tool's input/output as JSON Schema, inputs in "input" mode so fields with defaults aren't required), `docs/agent/tools.md` and `docs/agent/errors.md`.
  - `npm run generate` (`scripts/generate-agent-docs.ts`) writes them. They're excluded from Prettier because the generator is their formatter.
  - The category guidance moved from code comments into `CATEGORY_GUIDANCE`, so it's published to agents in `errors.md`.
- **Tests added:** 6 contract tests:
  - every committed generated file matches a fresh generation;
  - a tool whose schema changed must also change its version;
  - untrusted fields are marked in the JSON Schema;
  - fields with defaults aren't required.
  - Totals for `verify`: 193 unit and 147 contract tests.
- **Verified:** I changed `read_file`'s input without bumping its version, and the test reported "Schema changed without a version bump: read_file". Then I bumped the version without regenerating, and it reported "tools.json is stale: run `npm run generate`". Restored from a scratchpad backup and re-verified.
- **Problems encountered:**
  - The first generation crashed with `text.replaceAll is not a function`. My local JSON Schema type assumed `type` is always a string, but JSON Schema allows `["string","null"]`, which Zod uses for `run_tests.next_steps_hint`. A type cast had hidden the mismatch from the compiler. I fixed the type rather than the symptom.
  - Reading the generated docs showed that `start_line`, `end_line`, `truncated` and `sha256` had no descriptions (is a line 0- or 1-based? is `end_line` included?). I added descriptions before the first baseline was committed.
- **Learned:**
  - Generating docs is also a review tool: undocumented fields become visible as empty table cells.
  - A type cast is a promise the compiler can't check. Here it hid a real bug.

## Feature summary (F0.2)

- `@adp/contracts` defines 41 error codes in 10 categories, 16 M1 tools, scopes, run states and side effects. It depends only on `zod`.
- Contract tests guard the error envelope, 6 cross-tool rules, generated-doc freshness, and version bumps on schema changes.
- Remaining limitations:
  - The version rule treats every schema change the same way, because it can't tell breaking from non-breaking changes.
  - `tools.md` lists top-level fields only; nested fields are in `tools.json`.
  - `run_linter`, `run_typecheck` and `run_verification` aren't defined yet.

### 2026-12-07 — F0.3a Database foundation: identity, tasks and runs (PR #5)

- **Why split F0.3:** F0.3a covers the infrastructure plus the identity, task and run tables. F0.3b covers the execution records, the append-only audit log and the ERD doc.
- **Implemented:**
  - Postgres 18.7 in `docker-compose.yml`, bound to `127.0.0.1`.
  - `@adp/db` (Drizzle 0.45.4 and node-postgres) with 6 tables: `repositories`, `agents`, `agent_credentials`, `agent_grants`, `tasks`, `agent_runs`.
  - The first migration, `0000_identity_tasks_runs.sql`.
  - `loadDatabaseUrl()`, which fails fast with a clear message.
  - Scripts: `npm run db:up`, `db:generate` and `db:migrate`.
- **Design choices:**
  - IDs are a type prefix plus a UUIDv7 from Postgres 18 (e.g. `run_0193…`), so they sort by time and a wrong ID type is easy to spot.
  - Enumerations are text columns with CHECK constraints built from the same constants the contracts use.
  - A partial unique index allows only one active run per task.
  - There are no cascading deletes.
  - Each test file gets its own database, copied from a migrated template.
- **Tests added:**
  - 11 integration tests: connection and Postgres version, ID format and ordering, duplicate issue, missing repository, invalid task status, one active run per task (and a new run allowed after the old one ends), invalid run state, unknown scope, duplicate grant.
  - 5 unit tests for config validation and the Postgres error-code helper.
  - Totals for `verify`: 201 unit, 147 contract and 11 integration tests.
- **CI:** a Postgres service container, plus a step that fails when `schema.ts` changes without a migration.
- **Verified:**
  - I removed the one-active-run index from the migration, and exactly that test failed.
  - With everything committed, I ran the drift check: it passed with no changes, and failed when I added a column without a migration.
- **Problems encountered:**
  - No container runtime was installed. Chose and installed OrbStack.
  - npm 11 now blocks dependency install scripts by default (esbuild, fsevents). The tools work without them, so they stay blocked: fewer third-party scripts run.
  - The Postgres-version test failed at first because `show server_version` returns a column named `server_version`, not `version`. It now compares `server_version_num`.
  - My first drift-check demonstration was invalid. Git reported the whole migrations folder as untracked, which "fails" whether or not a migration was generated. I redid it after committing. Lesson: a negative check is only meaningful against the state CI will really see.
  - `prettier --write .` had reformatted drizzle-kit's generated metadata. Generated migrations are now excluded from Prettier, like `docs/agent/`.
- **Learned:** database constraints are the only rules simultaneous requests can't race past, so they complement code checks rather than duplicate them.

### 2026-12-07 — F0.3b Execution records, append-only audit log, data-model doc (PR #6)

- **Implemented:**
  - 8 tables: `run_plans`, `tool_calls`, `sandbox_sessions`, `command_executions`, `verification_runs`, `commits`, `pull_requests`, `audit_events`. The schema now has 14 tables.
  - Generated migration `0001_execution_records_audit.sql`.
  - Hand-written migration `0002_audit_append_only.sql`: a trigger rejects `UPDATE`, `DELETE` and `TRUNCATE` on `audit_events`.
  - `docs/architecture/data-model.md`, with a Mermaid ER diagram and a table of the rules the database enforces.
- **Design choices:**
  - The idempotency key is unique only among _successful_ calls, so a failed call can be retried with the same key.
  - An error always has a code, and a success never does (a CHECK constraint).
  - At most one live sandbox per run.
  - At most one pull request per run.
  - `tool_name` and `error_code` are checked in code, not by CHECK constraints, because they change often and each change would need a migration.
- **Tests added:**
  - 12 integration tests covering plan versions, the error-code rule, idempotent retries, the live-sandbox limit, unknown verification kinds, PR uniqueness, the audit action format, and audit update/delete/truncate being rejected.
  - 1 unit test keeping the diagram in sync with the schema.
  - Totals for `verify`: 202 unit, 147 contract and 23 integration tests.
- **Verified:**
  - I emptied the trigger migration, and exactly the 3 update/delete/truncate tests failed.
  - I renamed a table in the diagram, and the doc test failed.
- **Problems encountered:**
  - Reviewing the generated SQL showed that the audit action check was `'^[a-z_]+.[a-z_]+$'`. In a JavaScript template literal, `\.` becomes `.`, and an unescaped dot in a regex matches any character, so `branchXcreated` would have passed. It now uses `[.]`, which needs no escaping, and a test checks `branchXcreated` is rejected.
  - A `@ts-expect-error` didn't line up with where TypeScript reported the error. That test now uses raw SQL, which is also the honest way to test a database rule.
  - The doc-sync test passed in Vitest but failed `tsc`, because my type predicate was narrower than its input. Vitest doesn't type-check, which is why `verify` runs `tsc` first. Since the commit step was chained after `verify`, nothing broken was committed.
- **Limitation:** the trigger doesn't stop a database superuser, who can drop it. On the hosted platform the application must connect as a role that can't (Phase 5).
- **Learned:** generated SQL needs the same review as hand-written code. The regex bug was only visible in the SQL, not in the TypeScript.

## Feature summary (F0.3)

- PostgreSQL 18.7, with 14 tables and 3 migrations (2 generated, 1 hand-written).
- Constraints back the key invariants: one task per issue, one active run per task, one live sandbox per run, one successful call per idempotency key, one PR per run, and an append-only audit log.
- Test isolation: each test file gets its own database copied from a migrated template. CI runs a real Postgres and fails on schema/migration drift.
- Remaining limitations:
  - The audit trigger relies on the app's database role not being a superuser (Phase 5).
  - `verification_steps`, `risk_assessments` and `approvals` come later (Phases 6–7).
  - No performance indexes beyond the obvious timeline lookups; none are needed yet.

### 2026-12-07 — F0.4 Demo repository and eval cases (PR #7)

- **Decision:** the demo repo is **public**, so it gets free-plan branch protection, and recruiters can see agent PRs. This reverses the earlier "private" choice. The platform still authenticates every call, because writes need a token anyway.
- **Implemented in [`adp-demo-repo`](https://github.com/cesarfranc0/adp-demo-repo):**
  - A TypeScript user service (store, login, `POST /users` handler) with three seeded bugs.
  - 10 tests that pass while missing the buggy paths.
  - Its own CI (typecheck, lint, tests).
  - The `baseline-v1` tag.
  - Branch protection on `main`: PR required, `check` CI required, admins included.
  - Commits use the GitHub no-reply email.
- **Issues filed:** #1 BUG-001 (uppercase email at login), #2 BUG-002 (deleted users listed), #3 BUG-003 (500 instead of 400), and #4 NOTABUG-001 (a control case asking for case-insensitive passwords; the correct outcome is no PR).
- **Implemented in this repo:**
  - `evals/cases/<ID>/` folders with `case.json`, hidden oracle tests, and `reference.patch` for the bug cases.
  - `@adp/evals` with the case schema and a loader.
  - `npm run evals:validate`, which runs all demo code in `node:26.14.0-alpine` containers (network only for `npm ci`) and checks:
    - bug cases: oracle fails on the baseline, passes after the reference fix, and the fix keeps typecheck, lint and tests green;
    - control cases: oracle passes on the baseline.
- **Deviation from the roadmap:** reference fixes are stored as patches in this repo instead of `ref/BUG-00N` branches on the demo repo. The public demo repo then contains no answer key, and every case lives in one folder.
- **Tests added:** 6 unit tests for the case schema and the committed cases (consistency rules, paths that escape the folder, distinct issue numbers). `evals:validate` reported 4/4 cases valid.
- **Verified:** I replaced BUG-001's oracle with a test that always passes, and the validator reported "oracle passes on the baseline, so it does not reproduce the bug" and exited with code 1.
- **Problems encountered:**
  - The first validator run crashed because Vitest wrote no report. I guessed at a macOS `/var` symlink and Docker mount issue, and resolving the path didn't help. Gathering evidence instead showed the real cause: `cpSync` rewrites relative symlinks (`node_modules/.bin/vitest`) into absolute host paths, which don't exist in the container. Fixed with `verbatimSymlinks: true`, and the wrong-guess change was removed.
  - Git's global config still has my personal email. The demo repo got a local no-reply email before its first commit.
- **Not yet done:** `evals:validate` isn't in CI. It needs Docker, the network, and about a minute. Planned for the nightly eval job (F9.2).
- **Learned:** when a fix based on a hypothesis doesn't work, stop guessing and collect evidence. One `readlink` answered what two theories couldn't.

## Feature summary (F0.4)

- The demo repo has 3 seeded bugs, 1 control case, a `baseline-v1` tag, CI and branch protection.
- Each eval case has hidden oracle tests and a reference fix, and is validated in Docker.
- Remaining limitations:
  - Only 4 cases. Phase 9 needs more, including multi-file fixes and prompt-injection cases (Phase 11).
  - The demo repo is plain TypeScript, without a Next.js variant yet.

### 2026-12-07 — F0.5 Lifecycle and decision-record templates (PR #8)

- **Implemented:**
  - `docs/lifecycle/_template.md` and `docs/adr/_template.md`. Both were written from the format the existing entries actually use, not from the original PLAN §K sketch, and carry the §K rules in a comment.
  - The PR template now asks for a lifecycle block, an ADR when a decision changes the plan, proof that new checks were broken on purpose, and no secrets or personal emails.
  - A CI step, on pull requests only, that warns (never blocks) when a PR changes `packages/`, `apps/` or `scripts/` without touching `docs/lifecycle/`. It reads the changed files from GitHub's merge commit (`HEAD^1..HEAD`, checkout depth 2).
- **Tests added:** `test/docs.unit.test.ts` (7 unit tests). Lifecycle files and ADRs are numbered without gaps, each is linked from `PROJECT_LIFECYCLE.md`, headings match their numbers, and every ADR has a known status and a date.
- **Verified:**
  - Renaming ADR 0002 to 0003 failed the numbering, link and heading tests. Pointing the index at a missing file failed the link test. Setting an ADR status to "maybe" failed the status test.
  - The CI warning condition was run locally against five fake file lists: code only (warns), code plus lifecycle (quiet), docs only (quiet), script only (warns), and `docs/packages/x.md` (quiet, so the path match is anchored).
- **Decisions:**
  - The reminder is a warning, as the roadmap says. Some code PRs (a dependency bump) honestly need no lifecycle block, and a hard block would teach me to write empty ones.
  - The warning is shell inside the workflow rather than a TypeScript script. It's four lines, and its logic was tested by hand above. If it grows, it moves into a script with unit tests.
- **Also fixed:** the README layout table was missing `packages/evals`, `evals/cases`, `scripts` and `docs/adr`.
- **Learned:** a doc-consistency test is cheap and catches the drift that reviews miss, same idea as the data-model diagram test in F0.3b.

## Feature summary (001, Phase 0)

- **What exists now:**
  - A TypeScript monorepo with no build step, strict typing, typed linting, and one `verify` command that CI runs on every PR.
  - Branch protection on both repos.
  - Agent-facing contracts: 16 tools and 41 error codes from one Zod source, with generated JSON Schema and docs.
  - PostgreSQL with 14 tables. Constraints enforce the safety invariants, and the audit log is append-only.
  - 4 eval cases validated in Docker against a public demo repo.
  - A lifecycle system with templates and a test that keeps the index honest.
- **Metrics:** 218 unit, 147 contract and 23 integration tests. Eval cases: 4/4 valid.
- **Remaining limitations:** nothing talks to GitHub or runs an agent yet. The eval validator isn't in CI (F9.2). The audit trigger relies on a non-superuser database role (Phase 5).

## Next step

Phase 1, starting with F1.1: the GitHub adapter. It gets a new lifecycle file, `002-github-integration.md`, created from the template when that work starts.
