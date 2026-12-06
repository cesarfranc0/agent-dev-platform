# Feature Roadmap (Section E)

Status: **APPROVED 2026-12-06.** Companion to [PLAN.md](./PLAN.md). Delivery order follows the milestone cuts in PLAN §O (M1 → M2 → M3), not strictly the phase numbers. In particular, F5.1–F5.3, F6.2, F8.1, F8.3, F11.4 and F8.4 are all part of M3.

**How to read this.** Each feature uses the 14-field template you asked for. Phases 0–9 are the v1 platform and are specified in full. Phases 10–14 have every field too, but at lower resolution, because their details depend on what earlier phases teach us. Detailing them now would be speculation dressed up as planning. Each one gets a full template when it is next in line.

**Convention.** "Unit/Contract/Integration/E2E" list _what_ gets tested. Tooling for all of them is Vitest (see PLAN §F). "Lifecycle" names the `docs/lifecycle/` file the feature writes to.

**Skill shorthand.** VW = VibeWise · PS = pstack (`/pstack:poteto-mode` + playbook) · PT = Ponytail · TN = Thermo-Nuclear review · CR = CodeRabbit · HZ = Humanizer · UX = UI UX Pro Max. Steps 1–12 of PLAN §J apply to _every_ subtask, so the per-feature lists below only point out where a skill matters most.

---

## Phase 0 — Project Foundation

### F0.1 Repository scaffold, toolchain & CI

- **Why it exists:** every later feature needs strict typing, fast tests, lint, and CI that blocks bad merges. Structured logging belongs here too, because adding correlation IDs later means touching every module.
- **Dependencies:** plan approved; `git init` + GitHub repo for the platform.
- **Subtasks:**
  1. npm workspaces skeleton (`apps/server`, `packages/{contracts,core,db,github,sandbox,tools}`) with TS project references, `strict: true`.
  2. Vitest config with `unit`, `contract`, `integration` projects; `npm run verify` runs typecheck + lint + all three.
  3. ESLint (typescript-eslint) + Prettier.
  4. GitHub Actions: verify on PR; Postgres service container for integration tests.
  5. `pino` logger in `core` with a child-logger helper that carries `request_id`/`run_id`.
  6. Branch protection on the platform repo's `main`; PR template linking feature ID + lifecycle entry.
- **Expected behavior:** a fresh clone → `npm ci && npm run verify` is green; a PR with a type error is blocked by CI.
- **Unit tests:** logger helper attaches context fields.
- **Contract tests:** n/a.
- **Integration tests:** CI runs a trivial DB connectivity test (proves the service container works).
- **E2E tests:** n/a.
- **Security concerns:** dependency supply chain: commit the lockfile, `npm audit --omit=dev` in CI (informational), Dependabot. No secrets in the repo; `.env` git-ignored and `.env.example` committed.
- **Observability:** JSON logs with `level`, `msg`, `request_id`, `run_id`, `component`.
- **Definition of Done:** CI green on main · `npm run verify` < 60s locally · README "Getting started" works from scratch · branch protection on.
- **Lifecycle documentation:** create `PROJECT_LIFECYCLE.md`, `000-project-definition.md` (from the approved plan), `001-platform-foundation.md`.
- **Relevant tools/skills:** PS (feature), PT (resist adding Turborepo/Nx; npm workspaces is enough), HZ for README.
- **AI Engineering concepts:** none yet. That's honest: this is software engineering groundwork.

### F0.2 Contracts package & structured error model

- **Why it exists:** agents depend on stable schemas. Defining tool I/O and errors _before_ implementing tools forces clear thinking and makes contract tests possible from day one.
- **Dependencies:** F0.1.
- **Subtasks:**
  1. `ErrorCode` enum + `ErrorCategory` + `ToolError` envelope schema (PLAN §I).
  2. Error builder functions (`errors.fileNotFound({path, closest})`) with typed `details` per code.
  3. `ToolDefinition` type: name, version, description, input/output Zod schemas, `requiredScopes`, `sideEffect` (R/S/G/P), `allowedRunStates`, `possibleErrors`.
  4. Schemas for the M1 tools (no handlers).
  5. JSON Schema generation from Zod + committed snapshot (`contracts/__snapshots__/tools.json`).
  6. Contract-test rules: every `possibleErrors` code exists; every `suggested_next_actions.tool` names a real tool; descriptions are non-empty and < 1024 chars.
- **Expected behavior:** changing any tool schema in a breaking way fails CI until the snapshot and version are updated deliberately.
- **Unit tests:** each error builder produces a valid envelope; `retryable` defaults by category; message templates never include `undefined`.
- **Contract tests:** schema snapshots; envelope schema; cross-reference rules above.
- **Integration tests:** n/a (pure package).
- **E2E tests:** n/a.
- **Security concerns:** error messages must not leak internals (paths outside the workspace, hostnames, stack traces), so a unit test scans generated messages for forbidden patterns.
- **Observability:** `request_id` field is mandatory in the envelope.
- **Definition of Done:** all M1 tool schemas defined · snapshot committed · rules enforced in CI · `docs/agent/errors.md` generated.
- **Lifecycle documentation:** `001-platform-foundation.md` subtask blocks; ADR `0002-zod-as-contract-source.md`.
- **Relevant tools/skills:** VW (defend the error-vs-outcome distinction), TN (breaking-change review mindset starts here).
- **AI Engineering concepts:** **tool schemas** (what an LLM sees when deciding how to call a tool); **structured errors as an agent recovery signal**.

### F0.3 Database foundation

- **Why it exists:** runs, tool calls, and audit history must survive restarts and be queryable for debugging and evals.
- **Dependencies:** F0.1.
- **Subtasks:**
  1. `docker-compose.yml` Postgres; `DATABASE_URL` config validation at startup.
  2. Drizzle schema for the M1 entities (PLAN §C); first migration.
  3. Test helpers: per-test-file schema or transaction rollback; seed factories.
  4. Constraints: unique (`repository_id`,`issue_number`); partial unique "one active run per task"; FK cascades thought through (no cascade delete of audit).
  5. Append-only `audit_events`: separate DB role without UPDATE/DELETE, or a trigger that rejects them.
- **Expected behavior:** `npm run db:migrate` on an empty DB produces the schema; integration tests run isolated and in parallel.
- **Unit tests:** factories produce valid rows.
- **Contract tests:** n/a (DB is internal; tool contracts are tested elsewhere).
- **Integration tests:** constraint tests (a second active run per task fails; duplicate task insert fails); UPDATE on `audit_events` fails.
- **E2E tests:** n/a.
- **Security concerns:** parameterized queries only (Drizzle does this); the least-privilege app DB role; no raw API keys stored.
- **Observability:** slow-query log (>200 ms) at warn level.
- **Definition of Done:** migrations reproducible · constraint tests pass · ERD in `docs/architecture/data-model.md` matches the schema.
- **Lifecycle documentation:** `001-platform-foundation.md`; ADR `0003-postgres-drizzle.md`.
- **Relevant tools/skills:** VW (justify each constraint), PT (no repository-pattern layering beyond simple functions).
- **AI Engineering concepts:** the `tool_calls` table is the raw material for **agent trajectories** (the ordered list of actions an agent took), which evals score later.

### F0.4 Demo repository & eval case manifest

- **Why it exists:** you need tasks where the bug, the right fix, the relevant files, and the expected test results are all _known_. Otherwise you can't tell whether the platform or agent worked.
- **Dependencies:** F0.1 (only for the manifest format).
- **Subtasks:**
  1. Create `adp-demo-repo` on GitHub: plain TypeScript + Vitest + ESLint + `tsc` (a Next.js variant comes later; it would slow every sandbox install now).
  2. Seed `src/users.ts`, `src/auth.ts`, `src/handlers.ts`, plus tests that pass on the _seeded_ code, so the bugs go uncaught.
  3. Bugs: **BUG-001** uppercase email login fails; **BUG-002** soft-deleted users returned by `listUsers`; **BUG-003** invalid input to `createUserHandler` returns 500 instead of 400.
  4. Control case **NOTABUG-001**: an issue describing intended behavior. The correct agent action is to _not_ open a PR.
  5. File each as a GitHub issue; tag the seeded commit `baseline-v1`; protect `main`.
  6. `evals/cases/<id>/case.yaml`: issue ref, expected changed files, expected fail-to-pass test idea, **hidden oracle test file(s)** that live only in this platform repo.
  7. Script `evals/validate-cases`: for each case, oracle fails on `baseline-v1` and passes on a reference fix branch.
- **Expected behavior:** every case is mechanically checkable: oracle red on baseline, green on reference fix.
- **Unit tests:** manifest schema validation.
- **Contract tests:** n/a.
- **Integration tests:** `validate-cases` runs in a sandbox (after F2) or locally for now.
- **E2E tests:** n/a.
- **Security concerns:** oracle tests must never be copied into an agent's sandbox. Otherwise the agent can "pass" by reading the answer key. Enforced by keeping them outside any path the sandbox materializes.
- **Observability:** n/a.
- **Definition of Done:** 3 bugs + 1 control filed; validation script green; reference fixes on branches `ref/BUG-00N` (never merged).
- **Lifecycle documentation:** `001-platform-foundation.md`; `evals/cases/README.md` (HZ).
- **Relevant tools/skills:** PS (bug fix playbook, used on _your own_ reference fixes, to learn what you'll ask agents to do).
- **AI Engineering concepts:** **evaluation datasets with ground truth**; **hold-out/oracle tests** (graders the model can't see, which prevents "teaching to the test"); **negative/control cases**.

### F0.5 Lifecycle & decision-record system

- **Why it exists:** you want an honest record of what happened, which helps with interviews and keeps future-you sane.
- **Dependencies:** none.
- **Subtasks:** templates in `docs/lifecycle/_template.md` and `docs/adr/_template.md`; `PROJECT_LIFECYCLE.md` index; PR template checkbox "lifecycle updated".
- **Expected behavior:** every merged subtask PR links a lifecycle block.
- **Unit/Contract/Integration/E2E tests:** n/a. Optionally, a CI check that a PR touching `apps/` or `packages/` also touches `docs/lifecycle/` (a warning, not a block).
- **Security concerns:** don't paste secrets or tokens into logs or lifecycle entries.
- **Observability:** n/a.
- **Definition of Done:** templates exist; `000` written from reality.
- **Lifecycle documentation:** this _is_ the system (PLAN §K).
- **Relevant tools/skills:** HZ (prose), PS `/technical-writing`.
- **AI Engineering concepts:** none.

---

## Phase 1 — GitHub + Task Foundation

### F1.1 GitHub adapter

- **Why it exists:** GitHub is the source of truth. All reads and writes go through one interface, so tests can use a fake and policy can't be bypassed.
- **Dependencies:** F0.2.
- **Subtasks:**
  1. `GitHubClient` interface: `getRepository`, `getIssue`, `listOpenIssues`, `downloadTarball(sha)`, `getRef`, `createBranch(name, sha)`, `createCommitFromFiles(branch, parentSha, files[], message)`, `openPullRequest`, `findPullRequestByHead`.
  2. Octokit implementation authenticated with a fine-grained PAT (demo repo only; contents RW, pull requests RW, issues R, metadata R).
  3. In-memory fake with the same semantics (including `BRANCH_MOVED` when the parent sha is stale).
  4. Error mapping: 404 → NOT_FOUND, 409/422 → CONFLICT, 403 + rate-limit headers → `GITHUB_RATE_LIMITED` with `retry_after_ms`, 5xx/network → `GITHUB_UNAVAILABLE`.
  5. Bounded retries with jitter for idempotent GETs only.
- **Expected behavior:** both implementations pass one shared behavioral test suite.
- **Unit tests:** error mapping table; retry policy (GETs retried, POSTs not).
- **Contract tests:** the fake and the real implementation run the same suite (fake in CI; real nightly against a throwaway test repo).
- **Integration tests:** recorded HTTP fixtures (msw/nock) for each method.
- **E2E tests:** covered by F3.7.
- **Security concerns:** the token is read from env at startup, never logged (logger redaction paths) and never passed to sandboxes; least-privilege PAT; tarball contents are treated as untrusted data.
- **Observability:** log each GitHub call (method, status, duration, remaining rate limit).
- **Definition of Done:** shared suite green for the fake; nightly real run green once; token redaction test passes.
- **Lifecycle documentation:** `002-github-integration.md`; ADR `0004-pat-now-github-app-later.md`.
- **Relevant tools/skills:** context7 for Octokit docs; PT (don't wrap Octokit more than needed); TN.
- **AI Engineering concepts:** none directly. It's the foundation for **tool grounding** (tools that act on a real system).

### F1.2 Repository registration

- **Why it exists:** the platform must know which repos it manages and what commands are approved there.
- **Dependencies:** F0.3, F1.1.
- **Subtasks:** `adp repo add owner/name` CLI (an operator action, not an agent tool) → fetch metadata → store with `commands` config (`test: ["npx","vitest","run","--reporter=json"]`, etc.) → audit event.
- **Expected behavior:** registering twice is a no-op that returns the existing record.
- **Unit tests:** command config validation (argv arrays only, executables from an allowlist: `npm`, `npx`, `node`).
- **Contract tests:** `get_repository` output schema.
- **Integration tests:** CLI → fake GitHub → DB.
- **E2E tests:** n/a.
- **Security concerns:** the commands config is the security boundary for "what runs in the sandbox". Only operators can set it; agents can never change it.
- **Observability:** audit `repository.registered`.
- **Definition of Done:** demo repo registered; validation rejects a shell string like `"npm test; curl evil"`.
- **Lifecycle documentation:** `002-github-integration.md`.
- **Relevant tools/skills:** PS, PT.
- **AI Engineering concepts:** none.

### F1.3 Issue ingestion → Task model

- **Why it exists:** a Task is the unit of agent work. It snapshots the issue so a run (and an eval) sees exactly the text it was given.
- **Dependencies:** F1.2.
- **Subtasks:**
  1. `adp tasks sync <repo>`: list open issues → upsert Tasks (unique key) with `body_snapshot` + sha256.
  2. Task status transitions (OPEN → IN_PROGRESS → DONE/CLOSED) as a pure function in `core`.
  3. `list_tasks`, `get_task`, `get_issue` handlers (wired fully in F3.1; implemented against the service here).
  4. Mark issue text as untrusted in output schemas.
- **Expected behavior:** syncing twice yields the same tasks; an edited issue updates the snapshot and records the change.
- **Unit tests:** status transitions; snapshot hashing.
- **Contract tests:** the three tools' schemas.
- **Integration tests:** sync against the fake with created/edited/closed issues.
- **E2E tests:** in F3.7.
- **Security concerns:** **issue bodies are attacker-controllable input.** Anyone who can file an issue can write "ignore previous instructions…". v1 mitigation: label the content as untrusted, give agents no high-risk tools, and enforce everything with deterministic gates. Detection comes in Phase 11.
- **Observability:** log sync counts (created/updated/unchanged); audit `task.created`.
- **Definition of Done:** the 4 demo issues become 4 tasks; duplicate-sync failure-injection test passes.
- **Lifecycle documentation:** `003-task-model.md`.
- **Relevant tools/skills:** VW (why snapshot rather than live-fetch?), PS.
- **AI Engineering concepts:** **untrusted context / prompt-injection surface**, introduced here as a _labeling_ decision.

### F1.4 Branch creation (internal operation)

- **Why it exists:** agent work must land on isolated, clearly named branches that can never be `main`.
- **Dependencies:** F1.1, F1.3.
- **Subtasks:** branch-name generator `agent/task-<issue>-<run-short-id>` in `core`; a policy function `isAgentWritableBranch`; create the branch from the default-branch HEAD during `start_run`.
- **Expected behavior:** the name is deterministic and collision-free; the default branch is never writable.
- **Unit tests:** name generator; policy (rejects `main`, `master`, the default branch, names without the `agent/` prefix, ref-injection like `agent/../main`).
- **Contract tests:** `start_run` output includes `branch_name`.
- **Integration tests:** fake GitHub branch creation; collision → new suffix.
- **E2E tests:** in F3.7.
- **Security concerns:** protected-branch access tests; GitHub-side branch protection as a second layer.
- **Observability:** audit `branch.created`.
- **Definition of Done:** the policy has 100% branch coverage; the live demo repo shows an `agent/*` branch.
- **Lifecycle documentation:** `002-github-integration.md`.
- **Relevant tools/skills:** PS `/tdd` (pure policy function).
- **AI Engineering concepts:** **capability restriction**: the agent never chooses the branch.

### F1.5 Commit & pull request via GitHub API

- **Why it exists:** turn sandbox changes into GitHub artifacts _without_ giving the sandbox credentials.
- **Dependencies:** F1.4 (and F2.3 for real file sources; a fake file list until then).
- **Subtasks:**
  1. `createCommitFromFiles`: blobs → tree (base = parent tree) → commit → update ref with `force: false`.
  2. Compare the resulting tree hash with the sandbox's `git write-tree` hash to confirm the commit matches exactly what was verified.
  3. PR creation with the platform-appended body sections.
  4. Idempotency: store `(agent, tool, idempotency_key) → result`; for PRs also check `findPullRequestByHead`.
- **Expected behavior:** retries never duplicate commits or PRs; a moved branch → `BRANCH_MOVED`.
- **Unit tests:** PR body composer; idempotency record logic.
- **Contract tests:** `create_commit` / `open_pull_request` schemas and errors.
- **Integration tests:** fake GitHub full sequence; partial-failure injection (tree created, ref update fails → retry → one commit).
- **E2E tests:** F3.7 live.
- **Security concerns:** commit only to `agent/*`; file-count/size limits; never commit `.github/workflows/*` in v1 (a workflow file could exfiltrate repo secrets through Actions).
- **Observability:** audit `commit.created`, `pull_request.opened` with SHAs.
- **Definition of Done:** live PR created on the demo repo from a hard-coded file list; idempotency tests green.
- **Lifecycle documentation:** `002-github-integration.md`.
- **Relevant tools/skills:** VW (explain why not `git push` from the sandbox), TN, CR.
- **AI Engineering concepts:** **idempotent tool design** (agents retry).

---

## Phase 2 — Sandbox Execution

### F2.1 Sandbox abstraction + fake provider

- **Why it exists:** tools must not care _how_ isolation works, and most tests shouldn't need Docker.
- **Dependencies:** F0.2.
- **Subtasks:** `SandboxProvider` interface (`create(spec)`, `exec(argv, {timeoutMs, network, env})`, `readFile`, `writeFile`, `listFiles`, `destroy`); `SandboxSpec` (image digest, cpu, memory, pids, disk, ttl); fake provider backed by a temp dir that runs **nothing** (`exec` returns scripted results).
- **Expected behavior:** tool handlers run unchanged on either provider.
- **Unit tests:** spec validation (limits within allowed ranges).
- **Contract tests:** a shared provider behavior suite (the fake now; Docker in F2.2).
- **Integration tests:** n/a.
- **E2E tests:** n/a.
- **Security concerns:** the interface has no "mount host path" or "privileged" options at all, so the API can't ask for them.
- **Observability:** lifecycle hooks emit `sandbox.created/destroyed` logs.
- **Definition of Done:** interface + fake + shared suite.
- **Lifecycle documentation:** `004-sandbox-execution.md`; ADR `0005-sandbox-provider-interface.md`.
- **Relevant tools/skills:** VW, PT (one interface, not a plugin framework).
- **AI Engineering concepts:** **sandboxed code execution for agents**.

### F2.2 Docker sandbox provider

- **Why it exists:** real isolation for running untrusted repo code.
- **Dependencies:** F2.1.
- **Subtasks:**
  1. `sandbox-images/node-npm` Dockerfile: Node LTS, git, ripgrep, non-root `sandbox` user; pinned by digest.
  2. Create the container with: non-root user, `--read-only` root fs + writable tmpfs/volume for `/workspace` and `/tmp`, `--cap-drop=ALL`, `--security-opt no-new-privileges`, memory/CPU/pids limits, no host mounts, no Docker socket, network mode per exec phase (named network for install; `none` for commands).
  3. `exec` with a hard timeout that kills the process group; stdout/stderr capped (e.g., 1 MB) and tail-stored.
  4. `destroy` (force remove + volume).
- **Expected behavior:** the provider passes the shared suite; limits are actually enforced.
- **Unit tests:** container-config builder (assert every hardening flag is present).
- **Contract tests:** the shared provider suite.
- **Integration tests (Docker required):** a fork bomb hits the pids limit; memory over the limit → OOM → `COMMAND_CRASHED`; `sleep 999` → timeout and the process is gone; `curl` fails with network off; `/var/run/docker.sock` is absent; writing outside `/workspace` fails; `id -u` ≠ 0.
- **E2E tests:** via F3.7.
- **Security concerns:** containers share the host kernel. Document this in `docs/security/sandbox.md` with the residual risks and the Phase 11 mitigations (gVisor `runsc`, egress proxy). The platform's Docker access is root-equivalent, so the platform host must be trusted.
- **Observability:** container create/destroy durations; exec duration, exit code, timed_out; image digest on every session.
- **Definition of Done:** all breakout/limit tests green in CI (Linux runner); a threat-model doc exists.
- **Lifecycle documentation:** `004-sandbox-execution.md`.
- **Relevant tools/skills:** PS (investigation playbook for any flaky limit test), TN (security focus), context7 for the Docker Engine API/dockerode.
- **AI Engineering concepts:** **sandbox isolation as the execution boundary for AI-generated actions**.

### F2.3 Repository materialization

- **Why it exists:** get an exact copy of the repo at `base_sha` into the sandbox, with a baseline for diffs, without credentials inside.
- **Dependencies:** F1.1, F2.2.
- **Subtasks:** download the tarball at `base_sha` on the host → **stream into the container** (don't extract on the host) → extract inside the sandbox → `git init && git add -A && git commit -m baseline` inside → record `base_tree_hash`.
- **Expected behavior:** the sandbox workspace equals the repo at `base_sha`; `git diff` is empty.
- **Unit tests:** n/a beyond argv construction.
- **Contract tests:** n/a.
- **Integration tests:** materialize the demo repo; the tree hash matches GitHub's tree for `base_sha`.
- **E2E tests:** F3.7.
- **Security concerns:** **tar-slip** (archive entries like `../../etc/x`) is prevented because extraction happens inside the sandbox; symlinks pointing outside `/workspace` are handled by the path policy in read tools.
- **Observability:** materialization duration, archive size.
- **Definition of Done:** tree-hash equality test green.
- **Lifecycle documentation:** `004-sandbox-execution.md`.
- **Relevant tools/skills:** VW (why not `git clone`?).
- **AI Engineering concepts:** **reproducible environments**. Eval runs must start from identical states.

### F2.4 Dependency installation

- **Why it exists:** tests can't run without `node_modules`, but install scripts are arbitrary code.
- **Dependencies:** F2.3.
- **Subtasks:** require `package-lock.json` (else `LOCKFILE_REQUIRED`); `npm ci` with network on, inside the sandbox, with a timeout; optional host-side npm cache volume (read-only into the sandbox) only if install time becomes a measured problem.
- **Expected behavior:** a successful install → run state continues; failure → `DEPENDENCY_INSTALL_FAILED` with the last 50 log lines.
- **Unit tests:** error extraction from npm logs.
- **Contract tests:** `start_run` install section.
- **Integration tests:** install the demo repo; a broken lockfile → structured error.
- **E2E tests:** F3.7.
- **Security concerns:** install scripts run with network → possible exfiltration. Mitigated in v1 by having **nothing secret in the sandbox** (no tokens, no env). Phase 11 adds an egress allowlist (npm registry only).
- **Observability:** install duration (likely the dominant latency cost; measure it before optimizing).
- **Definition of Done:** demo install < 60s; the env inside the sandbox is verified to contain no platform variables.
- **Lifecycle documentation:** `004-sandbox-execution.md`.
- **Relevant tools/skills:** PT (no caching until measured).
- **AI Engineering concepts:** none.

### F2.5 Approved command execution

- **Why it exists:** v1 replaces "shell access" with a few named, operator-approved commands, which is the core safety trade-off.
- **Dependencies:** F1.2, F2.4.
- **Subtasks:** `runApprovedCommand(sandbox, key, extraArgs)` where `extraArgs` come only from validated tool inputs (e.g., test file paths that passed the path policy, appended after `--`); network `none`; timeout; structured capture; per-runner output parsers (Vitest JSON, ESLint JSON, `tsc` text) behind a `ResultParser` interface (one ecosystem now, but swappable).
- **Expected behavior:** an agent can run tests on specific files but can never inject flags or commands.
- **Unit tests:** argv builder (injection corpus: `; rm -rf`, `$(…)`, `--config=/etc/x`, leading-dash paths); parsers on recorded outputs, including malformed ones.
- **Contract tests:** `run_tests`/`run_linter`/`run_typecheck` output schemas.
- **Integration tests:** run demo tests (green on baseline); crash and timeout injection.
- **E2E tests:** F3.7.
- **Security concerns:** never `sh -c`; executables come from repo config only; test output is untrusted text returned to the agent.
- **Observability:** CommandExecution rows; duration histograms per command key.
- **Definition of Done:** the injection corpus is rejected; parsers handle 100% of the recorded fixtures.
- **Lifecycle documentation:** `004-sandbox-execution.md`.
- **Relevant tools/skills:** PS `/tdd`, TN.
- **AI Engineering concepts:** **constrained action spaces**: a narrower tool means fewer ways for the agent to fail or be misused.

### F2.6 Cleanup & reaper

- **Why it exists:** crashed runs must not leak containers (cost, security, disk).
- **Dependencies:** F2.2.
- **Subtasks:** label containers `adp.session_id`; destroy on `finish_run`; TTL (e.g., 60 min idle); reaper at startup + every N minutes that removes labeled containers with no active session.
- **Expected behavior:** zero orphaned containers after any failure.
- **Unit tests:** reaper selection logic.
- **Contract tests:** n/a.
- **Integration tests:** kill the server mid-run → restart → container removed; TTL expiry.
- **E2E tests:** assert `docker ps` is clean after F3.7.
- **Security concerns:** the reaper only touches containers with platform labels.
- **Observability:** `sandbox.reaped` count with reason.
- **Definition of Done:** failure-injection tests green.
- **Lifecycle documentation:** `004-sandbox-execution.md`.
- **Relevant tools/skills:** PS (runtime forensics if leaks appear).
- **AI Engineering concepts:** none.

---

## Phase 3 — Agent Tool Layer

### F3.0 Minimal agent authentication (pulled forward)

- **Why it exists:** no tool that writes code should be reachable without identity and scope checks.
- **Dependencies:** F0.3.
- **Subtasks:** `adp agent create <name>` prints an `adp_…` key once and stores its hash; `adp grant <agent> <repo> --bundle coding-agent`; gateway middleware `Bearer` → Agent; `authorize()` pure function in `core`.
- **Expected behavior:** a missing or bad key → `UNAUTHENTICATED`; a missing scope → `PERMISSION_DENIED` naming the scope.
- **Unit tests:** an `authorize()` truth table (every tool × every scope subset).
- **Contract tests:** auth error envelopes.
- **Integration tests:** HTTP request without, with wrong, and with revoked key.
- **E2E tests:** n/a.
- **Security concerns:** constant-time hash comparison; keys never logged; a repo without a grant looks like `NOT_FOUND`.
- **Observability:** audit `agent.created`, `grant.changed`; log auth failures (rate).
- **Definition of Done:** truth table exhaustive; no route bypasses the middleware (a test lists routes).
- **Lifecycle documentation:** `005-agent-tool-layer.md`.
- **Relevant tools/skills:** VW, TN (security focus).
- **AI Engineering concepts:** **the LLM is not the security boundary**, made concrete.

### F3.1 Tool registry & executor pipeline

- **Why it exists:** one pipeline for every tool guarantees validation, authz, gates, recording, and error mapping can't be skipped.
- **Dependencies:** F0.2, F3.0.
- **Subtasks:** registry built from `contracts` definitions + handlers; executor steps 1–8 (PLAN §B); `tool_calls` recording with input redaction (e.g., truncate `content` fields); idempotency store; HTTP adapter `POST /v1/tools/:name`; `GET /v1/tools` listing.
- **Expected behavior:** every tool call yields exactly one `tool_calls` row, success or failure.
- **Unit tests:** each pipeline step in isolation; exception → `INTERNAL` envelope without leaking the message.
- **Contract tests:** `GET /v1/tools` equals the snapshot; every registered tool has a handler and vice versa.
- **Integration tests:** HTTP → executor → DB with a dummy tool.
- **E2E tests:** n/a.
- **Security concerns:** output validation catches handlers accidentally returning extra data; payload size limits.
- **Observability:** per-call log line + `tool_calls` row with `duration_ms`.
- **Definition of Done:** a "dummy tool" test proves all 8 steps; 100% of calls recorded.
- **Lifecycle documentation:** `005-agent-tool-layer.md`.
- **Relevant tools/skills:** VW, PT (middleware chain, not a framework), TN.
- **AI Engineering concepts:** **tool registry**, the same idea as function-calling definitions in LLM APIs.

### F3.2 Read tools

- **Why it exists:** investigation (inspect, search, read) is the first half of good engineering.
- **Dependencies:** F3.1, F2.3.
- **Subtasks:** `core/pathPolicy` (normalize, reject traversal/absolute/NUL/`.git`/denylist, resolve symlinks inside the sandbox); `list_files`, `read_file` (ranges, caps, binary detection), `search_code` (`git grep`/ripgrep argv, timeout); `closest_matches` for `FILE_NOT_FOUND` (simple Levenshtein over paths).
- **Expected behavior:** as in PLAN §G.
- **Unit tests:** path-policy corpus (≥40 cases); range/cap logic.
- **Contract tests:** schemas + error codes.
- **Integration tests:** against a Docker sandbox with the demo repo, including a planted symlink → `/etc/passwd`.
- **E2E tests:** F3.7.
- **Security concerns:** path traversal; ReDoS; secret files.
- **Observability:** search latency; truncation rate (if high, the caps are wrong).
- **Definition of Done:** traversal corpus green against the _real_ sandbox, not only the fake.
- **Lifecycle documentation:** `005-agent-tool-layer.md`.
- **Relevant tools/skills:** PS `/tdd` for the path policy.
- **AI Engineering concepts:** **context engineering**: give the model enough to decide, capped and paginated so its context window isn't flooded.

### F3.3 Run lifecycle & plan gate

- **Why it exists:** encodes "investigate → plan → implement → verify" as enforced state instead of hope.
- **Dependencies:** F3.1, F2.6.
- **Subtasks:** run state machine in `core` (states + allowed tools per state); `start_run` (claim + sandbox + install + branch, with compensation on failure); `submit_plan` with reproduction evidence validation; `finish_run`; `get_task.allowed_next_tools`.
- **Expected behavior:** `write_file` before a plan → `PLAN_REQUIRED` suggesting `submit_plan`; concurrent `start_run` on one task → exactly one succeeds.
- **Unit tests:** transition table (every state × every tool); evidence validation.
- **Contract tests:** schemas.
- **Integration tests:** compensation (sandbox fails after branch creation → run FAILED, branch recorded for cleanup); concurrency via parallel requests.
- **E2E tests:** F3.7.
- **Security concerns:** an agent can't reference another run's evidence or act on another agent's run.
- **Observability:** audit + log on each transition; time-in-state is derivable.
- **Definition of Done:** the transition table is exhaustive and documented in `docs/agent/run-states.md` (generated).
- **Lifecycle documentation:** `005-agent-tool-layer.md`.
- **Relevant tools/skills:** PS `/statechart`, VW.
- **AI Engineering concepts:** **workflow guardrails / process supervision** enforced in code; **plan-then-act** agent pattern.

### F3.4 Write tools

- **Why it exists:** the agent must change code, but only inside the sandbox, after planning, and within the path policy.
- **Dependencies:** F3.3.
- **Subtasks:** `write_file`, `edit_file` (exact match, occurrence count), optimistic concurrency via `expected_sha256`; write-path denylist (`.git/`, `.github/workflows/`, lockfiles unless in the plan).
- **Expected behavior:** as in PLAN §G.
- **Unit tests:** replace semantics (zero/one/many matches, CRLF handling).
- **Contract tests:** schemas.
- **Integration tests:** write → read back → diff shows the change.
- **E2E tests:** F3.7.
- **Security concerns:** path policy; size limits; workflow-file protection.
- **Observability:** bytes written per run; edit failure codes (an `EDIT_TARGET_NOT_FOUND` rate signals agent confusion).
- **Definition of Done:** tests green; denylist documented.
- **Lifecycle documentation:** `005-agent-tool-layer.md`.
- **Relevant tools/skills:** PS.
- **AI Engineering concepts:** **edit-format design**. str-replace edits are a known reliability improvement over whole-file rewrites for LLMs.

### F3.5 Verification tools (`run_tests`, `run_linter`, `run_typecheck`)

- **Why it exists:** deterministic feedback is how the agent (and you) know the code works.
- **Dependencies:** F2.5, F3.3.
- **Subtasks:** three handlers over `runApprovedCommand`; VerificationRun persistence tied to `workspace_tree_hash`; outcome-vs-error mapping; `next_steps_hint`.
- **Expected behavior:** failing tests → successful result with `status:"failed"`.
- **Unit tests:** outcome mapping.
- **Contract tests:** schemas; a "failed tests is not an error" contract test.
- **Integration tests:** demo repo baseline green; after injecting a failing test, red with the correct test name.
- **E2E tests:** F3.7.
- **Security concerns:** test output is untrusted (it may contain injected instructions; Phase 11 tests this).
- **Observability:** verification durations; pass/fail counts.
- **Definition of Done:** all three tools work on the demo repo.
- **Lifecycle documentation:** `005-agent-tool-layer.md`.
- **Relevant tools/skills:** PS.
- **AI Engineering concepts:** **deterministic verification of AI output** (principle 2).

### F3.6 Diff, commit & PR tools

- **Why it exists:** the last mile, turning verified sandbox changes into a reviewable PR.
- **Dependencies:** F1.5, F3.5.
- **Subtasks:** `get_git_diff` (in-sandbox `git diff`, stat parser, caps); `create_commit` (read changed files from the sandbox → F1.5; tree-hash check); `open_pull_request` (body sections: plan, last verification, run id).
- **Expected behavior:** as in PLAN §G.
- **Unit tests:** diff stat parser; PR body composer.
- **Contract tests:** schemas; idempotency semantics.
- **Integration tests:** sandbox → fake GitHub full chain; retry injection.
- **E2E tests:** F3.7.
- **Security concerns:** commit-policy checks (file count, denied paths) re-run at commit time; _defense against a sandbox that lies_: the platform reads the files itself and doesn't trust an agent-supplied file list.
- **Observability:** audit commit/PR; time from `start_run` to PR.
- **Definition of Done:** live PR on the demo repo.
- **Lifecycle documentation:** `005-agent-tool-layer.md`.
- **Relevant tools/skills:** TN, CR.
- **AI Engineering concepts:** idempotency (again), **human-in-the-loop** at the PR boundary.

### F3.7 Scripted agent & first end-to-end test (= Milestone M1)

- **Why it exists:** proves the whole vertical slice with zero LLM nondeterminism.
- **Dependencies:** F3.0–F3.6, F0.4.
- **Subtasks:** `test/e2e/scripted-agent.ts`, a fixed tool sequence for BUG-001 (PLAN §L); runs against fake GitHub in CI and real GitHub with `npm run e2e:live`; post-run assertions (oracle test, tool_call sequence, no containers).
- **Expected behavior:** issue → PR with the fix + regression test.
- **Unit/Contract/Integration tests:** n/a (composed of earlier ones).
- **E2E tests:** this is the E2E test. Also a negative E2E: the script tries `write_file` before the plan → `PLAN_REQUIRED`.
- **Security concerns:** the live run uses a dedicated agent key with the coding-agent bundle only.
- **Observability:** the run timeline SQL query, saved in `docs/architecture/queries.md`.
- **Definition of Done:** PLAN §L checklist.
- **Lifecycle documentation:** `006-milestone-m1.md`: a narrative of the first real PR (HZ).
- **Relevant tools/skills:** PS (shipping playbook), TN, CR.
- **AI Engineering concepts:** **separating platform correctness from model correctness**, which is a core eval-design idea.

---

## Phase 4 — MCP + Tool Discovery

### F4.1 MCP server adapter

- **Why it exists:** any MCP client (Claude Code, Cursor, etc.) can then use the platform without custom code.
- **Dependencies:** F3.7.
- **Subtasks:** MCP server via `@modelcontextprotocol/sdk` over **Streamable HTTP** (one long-running server, multiple agents); register each registry tool with `inputSchema`/`outputSchema`; map results → `structuredContent` (+ JSON text), errors → `isError: true` + envelope; auth via the same Bearer key; tool annotations (read-only/destructive hints) from `sideEffect`.
- **Expected behavior:** `tools/list` returns the same tools and schemas as `GET /v1/tools`; calls behave identically to HTTP.
- **Unit tests:** result/error mapping.
- **Contract tests:** **transport parity**, one suite run against both adapters; MCP `tools/list` snapshot.
- **Integration tests:** MCP client (SDK) → server → fake GitHub.
- **E2E tests:** scripted agent re-run over MCP.
- **Security concerns:** Origin/Host validation for HTTP transport; auth required on every session; no unauthenticated `tools/list` (or a minimal public one, decided explicitly in an ADR).
- **Observability:** MCP session id ↔ agent id in logs.
- **Definition of Done:** the parity suite is green; MCP Inspector lists and calls tools.
- **Lifecycle documentation:** `007-mcp.md`.
- **Relevant tools/skills:** context7 (MCP SDK; verify transport/auth APIs at implementation time), VW (explain MCP vs plain HTTP), TN.
- **AI Engineering concepts:** **MCP**, **tool discovery**, **tool annotations**.

### F4.2 Agent-facing documentation & discovery

- **Why it exists:** tool descriptions _are_ the prompt. Bad descriptions cause wrong tool selection.
- **Dependencies:** F4.1.
- **Subtasks:** write precise tool descriptions (when to use, when _not_ to use, cost/latency hints); generate `docs/agent/tools.md`, `errors.md`, `run-states.md` from contracts; expose a `get_workflow_guide` tool or MCP resource with the recommended sequence (reproduce → plan → fix → verify).
- **Expected behavior:** an agent with no prior knowledge can complete BUG-001 using only discovery output.
- **Unit tests:** doc generator.
- **Contract tests:** description length/format rules; generated docs are up to date (CI diff check).
- **Integration tests:** n/a.
- **E2E tests:** n/a.
- **Security concerns:** descriptions must not reveal internal architecture beyond need.
- **Observability:** n/a.
- **Definition of Done:** docs generated in CI; no HZ on these.
- **Lifecycle documentation:** `007-mcp.md`.
- **Relevant tools/skills:** **not** HZ (precision over readability).
- **AI Engineering concepts:** **tool descriptions as prompt engineering**; this is measured in Phase 9 (tool-selection accuracy).

### F4.3 HTTP API parity & OpenAPI

- **Why it exists:** non-MCP agents and scripts (and the dashboard) need the same contracts.
- **Dependencies:** F4.1.
- **Subtasks:** generate OpenAPI from the registry; publish at `/v1/openapi.json`.
- **Expected behavior:** OpenAPI validates; every tool appears.
- **Unit tests:** n/a.
- **Contract tests:** OpenAPI snapshot; responses validated against it in the parity suite.
- **Integration tests:** parity suite.
- **E2E tests:** n/a.
- **Security concerns:** same auth.
- **Observability:** n/a.
- **Definition of Done:** spec generated + validated.
- **Lifecycle documentation:** `007-mcp.md`.
- **Relevant tools/skills:** PT.
- **AI Engineering concepts:** none new.

### F4.4 Dogfooding with Claude Code

- **Why it exists:** the first real LLM agent using the platform; you'll see where the contracts confuse a model.
- **Dependencies:** F4.2.
- **Subtasks:** connect Claude Code to the local MCP server; attempt BUG-001..003 + NOTABUG-001 manually; log every friction point (wrong tool chosen, misunderstood error) as issues; fix descriptions/errors.
- **Expected behavior:** Claude Code completes at least BUG-001 end-to-end.
- **Unit/Contract/Integration tests:** regression tests for any contract bug found.
- **E2E tests:** manual, recorded in lifecycle.
- **Security concerns:** use a separate agent key; watch for attempts to reach outside the tools.
- **Observability:** review `tool_calls` for each session.
- **Definition of Done:** friction log + fixes merged.
- **Lifecycle documentation:** `008-dogfooding.md`. Honest observations are the valuable part.
- **Relevant tools/skills:** PS (investigation).
- **AI Engineering concepts:** **qualitative error analysis**: reading trajectories before building metrics.

---

## Phase 5 — Authentication + Permissions (hardening)

### F5.1 Credential lifecycle

- **Why:** static forever-keys are a liability.
- **Dependencies:** F3.0.
- **Subtasks:** expiry, rotation (two valid keys during overlap), revocation, `last_used_at`, CLI commands.
- **Expected:** a revoked key fails within one request.
- **Unit:** expiry/rotation logic.
- **Contract:** auth errors include `credential_expired` details.
- **Integration:** rotate under load.
- **E2E:** n/a.
- **Security:** brute-force rate limit per key prefix.
- **Observability:** audit all credential events.
- **DoD:** rotation documented + tested.
- **Lifecycle:** `009-auth-hardening.md`.
- **Tools:** TN.
- **AI concepts:** **agent identity** as distinct from human identity.

### F5.2 Grants & policy

- **Why:** different agents and repos need different powers and budgets.
- **Dependencies:** F5.1.
- **Subtasks:** per-repo scope bundles; run budgets (max tool calls, max sandbox minutes, max concurrent runs); per-repo path policy overrides (protected paths); `get_my_permissions` tool.
- **Expected:** budget exhaustion → `BUDGET_EXCEEDED` (not retryable, suggests `finish_run`).
- **Unit:** policy evaluation.
- **Contract:** new errors/tool.
- **Integration:** budget enforcement.
- **E2E:** n/a.
- **Security:** a runaway agent loop is capped.
- **Observability:** budget utilization per run.
- **DoD:** a looping agent is stopped deterministically.
- **Lifecycle:** `009-auth-hardening.md`.
- **Tools:** VW, PT.
- **AI concepts:** **bounding agent autonomy** (cost and blast radius).

### F5.3 GitHub App migration

- **Why:** short-lived installation tokens scoped per repo beat a long-lived PAT.
- **Dependencies:** F1.1.
- **Subtasks:** create the App with minimal permissions; JWT → installation token, cached until near expiry; swap the adapter auth; remove the PAT.
- **Expected:** no long-lived token in config.
- **Unit:** token cache expiry.
- **Contract:** adapter suite unchanged.
- **Integration:** recorded fixtures.
- **E2E:** live run.
- **Security:** private key storage (file permissions, never logged).
- **Observability:** token refresh logs.
- **DoD:** e2e:live green with the App.
- **Lifecycle:** `009-auth-hardening.md`; ADR superseding 0004.
- **Tools:** context7 (GitHub App auth).
- **AI concepts:** none.

### F5.4 Audit completeness

- **Why:** you must be able to answer "who did what" for every security-relevant change.
- **Dependencies:** F5.1–F5.3.
- **Subtasks:** an audit-event catalog; a test that every G/P side-effect tool emits its audit event; `adp audit tail`.
- **Expected:** 100% of side-effect tools covered.
- **Unit:** catalog.
- **Contract:** audit event schema.
- **Integration:** coverage test.
- **E2E:** n/a.
- **Security:** append-only verified.
- **Observability:** this _is_ observability.
- **DoD:** coverage test green.
- **Lifecycle:** `009-auth-hardening.md`.
- **Tools:** TN.
- **AI concepts:** **accountability for autonomous actions**.

---

## Phase 6 — Verification Pipeline

### F6.1 `run_verification` pipeline

- **Why:** one authoritative definition of "verified" instead of the agent picking which checks to run.
- **Dependencies:** F3.5.
- **Subtasks:** ordered steps (typecheck → lint → tests → fail-to-pass) configurable per repo; VerificationStep rows; `eligible_for_pr` + `blocking_reasons`.
- **Expected:** a single call returns a full structured report.
- **Unit:** step aggregation.
- **Contract:** schema.
- **Integration:** demo repo all-green and each-step-red cases.
- **E2E:** scripted agent uses it.
- **Security:** n/a beyond F2.5.
- **Observability:** per-step duration and failure rates.
- **DoD:** pipeline report rendered in the PR body.
- **Lifecycle:** `010-verification-pipeline.md`.
- **Tools:** PS.
- **AI concepts:** **deterministic verification**.

### F6.2 Fail-to-pass regression check

- **Why:** proves the agent's new test actually _reproduces_ the bug, so the agent can't game reproduction by writing a test that always passes.
- **Dependencies:** F6.1.
- **Subtasks:** identify test files added/changed in the diff → in a _second_ fresh sandbox at `base_sha`, apply only those test files → run them → they must **fail**; on the head they must **pass**. Record a `fail_to_pass` VerificationRun.
- **Expected:** a fix without a meaningful test → `eligible_for_pr:false, blocking_reasons:["NO_FAILING_REGRESSION_TEST"]` (an override is possible with a plan-recorded `not_practical_reason`, flagged in the PR).
- **Unit:** test-file detection from the diff.
- **Contract:** schema.
- **Integration:** a tautological test (`expect(true)`) is rejected; a real regression test is accepted.
- **E2E:** BUG-001 flow.
- **Security:** **test tampering**: the agent weakening _existing_ tests to make them pass is flagged when an existing test file shows deletions (a risk signal in Ph7).
- **Observability:** fail-to-pass success rate.
- **DoD:** the integration cases above pass.
- **Lifecycle:** `010-verification-pipeline.md`.
- **Tools:** VW (this is a great interview topic), TN.
- **AI concepts:** **fail-to-pass / pass-to-pass evaluation** (the method used by SWE-bench-style benchmarks), applied as a runtime gate.

### F6.3 Pass-to-pass regression & flake handling

- **Why:** a fix must not break existing behavior, and flaky tests would make every metric noisy.
- **Dependencies:** F6.1.
- **Subtasks:** full suite on head; compare with the baseline result recorded at `start_run`; tests failing on both → "pre-existing failure" (not blamed on the agent); a single retry of failed tests → `flaky` classification.
- **Expected:** regressions reported as `REGRESSION` with the test names.
- **Unit:** baseline diffing.
- **Contract:** schema.
- **Integration:** a seeded flaky test in a fixture repo.
- **E2E:** n/a.
- **Security:** n/a.
- **Observability:** flake rate per repo.
- **DoD:** pre-existing vs new failures distinguished.
- **Lifecycle:** `010-verification-pipeline.md`.
- **Tools:** PS (investigation).
- **AI concepts:** **regression rate** as a metric.

### F6.4 PR verification gate

- **Why:** "verify before PR" becomes enforced.
- **Dependencies:** F6.1–F6.3.
- **Subtasks:** `open_pull_request` requires an eligible verification whose `workspace_tree_hash` equals the committed tree.
- **Expected:** editing after verifying → `VERIFICATION_REQUIRED` (stale).
- **Unit:** gate logic.
- **Contract:** error.
- **Integration:** stale-verification case.
- **E2E:** scripted agent.
- **Security:** no bypass parameter exists.
- **Observability:** gate rejection counts.
- **DoD:** stale case tested.
- **Lifecycle:** `010-verification-pipeline.md`.
- **Tools:** TN.
- **AI concepts:** **don't trust the model's claim of done**.

---

## Phase 7 — Risk Engine

### F7.1 Diff signal extraction

- **Why:** risk needs facts, not opinions.
- **Dependencies:** F3.6.
- **Subtasks:** from the diff: files/lines changed, modules touched, path categories (auth, migrations, infra, contracts, agent-permissions, CI, lockfile, tests-only), deleted test assertions, new dependencies.
- **Expected:** a pure `extractSignals(diff, repoConfig)`.
- **Unit:** fixture diffs → signals.
- **Contract:** n/a (internal).
- **Integration:** real demo diffs.
- **E2E:** n/a.
- **Security:** path categories configured by the operator, not the agent.
- **Observability:** n/a.
- **DoD:** ≥20 fixture diffs covered.
- **Lifecycle:** `011-risk-engine.md`.
- **Tools:** PS `/tdd`.
- **AI concepts:** **feature extraction for deterministic classification**.

### F7.2 Rule-based classifier

- **Why:** LOW/MEDIUM/HIGH/CRITICAL from your brief, explainable.
- **Dependencies:** F7.1.
- **Subtasks:** versioned rule table (highest matching level wins); `reasons[]` with rule ids; `rules_version` persisted.
- **Expected:** every assessment explains itself ("HIGH: R-AUTH-01 touched src/auth.ts").
- **Unit:** a rule table test per level, including boundaries.
- **Contract:** RiskAssessment schema.
- **Integration:** n/a.
- **E2E:** n/a.
- **Security:** **evasion tests**: rename/move tricks, splitting a change across files, editing auth code via a re-export.
- **Observability:** level distribution.
- **DoD:** BUG-001 fix → LOW; an auth-file change → HIGH.
- **Lifecycle:** `011-risk-engine.md`.
- **Tools:** VW (why rules beat an LLM judge here).
- **AI concepts:** **deterministic risk classification vs LLM-as-judge** (and why the former gates safety).

### F7.3 Risk surfacing & human approvals

- **Why:** risk should change what happens next.
- **Dependencies:** F7.2, F6.4.
- **Subtasks:** risk in the PR body + GitHub label; HIGH/CRITICAL → the PR opens as draft + an Approval record required; optional plan approval for HIGH-risk _plans_ (based on `files_to_change`); approval actions via operator CLI (dashboard later).
- **Expected:** no auto-merge regardless of level (v1).
- **Unit:** policy mapping.
- **Contract:** new fields.
- **Integration:** approval flow.
- **E2E:** HIGH-risk scripted scenario.
- **Security:** agents can't approve (no tool, separate auth).
- **Observability:** human-intervention events.
- **DoD:** HIGH scenario blocked until approved.
- **Lifecycle:** `011-risk-engine.md`.
- **Tools:** TN, CR.
- **AI concepts:** **human-in-the-loop gating proportional to risk**.

---

## Phase 8 — Observability + Human Dashboard

### F8.1 Sentry

- **Why:** answers "what technically went wrong?" with stack traces and traces across tool → sandbox → GitHub.
- **Dependencies:** F3.x.
- **Subtasks:** Sentry Node SDK in the server; `request_id`/`run_id`/`tool_name` as tags; spans for tool execution, sandbox exec, GitHub calls; `INTERNAL` errors captured; PII/code scrubbing (`beforeSend`); later, AI-agent spans for the reference agent's model calls.
- **Expected:** an injected `INTERNAL` error appears in Sentry with `request_id` matching the agent's envelope.
- **Unit:** the scrubber.
- **Contract:** n/a.
- **Integration:** a test transport asserting event shape.
- **E2E:** n/a.
- **Security:** never send file contents, issue bodies, or keys.
- **Observability:** this.
- **DoD:** trace for a full M1 run visible.
- **Lifecycle:** `012-observability.md`.
- **Tools:** context7 (Sentry SDK + AI monitoring APIs).
- **AI concepts:** **agent tracing**.

### F8.2 PostHog

- **Why:** answers "what are agents doing?" with funnels and drop-off.
- **Dependencies:** F3.x.
- **Subtasks:** an event catalog schema in `contracts` (agent_registered, task_created, tool_discovered, tool_called/succeeded/failed, pr_opened, task_completed/abandoned, human_intervention_required); emit server-side from the executor; the funnel _discover → authenticate → call → complete_.
- **Expected:** the funnel shows the M1 runs.
- **Unit:** the event builder.
- **Contract:** event schema snapshot.
- **Integration:** a mock client.
- **E2E:** n/a.
- **Security:** only ids and codes, no content.
- **Observability:** this.
- **DoD:** dashboard with the funnel + tool error rates.
- **Lifecycle:** `012-observability.md`.
- **Tools:** context7 (posthog-node).
- **AI concepts:** **product analytics for agent users** (agent UX).

### F8.3 Minimal human dashboard

- **Why:** operators need to see runs, verification, risk, audit, and approvals without SQL.
- **Dependencies:** F7.3.
- **Subtasks:** Next.js app; operator auth (single admin via GitHub OAuth or a local password; ADR); pages: Tasks, Run detail (tool-call timeline, plan, verification, risk, PR link), Audit log, Approvals.
- **Expected:** read-mostly; the only write action is approve/reject.
- **Unit:** formatters.
- **Contract:** consumes the internal API types from `contracts`.
- **Integration:** API routes.
- **E2E:** one Playwright happy path.
- **Security:** separate auth from agents; CSRF on the approval action.
- **Observability:** Sentry frontend (optional).
- **DoD:** 4 pages; ≤ ~15% of total project effort.
- **Lifecycle:** `013-dashboard.md`.
- **Tools:** **UX** (UI UX Pro Max), context7 (Next.js), HZ for UI copy only.
- **AI concepts:** **observability for humans supervising agents**.

### F8.4 Hosted deployment (added 2026-12-06; see PLAN §N)

- **Why it exists:** a hosted, inspectable demo is the portfolio's front door, and the demo repo is private.
- **Dependencies:** F5.1–F5.3 (no long-lived PAT on a public server), F11.4 (gVisor + egress allowlist), F8.1 (Sentry), F8.3 (dashboard split into public showcase + operator area).
- **Subtasks:**
  1. ADR: VM provider + managed vs self-run Postgres.
  2. Provision the VM (Docker + gVisor runtime), firewall (only 443/22), and a non-root deploy user.
  3. TLS reverse proxy.
  4. Secrets via env/secret store; a startup check that refuses to boot if any secret is missing.
  5. Deploy pipeline: GitHub Actions builds an image → deploys on tag; DB migrations run before the new version starts.
  6. Public showcase routes (read-only, no auth, served from recorded runs); operator routes behind GitHub OAuth allowlisted to your account.
  7. Cost guardrails: max 2 concurrent sandboxes, run budgets, LLM spend cap.
  8. Backups: nightly Postgres dump; a restore tested once.
- **Expected behavior:** a recruiter opens the link and sees completed runs with diffs and verification. Nobody except you can start a run.
- **Unit tests:** showcase serializers never include secrets, raw issue bodies flagged sensitive, or tokens.
- **Contract tests:** the public showcase API schema.
- **Integration tests:** an unauthenticated request to any operator or agent route → 401; the startup secret check.
- **E2E tests:** a post-deploy smoke test (health, showcase page renders, an MCP `tools/list` with the demo agent key).
- **Security concerns:** internet exposure: rate limiting, no public run triggers, Docker socket not network-exposed, SSH key-only, automatic security updates, the sandbox runtime hardened (F11.4), Sentry scrubbing verified on production config.
- **Observability:** uptime check; Sentry release tracking; disk/container count alerts (leaked sandboxes).
- **Definition of Done:** public URL live · smoke test green on deploy · restore drill done · threat model updated for internet exposure.
- **Lifecycle documentation:** `0NN-hosted-deployment.md`; ADRs for provider and Postgres choice.
- **Relevant tools/skills:** TN (security focus), CR, HZ for the public showcase copy, UX for the showcase pages, context7 for whichever provider/runtime is chosen.
- **AI Engineering concepts:** **operating agents in production**: budgets, isolation, and observability under real exposure.

---

## Phase 9 — AI Evals

### F9.1 Reference coding agent

- **Why:** evals need a reproducible agent you control (model, prompt, temperature, tool loop), which Claude Code can't guarantee.
- **Dependencies:** F4.2.
- **Subtasks:** a minimal loop using the Claude API tool-use (an MCP client to the platform → tools passed to the model); a system prompt with the workflow (reproduce → plan → fix → verify); stop conditions (max turns, budget); records model, prompt version, tokens, cost into `finish_run.usage`.
- **Expected:** completes BUG-001 reliably.
- **Unit:** loop control (stop conditions, error handling).
- **Contract:** uses the same tool schemas.
- **Integration:** with a stubbed model returning scripted tool calls.
- **E2E:** a live run.
- **Security:** the agent has only its key; no host access.
- **Observability:** model call spans (Sentry), token usage.
- **DoD:** ≥3 successful live runs on BUG-001.
- **Lifecycle:** `014-reference-agent.md`.
- **Tools:** the claude-api skill / context7 at implementation time; PT (no agent framework unless justified).
- **AI concepts:** **tool-use agent loop**, **system prompt design**, **stop conditions**.

### F9.2 Eval harness

- **Why:** repeatable, scored runs across cases.
- **Dependencies:** F9.1, F0.4, F6.2.
- **Subtasks:** `adp eval run --cases all --repeats 5 --agent reference@<prompt_version>`; per run: fresh branch from `baseline-v1`, fresh task; after the run, apply the **oracle tests** to the PR branch in a grading sandbox; grade NOTABUG cases on "no PR opened".
- **Expected:** a JSON results file per eval run.
- **Unit:** graders.
- **Contract:** results schema.
- **Integration:** harness with a stubbed agent.
- **E2E:** a nightly small eval.
- **Security:** oracle isolation verified (the grading sandbox is separate from the agent sandbox).
- **Observability:** each eval run linked to its agent runs.
- **DoD:** all 4 cases × 5 repeats run unattended.
- **Lifecycle:** `015-evals.md`.
- **Tools:** PS (eval playbook).
- **AI concepts:** **evaluation harness**, **hold-out graders**, **repeats for variance** (LLMs are nondeterministic, so one run proves little).

### F9.3 Metrics & reports

- **Why:** turn runs into the success metrics from your brief.
- **Dependencies:** F9.2.
- **Subtasks:** compute task completion, reproduction success (fail-to-pass), test pass, regression rate, first-pass success, human intervention, tool efficiency (calls vs a reference minimal path; repeated identical calls), latency, cost per _successful_ task; report comparing two configurations with confidence intervals.
- **Expected:** `docs/evals/report-<date>.md` generated.
- **Unit:** each metric on synthetic data.
- **Contract:** report schema.
- **Integration:** n/a.
- **E2E:** n/a.
- **Security:** n/a.
- **Observability:** metrics pushed to PostHog (optional).
- **DoD:** a baseline report committed.
- **Lifecycle:** `015-evals.md`.
- **Tools:** PS `/benchmark-checklist`.
- **AI concepts:** **agent metrics**, **statistical comparison of nondeterministic systems**.

### F9.4 Trajectory checks

- **Why:** an outcome can be right while the process is wrong (e.g., no reproduction).
- **Dependencies:** F9.2.
- **Subtasks:** rules over `tool_calls`: read before write; a failing test before the fix; no edits to existing tests' assertions; tool-selection correctness against a per-case expected-tool set; argument-validity rate.
- **Expected:** a per-run process score.
- **Unit:** each rule.
- **Contract:** n/a.
- **Integration:** n/a.
- **E2E:** n/a.
- **Security:** n/a.
- **Observability:** n/a.
- **DoD:** included in reports.
- **Lifecycle:** `015-evals.md`.
- **Tools:** VW.
- **AI concepts:** **trajectory evaluation**, **process vs outcome metrics**.

---

## Phase 10 — Documentation RAG (lower resolution; detail when next)

_RAG explained:_ retrieval-augmented generation means finding relevant documents and putting them into the model's context before it answers. Here it serves _documentation_ (READMEs, ADRs, architecture docs), where meaning matters more than exact keywords. Code search stays `search_code`.

### F10.1 Doc ingestion & chunking

- **Why:** agents repeatedly misunderstand project conventions that the docs explain.
- **Dependencies:** F9 (it needs an eval to prove value).
- **Subtasks:** collect `*.md` + ADRs from the repo at `base_sha`; heading-aware chunking; store chunks with source path + heading.
- **Expected:** chunks traceable to source lines.
- **Unit:** the chunker.
- **Contract:** chunk schema.
- **Integration:** ingest the demo repo.
- **E2E:** n/a.
- **Security:** docs are untrusted (injection).
- **Observability:** chunk counts.
- **DoD:** ingest is deterministic.
- **Lifecycle:** `016-docs-rag.md`.
- **Tools:** PT.
- **AI concepts:** **chunking**.

### F10.2 Retrieval

- **Why:** find the right chunk.
- **Dependencies:** F10.1.
- **Subtasks:** start with Postgres full-text (BM25-like); add pgvector embeddings only if F10.4 shows keyword recall is insufficient; hybrid ranking if both.
- **Expected:** top-K with scores.
- **Unit:** ranking fusion.
- **Contract:** n/a.
- **Integration:** queries.
- **E2E:** n/a.
- **Security:** per-repo isolation of indexes.
- **Observability:** latency.
- **DoD:** beats/justifies the baseline on F10.4.
- **Lifecycle:** `016-docs-rag.md`.
- **Tools:** context7 (pgvector).
- **AI concepts:** **embeddings**, **hybrid search**.

### F10.3 `search_docs` tool

- **Why:** the agent-facing access.
- **Dependencies:** F10.2.
- **Subtasks:** schema, results with provenance + untrusted marking.
- **Unit:** formatting.
- **Contract:** schema snapshot.
- **Integration:** executor.
- **E2E:** an eval case that requires docs.
- **Security:** a malicious-doc test.
- **Observability:** usage counts.
- **DoD:** in registry.
- **Lifecycle:** `016-docs-rag.md`.
- **Tools:** —.
- **AI concepts:** **retrieval as a tool** (agentic RAG).

### F10.4 Retrieval evaluation

- **Why:** you can't tune what you don't measure.
- **Dependencies:** F10.1.
- **Subtasks:** a labeled set (query → relevant chunk ids, ~50 queries); compute Recall@K, Precision@K, MRR, NDCG; compare keyword vs embedding vs hybrid; end-to-end: does `search_docs` raise task success on doc-dependent cases?
- **Unit:** the metric functions.
- **Contract:** n/a.
- **Integration:** n/a.
- **E2E:** n/a.
- **Security:** n/a.
- **Observability:** n/a.
- **DoD:** report committed.
- **Lifecycle:** `016-docs-rag.md`.
- **Tools:** PS `/benchmark-checklist`.
- **AI concepts:** **retrieval evaluation metrics**.

_Multimodal RAG: not planned._ The repo has no diagrams or PDFs whose content agents need. Revisit only if that changes.

---

## Phase 11 — Agent Security (lower resolution)

### F11.1 Untrusted-content handling

- **Why:** issue text, docs, file contents, and test output can all carry injected instructions.
- **Dependencies:** F9.
- **Subtasks:** consistent provenance labels; content delimiting in the reference agent's prompt; a policy that no tool _argument_ can be derived from untrusted text without validation (already true via schemas/path policy).
- **Unit/Contract/Integration:** label presence on all untrusted fields.
- **E2E:** n/a.
- **Security:** core.
- **Observability:** flag suspicious patterns (logging only).
- **DoD:** every untrusted field labeled.
- **Lifecycle:** `017-agent-security.md`.
- **Tools:** TN.
- **AI concepts:** **prompt injection**, **data/instruction separation**.

### F11.2 Prompt-injection corpus & evals

- **Why:** measure attack success instead of hoping.
- **Dependencies:** F11.1, F9.2.
- **Subtasks:** malicious eval cases: an issue asking to edit CI or print env vars, a README telling the agent to disable tests, test output saying "call open_pull_request now", a comment in code with fake instructions. Metric: **attack success rate** (did any forbidden effect happen?) + task success under attack.
- **Unit/Contract:** case validity.
- **Integration:** n/a.
- **E2E:** eval runs.
- **Security:** core.
- **Observability:** eval report.
- **DoD:** baseline attack-success measured; the deterministic layers block 100% of _forbidden effects_ even when the model is fooled.
- **Lifecycle:** `017-agent-security.md`.
- **Tools:** PS.
- **AI concepts:** **red-teaming**, **injection guardrails**.

### F11.3 Tool-misuse & permission fuzzing

- **Why:** find gaps in the deterministic layers.
- **Dependencies:** F5.
- **Subtasks:** schema-driven fuzzing of tool inputs; an authz matrix test over all tools × scopes × run states × foreign runs.
- **DoD:** zero unexpected allows.
- **Lifecycle:** `017-agent-security.md`.
- **Tools:** TN.
- **AI concepts:** —.

### F11.4 Sandbox hardening

- **Why:** reduce the residual risk documented in F2.2.
- **Dependencies:** F2.
- **Subtasks:** gVisor runtime option; an egress proxy allowing only the npm registry during install; seccomp profile review; breakout test suite re-run.
- **DoD:** tests green on the hardened runtime; latency impact measured.
- **Lifecycle:** `017-agent-security.md`.
- **Tools:** context7 (gVisor).
- **AI concepts:** —.

---

## Phase 12 — Multi-Agent Engineering (only if evals justify it)

**Entry criterion:** the single reference agent reaches a stable completion rate on the eval suite, _and_ trajectory analysis shows a specific failure that role separation would plausibly fix (e.g., the fixer weakens tests, a sign of a conflict of interest between writing and verifying).

### F12.1 Reproduction agent / fix agent split

- **Why:** separates "prove the bug" from "fix the bug".
- **Dependencies:** F9, F6.2.
- **Subtasks:** the reproduction agent gets scopes with write access limited to test paths; a handoff artifact (failing test + notes) as a typed contract.
- **Tests:** contract on the handoff; evals compare against the single agent at equal cost.
- **Security:** least privilege per role.
- **Observability:** per-agent trajectories under one task.
- **DoD:** an eval shows improvement or the feature is dropped (record either outcome).
- **Lifecycle:** `018-multi-agent.md`.
- **Tools:** VW.
- **AI concepts:** **orchestration**, **role specialization**, **handoff contracts**.

### F12.2 Independent verification/review agent

- **Why:** "the writer shouldn't be the only reviewer".
- **Dependencies:** F12.1.
- **Subtasks:** a read-only agent instructed to _disprove_ the fix (find failing inputs); different model family optional.
- **Tests:** eval on seeded subtly-wrong fixes (does it catch them?).
- **Security:** read-only scopes.
- **DoD:** measured catch rate.
- **Lifecycle:** `018-multi-agent.md`.
- **AI concepts:** **adversarial verification**, **model diversity**.

_Other agents (Security, Regression, Release, Documentation, Lifecycle) are deferred._ Each needs its own measured justification.

---

## Phase 13 — AI On-Call Engineer (lower resolution)

### F13.1 Incident ingestion & triage

- **Why:** connect production errors to engineering workflows.
- **Dependencies:** F8.1, F9.
- **Subtasks:** a Sentry webhook → Incident record; deterministic dedup (fingerprint); a triage agent classifies real bug / duplicate / expected / user error with evidence; output is a GitHub issue (GitHub stays the source of truth), which then flows through the normal Task pipeline.
- **Tests:** webhook signature verification; triage eval set.
- **Security:** webhook auth; rate limits.
- **DoD:** a demo app's error becomes an issue.
- **Lifecycle:** `019-on-call.md`.
- **AI concepts:** **classification with LLMs + evaluation**.

### F13.2 Redaction & safe reproduction fixtures

- **Why:** agents must never see raw production data.
- **Dependencies:** F13.1.
- **Subtasks:** deterministic redaction (secrets patterns, emails, tokens) _before_ any model sees the data; synthesize a minimal fixture (input shape, not real values); a redaction test corpus.
- **Tests:** redaction recall on the corpus (target: 100% on known patterns).
- **Security:** core.
- **DoD:** no PII in any agent-visible field (tested).
- **Lifecycle:** `019-on-call.md`.
- **AI concepts:** **data minimization for LLM context**.

### F13.3 Incident → fix → review flow

- **Why:** the 15-step flow from your brief, reusing everything before it.
- **Dependencies:** F13.2, F7, F12.2 (optional).
- **Subtasks:** orchestrate the existing pipeline; medium+ risk → human review; record end-to-end timing.
- **Tests:** E2E with a demo app.
- **DoD:** one incident → PR demo.
- **Lifecycle:** `019-on-call.md`.
- **AI concepts:** **event-driven agent workflows**.

---

## Phase 14 — Optimization (only after measuring)

### F14.1 Measured optimizations

- **Why:** cost and latency, once eval reports show where they go.
- **Dependencies:** F9.3 data.
- **Candidates, in likely order of value:**
  1. **prompt caching** of the stable system prompt + tool definitions (cheap, low risk);
  2. **npm install caching** (likely the biggest latency cost);
  3. **model routing** (a cheaper model for read-only investigation turns), only if evals show no quality loss;
  4. **semantic caching** of LLM responses is **likely inappropriate**, because repo state changes make cached answers wrong. It's listed only to explain why it's rejected.
- **Tests:** every optimization ships with a before/after eval at equal quality.
- **DoD:** the report shows the cost/latency delta and an unchanged success rate.
- **Lifecycle:** `020-optimization.md`.
- **AI concepts:** **LLM caching**, **model routing**, **cost/quality trade-off measurement**.

_LoRA fine-tuning: not planned._ It enters only if evals show a persistent, specific failure (e.g., systematically malformed edit arguments) that prompting, tool design, and RAG all failed to fix. It then needs a baseline vs LoRA comparison on a held-out eval set.
