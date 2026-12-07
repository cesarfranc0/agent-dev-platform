# Agent-First Developer Platform: v1 Plan

Status: **APPROVED 2026-12-06** with the decisions in [§M](#m-decisions-2026-12-06). Changes after this point go through ADRs in `docs/adr/`.
Companion file: [ROADMAP.md](./ROADMAP.md) (Section E, the full feature roadmap).

## Contents

0. [Concepts primer](#0-concepts-primer)

- [Changes I recommend to your brief](#changes-i-recommend-to-your-brief)
- A. [Project definition](#a-project-definition)
- B. [v1 architecture](#b-v1-architecture)
- C. [Core data model](#c-core-data-model)
- D. [Repository structure](#d-repository-structure)
- E. Feature roadmap: see [ROADMAP.md](./ROADMAP.md)
- F. [Testing matrix](#f-testing-matrix)
- G. [Agent tool registry v1](#g-agent-tool-registry-v1)
- H. [Permissions model](#h-permissions-model)
- I. [Structured error model](#i-structured-error-model)
- J. [Development workflow](#j-development-workflow)
- K. [Lifecycle documentation system](#k-lifecycle-documentation-system)
- L. [First milestone](#l-first-milestone)
- M. [Decisions (2026-12-06)](#m-decisions-2026-12-06)
- N. [Hosted deployment](#n-hosted-deployment)
- O. [Pacing at 1–2 hours/week](#o-pacing-at-12-hoursweek)

---

## 0. Concepts primer

Each concept below gets a plain-English definition and the reason this project needs it. Later sections use these terms without explaining them again.

| Concept                          | What it means                                                                                                                                                                                                              | Why this project needs it                                                                                                                                                 |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Tool**                         | A function an LLM agent can call. The agent sends a tool name plus JSON arguments, and the platform runs it and sends back JSON.                                                                                           | Tools are the whole product surface. An agent can only do what a tool lets it do.                                                                                         |
| **Tool schema**                  | A JSON Schema that describes exactly which arguments a tool accepts and what it returns. Example: `read_file` needs a string `path` and returns `{ content, total_lines }`.                                                | Agents decide how to call tools by reading these schemas. If a schema is vague, agents send bad arguments. If it changes silently, agents break.                          |
| **MCP (Model Context Protocol)** | An open standard for publishing tools to AI agents. A client such as Claude Code connects to an MCP server, asks `tools/list` ("what can you do?"), then sends `tools/call`. It works like a USB standard for agent tools. | It lets any MCP-capable agent use the platform without custom integration code. It is the main "agent-first" interface.                                                   |
| **Structured error**             | An error returned as typed JSON (`error_code`, `retryable`, `suggested_next_actions`) instead of a sentence.                                                                                                               | An LLM recovers much better from `{"code":"FILE_NOT_FOUND","suggested_next_actions":[{"tool":"list_files"}]}` than from "Error". It also makes errors countable in evals. |
| **Sandbox**                      | An isolated, throwaway environment (here, a locked-down Docker container) where untrusted code runs. It cannot see the host's files, secrets, or (usually) the network.                                                    | Running `npm install` or `npm test` executes arbitrary code from the repository. That must never happen on the platform host.                                             |
| **Scope / permission**           | A named capability such as `repo:write`, granted to one agent for one repository and checked in code before every tool call.                                                                                               | "The LLM is never the security boundary." Even a fully manipulated agent can only do what its scopes allow.                                                               |
| **Idempotency**                  | Calling the same operation twice has the same effect as calling it once.                                                                                                                                                   | Agents retry, often after a timeout where the first call actually succeeded. Without idempotency, one retry of `open_pull_request` creates two PRs.                       |
| **State machine**                | A fixed list of states (`INVESTIGATING → PLANNED → IMPLEMENTING …`) plus the allowed transitions between them, enforced in code.                                                                                           | It is how "plan before editing" and "verify before PR" become rules the platform enforces, not suggestions in a prompt.                                                   |
| **Observability**                | Being able to answer "what happened and why?" from logs, traces, metrics, and events, without adding new code afterwards.                                                                                                  | Agent runs are long, multi-step, and nondeterministic. If you can't see every tool call, you can't debug or evaluate the agent.                                           |
| **Evaluation (evals)**           | Repeatable benchmarks that run an agent on known tasks and score the results with fixed metrics.                                                                                                                           | It is the only honest way to say "the agent got better" or "this prompt change helped". Without it, AI work is guesswork.                                                 |
| **Risk classification**          | Deterministic rules that label a code change LOW/MEDIUM/HIGH/CRITICAL based on facts such as which files changed and how many lines.                                                                                       | It decides how much human scrutiny a PR needs. It must be rules, not an LLM's opinion of its own work.                                                                    |
| **Agent orchestration**          | Code that coordinates several agents (who runs when, what each one sees, how results combine).                                                                                                                             | Not needed in v1. It is listed only so you can recognize when it becomes justified (Phase 12).                                                                            |

---

## Changes I recommend to your brief

I kept your architecture and phase order. I'm proposing these targeted changes, each for a concrete technical reason:

1. **Minimal agent auth moves into Phase 3, not Phase 5.** Tools that can write code should never exist without authentication, even locally. Phase 3 adds a static API key plus a scope check in the gateway (about 100 lines). Phase 5 becomes hardening: credential lifecycle, per-repo grants, GitHub App.
2. **Structured logging and correlation IDs start in Phase 0.** Sentry and PostHog stay in Phase 8, but every request gets a `request_id` and every run gets a `run_id` in logs from day one. The `tool_calls` table (Phase 3) is itself observability. Adding this later means re-touching every module.
3. **A failing test is a _result_, not an _error_.** In your example, `TEST_FAILURE` comes back as an error. I recommend that `run_tests` _succeed_ and return `{ status: "failed", failed_tests: [...] }`. An error means "the tool couldn't do its job" (sandbox died, timeout, bad path). This matters a lot for agents: a reproduction step _expects_ tests to fail. Section I covers this.
4. **The sandbox never holds GitHub write credentials.** The agent edits files inside the sandbox. `create_commit` then reads the changed files out of the sandbox and creates the commit **through the GitHub API from the platform**. If code running inside the sandbox is malicious, it still can't push anywhere.
5. **Workflow rules are enforced by a state machine.** `write_file` returns `PLAN_REQUIRED` until a plan exists, and `open_pull_request` returns `VERIFICATION_REQUIRED` until verification passes on the current code. "Reproduce before fixing" is partly enforced the same way, and Phase 6 checks it with a deterministic fail-to-pass test (explained there).
6. **A scripted (non-LLM) agent comes before the LLM agent.** The first end-to-end test is a fixed script that calls tools in order. This proves the _platform_ works without LLM randomness. In Phase 4 you drive the platform with Claude Code over MCP. Phase 9 adds a small reference LLM agent for repeatable evals.
7. **The human dashboard waits until Phase 8.** Before that, the same information comes from SQL queries and logs. This keeps frontend work from growing early.
8. **Docker is a reasonable sandbox, not a perfect one.** Containers share the host kernel. Plain Docker is accepted _during local development_ with your own demo repositories, and the threat model says so explicitly. Because the platform will be hosted (§N), the gVisor/egress hardening (F11.4) becomes a **prerequisite for going online**, not a late phase. Being able to explain this trade-off is worth more in an interview than claiming perfect isolation.

---

## A. Project definition

### Problem

Today's developer platforms, GitHub included, were designed for humans clicking through UIs. AI coding agents can use them, but they work around interfaces that weren't built for them:

- **Unscoped power.** An agent usually gets a personal access token that can do anything the human can, including merging, deleting, and changing settings.
- **Unsafe execution.** To run tests, agents typically run arbitrary repository code on a developer laptop or CI machine that holds real credentials.
- **Unstructured feedback.** Failures come back as long logs or vague messages that the model has to interpret.
- **No enforced process.** Nothing stops an agent from editing code before understanding the bug, or opening a PR with failing tests.
- **No measurement.** Nobody can say how often the agent succeeds, what each success costs, or where it wastes effort.

### Proposed solution

A platform that sits **on top of GitHub** and gives coding agents a narrow, typed, permissioned toolset for one job: **turning a GitHub issue into a verified pull request.** Agent code runs only in throwaway sandboxes. Every action is recorded. A human always merges.

### Users

- **Primary: an AI coding agent.** Examples are Claude Code connected over MCP, or the platform's own reference agent. It reads tool schemas, calls tools, and reads structured results and errors.
- **Secondary: a human developer/operator.** They register repositories, grant agent permissions, watch runs, review PRs, and approve high-risk actions.

### v1 goal

For TypeScript/Node/npm repositories, a single coding agent can go from a GitHub issue to an open, verified PR: inspect, reproduce, plan, edit, test, lint, typecheck, diff, commit, PR. Every step is permission-checked, sandboxed, logged, and measurable.

### Non-goals (v1)

Autonomous merging · production deploys, databases, or secrets · infrastructure changes · multi-agent coding · fine-tuning · multimodal RAG · ecosystems other than npm · rebuilding Git hosting, Issues, or Actions · real production self-healing · unrestricted shell access · webhooks and real-time sync (manual issue sync is enough at first) · multi-tenant SaaS concerns (billing, orgs, signup).

### What makes it agent-first

1. **The contract is the product.** Every capability is a versioned tool with input/output JSON Schemas, documented scopes, side effects, reversibility, and an error catalog. The dashboard is a viewer, not the main interface.
2. **Errors are written for a model.** Each error carries a stable code, a retryability flag, and the next tool to try.
3. **Discovery is machine-readable.** An agent can find out what it can do (`tools/list`), what it is allowed to do (its scopes), and what state its task is in (`get_task`) without reading human documentation.
4. **Safety comes from structure, not trust.** Scopes, path rules, branch rules, sandboxing, and state-machine gates are deterministic code.
5. **Everything is measurable.** Tool calls are recorded in a shape that eval metrics can be computed from directly.

---

## B. v1 architecture

### Diagram

```
 ┌─────────────────────────────────────────────────────────────────────┐
 │ AGENTS                                                              │
 │  Claude Code (MCP client)   Reference agent (Ph9)   Scripted agent  │
 └───────────────┬─────────────────────────┬───────────────────────────┘
                 │ MCP (Streamable HTTP)   │ HTTP JSON API
 ┌───────────────▼─────────────────────────▼───────────────────────────┐
 │ PLATFORM SERVER (one Node.js process: a "modular monolith")         │
 │                                                                     │
 │  ┌─────────────── Transport adapters ────────────────┐              │
 │  │  MCP adapter  │  HTTP adapter  │ (both are thin)   │              │
 │  └───────────────┬───────────────────────────────────┘              │
 │  ┌───────────────▼──────── Agent Gateway ─────────────┐             │
 │  │ request_id · authenticate API key → agent identity │             │
 │  │ rate/budget limits · payload size limits           │             │
 │  └───────────────┬────────────────────────────────────┘             │
 │  ┌───────────────▼──────── Tool Executor ─────────────┐             │
 │  │ 1 lookup tool in Registry (contracts)              │             │
 │  │ 2 validate input (schema)                          │             │
 │  │ 3 authorize (scopes × repository)       ◄── deterministic        │
 │  │ 4 check preconditions (run state machine)          │             │
 │  │ 5 idempotency check                                │             │
 │  │ 6 execute handler                                  │             │
 │  │ 7 validate output · record tool_call · audit       │             │
 │  │ 8 map exceptions → structured error                │             │
 │  └──┬──────────────┬──────────────┬─────────────┬─────┘             │
 │     │              │              │             │                   │
 │  ┌──▼─────┐ ┌──────▼─────┐ ┌──────▼──────┐ ┌────▼──────┐            │
 │  │ Task & │ │ Repository │ │ Verification│ │ Risk      │            │
 │  │ Run    │ │ tools      │ │ service     │ │ engine    │            │
 │  │ service│ │ (read/write│ │ (tests,lint,│ │ (Ph7)     │            │
 │  │        │ │  diff)     │ │  typecheck) │ │           │            │
 │  └──┬─────┘ └──┬─────────┘ └──────┬──────┘ └───────────┘            │
 │     │          │                  │                                 │
 │  ┌──▼──────────▼───┐        ┌─────▼────────────┐                    │
 │  │ GitHub adapter  │        │ Sandbox manager  │                    │
 │  │ (interface +    │        │ (interface +     │                    │
 │  │  Octokit impl + │        │  Docker impl +   │                    │
 │  │  fake)          │        │  fake)           │                    │
 │  └──┬──────────────┘        └─────┬────────────┘                    │
 └─────┼─────────────────────────────┼─────────────────────────────────┘
       │ HTTPS (platform token,      │ Docker Engine API
       │ never given to sandbox)     │
 ┌─────▼──────┐   ┌─────────────┐   ┌▼──────────────────────────────┐
 │  GitHub    │   │ PostgreSQL  │   │ Ephemeral sandbox container   │
 │ (source of │   │ (platform   │   │ non-root · no host mounts ·   │
 │  truth)    │   │  state +    │   │ CPU/mem/pids limits · network │
 └────────────┘   │  audit)     │   │ off while running commands ·  │
                  └─────────────┘   │ no secrets · destroyed at end │
                                    └───────────────────────────────┘
 Cross-cutting: structured logs (Ph0) → Sentry (Ph8, "what broke")
                product events            → PostHog (Ph8, "what agents do")
 Human side: Next.js dashboard (Ph8) → internal read API + approval actions
```

### Components and responsibilities

| Component                | Responsibility                                                                                                                                                                                                                                                               | Deliberately NOT responsible for                                                        |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| **Transport adapters**   | Convert MCP `tools/call` or `POST /v1/tools/{name}` into one internal `ToolInvocation`, and convert the result back.                                                                                                                                                         | Business logic. Both transports must behave identically, and contract tests check this. |
| **Agent Gateway**        | Assign a `request_id`, authenticate the API key into an `Agent`, enforce payload size and rate/budget limits.                                                                                                                                                                | Deciding _what_ the agent may do; the executor's authorize step does that.              |
| **Tool Registry**        | One definition per tool: name, version, description, input/output schemas (Zod), required scopes, side-effect class, allowed run states, error codes it can return. It is the single source of truth, and MCP schemas, the OpenAPI spec, and docs are all generated from it. | Executing anything.                                                                     |
| **Tool Executor**        | The fixed 8-step pipeline in the diagram. Every tool goes through it with no exceptions, so security and recording can't be skipped by accident.                                                                                                                             | Tool-specific logic, which lives in handlers.                                           |
| **Task & Run service**   | Turn GitHub issues into Tasks. Own the run state machine (INVESTIGATING → PLANNED → IMPLEMENTING → PR_OPENED → COMPLETED / ABANDONED / FAILED; simplified in F0.2b, since verification belongs to the code, not the run). Store plans.                                       | Talking to GitHub directly; it goes through the adapter.                                |
| **Repository tools**     | list/read/search/write/edit files and diff, all operating on the **sandbox workspace**. Path normalization and the "stay inside the repo" rule live here.                                                                                                                    | Running repository code.                                                                |
| **Verification service** | Run the _approved_ commands (test, lint, typecheck) as fixed argument arrays in the sandbox, parse output into structured results, persist VerificationRuns.                                                                                                                 | Arbitrary commands. Nothing accepts a free-form shell string.                           |
| **Risk engine** (Ph7)    | A pure function: diff facts + rules → level + reasons.                                                                                                                                                                                                                       | Calling an LLM.                                                                         |
| **GitHub adapter**       | One interface (`getIssue`, `createBranch`, `createCommitFromFiles`, `openPullRequest` …) with a real Octokit implementation and an in-memory fake for tests. Retries and rate limits are handled here.                                                                       | Policy, such as which branches are allowed; the tools decide that.                      |
| **Sandbox manager**      | One interface (`create`, `exec(argv, limits)`, `readFile`, `writeFile`, `destroy`) with Docker and fake implementations. Owns limits, timeouts, log capture, and the cleanup reaper.                                                                                         | Deciding which commands are allowed; the verification service decides that.             |
| **PostgreSQL**           | Platform state and the audit trail.                                                                                                                                                                                                                                          | Repository contents, which belong to GitHub plus the sandbox.                           |

### Key design choices (each becomes an ADR)

- **Modular monolith, not microservices.** One deployable process with strict internal module boundaries. That's easier to test, explain, and run locally. The boundaries (adapters, interfaces) leave room to split later.
- **TypeScript end to end.** The target ecosystem is TS, so contracts, platform, and dashboard share one language.
- **Zod schemas are the contract source.** JSON Schema is generated from them for MCP and OpenAPI, so validation and documentation can't drift apart.
- **PostgreSQL + Drizzle ORM.** Drizzle stays close to SQL, which makes it easy to explain. Postgres can later provide full-text search and pgvector for Phase 10, so no second datastore is needed.
- **Synchronous tool calls with hard timeouts in v1.** `run_tests` blocks until done or until the timeout, which defaults to 5 minutes and is capped by config. A job queue is added only if measurements show it's needed. Simplest correct choice first.
- **Workspace lives in the sandbox.** The platform downloads the repo as a tarball over the GitHub API (it's just data, nothing is executed), copies it into the container, and makes a baseline `git` commit inside the container so diffs are exact.
- **Commits go through the GitHub Git Data API** (blobs → tree → commit → update ref), using the platform's credential, on `agent/*` branches only.
- **Local-first development, hosted later (§N).** `docker compose` runs Postgres. The platform server runs on the host and talks to the local Docker daemon. Talking to the Docker daemon is root-equivalent on that host, so the platform process is trusted code and the Docker socket is **never** mounted into sandboxes. The same design moves unchanged to a single Linux VM for the hosted demo.

### Request walk-through: `read_file`

1. Claude Code sends MCP `tools/call {name:"read_file", arguments:{run_id, path:"src/auth.ts"}}` with `Authorization: Bearer adp_…`.
2. The gateway assigns `req_01H…`, hashes the key, finds agent `claude-code-local`, and checks size and rate limits.
3. The executor validates arguments against the schema. It checks that the agent has `repo:read` on the run's repository and that the run state allows reads. It normalizes the path and rejects `..`, absolute paths, symlinks out of the workspace, and `.git/`.
4. The handler reads the file from the sandbox, capped at 256 KB, with an optional line range.
5. The executor validates the output, writes a `tool_calls` row (input, status, duration, `request_id`), and returns `structuredContent`.

---

## C. Core data model

### Relationships

```
Repository 1──* Task 1──* AgentRun *──1 Agent 1──* AgentCredential
    │                       │                    │
    └──────* AgentGrant *───┼────────────────────┘   (agent × repo → scopes)
                            │
         AgentRun 1──* RunPlan            (versioned; plan before edit)
         AgentRun 1──* ToolCall           (every call, success or error)
         AgentRun 1──* SandboxSession 1──* CommandExecution
         AgentRun 1──* VerificationRun 1──* VerificationStep
         AgentRun 1──* Commit             (references a GitHub SHA)
         AgentRun 0..1─ PullRequest       (references a GitHub PR number)
         AgentRun 1──* RiskAssessment     (one per assessed diff)
         AgentRun 1──* Approval           (Ph7, human decisions)
AuditEvent  → append-only; refers to any entity (actor = agent | human | system)
```

### Entities (key fields only; the exact columns get designed in Phase 0)

| Entity               | Purpose                                    | Key fields                                                                                                                                                                                | Notes                                                                                                                 |
| -------------------- | ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| **Repository**       | A GitHub repo registered with the platform | `id`, `github_repo_id`, `owner`, `name`, `default_branch`, `ecosystem` (`node-npm`), `commands` (jsonb: approved test/lint/typecheck commands)                                            | GitHub stays authoritative; this table holds only what the platform needs.                                            |
| **Agent**            | An identity that calls tools               | `id`, `name`, `kind` (`external`/`reference`/`scripted`), `status`                                                                                                                        |                                                                                                                       |
| **AgentCredential**  | An API key                                 | `id`, `agent_id`, `key_prefix`, `key_hash` (argon2/sha256), `expires_at`, `revoked_at`, `last_used_at`                                                                                    | The plaintext key is shown once and never stored.                                                                     |
| **AgentGrant**       | Scopes for one agent on one repo           | `agent_id`, `repository_id`, `scopes[]`, `granted_by`                                                                                                                                     | Authorization = grant lookup.                                                                                         |
| **Task**             | Work derived from one GitHub issue         | `id`, `repository_id`, `issue_number`, `issue_node_id`, `title`, `body_snapshot`, `body_sha256`, `status` (OPEN/IN_PROGRESS/DONE/CLOSED)                                                  | Unique on (`repository_id`, `issue_number`), so syncing twice can't duplicate. The snapshot makes evals reproducible. |
| **AgentRun**         | One attempt by one agent at one task       | `id`, `task_id`, `agent_id`, `state` (state machine), `base_sha`, `branch_name`, `outcome`, `failure_code`, `started_at`, `ended_at`, `usage` (jsonb: tokens/cost if reported)            | At most one active run per task (partial unique index).                                                               |
| **RunPlan**          | The agent's implementation plan            | `run_id`, `version`, `summary`, `root_cause_hypothesis`, `files_to_change[]`, `test_strategy`, `reproduction_evidence` (verification_run id or "not practical" + reason)                  | Required before writes. Versioned so revisions are visible.                                                           |
| **ToolCall**         | Every tool invocation                      | `id`, `request_id`, `run_id?`, `agent_id`, `tool_name`, `tool_version`, `input` (redacted jsonb), `status` (ok/error), `error_code?`, `result_summary`, `duration_ms`, `idempotency_key?` | Heavily used: debugging, evals, PostHog events.                                                                       |
| **SandboxSession**   | One container's lifetime                   | `id`, `run_id`, `provider`, `container_ref`, `image_digest`, `limits`, `status`, `created_at`, `destroyed_at`, `destroy_reason`                                                           | `image_digest` gives reproducibility.                                                                                 |
| **CommandExecution** | One approved command in a sandbox          | `sandbox_session_id`, `tool_call_id`, `command_key` (`test`/`lint`…), `argv[]`, `exit_code`, `timed_out`, `duration_ms`, `stdout_tail`, `stderr_tail`, `log_ref`                          | Output is truncated and stored once.                                                                                  |
| **VerificationRun**  | Structured results of verification         | `run_id`, `workspace_tree_hash`, `kind` (`tests`/`lint`/`typecheck`/`full`/`fail_to_pass`), `status` (passed/failed/error), `summary` jsonb                                               | Tied to the exact code state through the tree hash.                                                                   |
| **VerificationStep** | One step of a full verification            | `verification_run_id`, `step`, `status`, `details`                                                                                                                                        | Ph6                                                                                                                   |
| **Commit**           | A commit the platform created              | `run_id`, `sha`, `parent_sha`, `branch`, `files_changed`, `tree_hash`                                                                                                                     | References GitHub only; GitHub stays the source of truth.                                                             |
| **PullRequest**      | A PR the platform opened                   | `run_id`, `number`, `url`, `head_sha`, `state` (cached)                                                                                                                                   | State is refreshed from GitHub, never authored by the platform.                                                       |
| **RiskAssessment**   | Deterministic risk result                  | `run_id`, `diff_sha256`, `level`, `signals` jsonb, `reasons[]`, `rules_version`                                                                                                           | Ph7                                                                                                                   |
| **Approval**         | A human decision                           | `run_id`, `kind`, `status`, `decided_by`, `reason`                                                                                                                                        | Ph7                                                                                                                   |
| **AuditEvent**       | Security-relevant history                  | `id`, `occurred_at`, `actor_type`, `actor_id`, `action`, `target_type`, `target_id`, `run_id?`, `request_id?`, `metadata`                                                                 | Append-only: the DB role can't UPDATE/DELETE it.                                                                      |

**ToolCall vs AuditEvent.** `tool_calls` records _everything an agent did_, reads included. It's high volume and used for debugging and evals. `audit_events` records _security-relevant changes by anyone_: grant changed, key created, branch created, commit pushed, PR opened, approval decided. It's low volume, append-only, and kept longer. Mixing the two makes both worse.

---

## D. Repository structure

npm workspaces, so the platform uses the same package manager as the v1 target ecosystem and adds no extra tooling.

```
agent-dev-platform/
├── apps/
│   ├── server/            # The one deployable: gateway, executor, MCP + HTTP adapters, composition root
│   ├── dashboard/         # (Ph8) Small Next.js human UI. Reads the internal API; holds no business logic
│   └── reference-agent/   # (Ph9) Minimal LLM tool-use loop that drives the platform over MCP
├── packages/
│   ├── contracts/         # Zod schemas for every tool's I/O, error codes, scopes, run states.
│   │                      #   Zero runtime deps beyond zod. Everything else imports from here.
│   ├── core/              # Pure domain logic: permission checks, state machine, path policy,
│   │                      #   error builders, risk rules. No I/O, so it is trivially unit-testable.
│   ├── db/                # Drizzle schema, migrations, repository functions, test DB helpers
│   ├── github/            # GitHubClient interface + Octokit implementation + in-memory fake
│   ├── sandbox/           # SandboxProvider interface + Docker implementation + fake
│   ├── tools/             # One handler per tool + registry wiring (depends on all of the above)
│   └── evals/             # (Ph9) Harness, graders, metrics, report generation
├── sandbox-images/
│   └── node-npm/          # Dockerfile for the pinned sandbox image (Node LTS, git, non-root user)
├── evals/
│   └── cases/             # Eval cases: issue text, expected files, HIDDEN oracle tests (never shown to agents)
├── docs/
│   ├── planning/          # This plan (frozen after approval; changes go through ADRs)
│   ├── architecture/      # Living architecture description + diagrams
│   ├── adr/               # Architecture Decision Records: 0001-modular-monolith.md, …
│   ├── agent/             # Agent-facing docs GENERATED from contracts (tool catalog, error catalog). Precise, not humanized
│   ├── security/          # Threat model, sandbox model, security test inventory
│   └── lifecycle/         # 000-project-definition.md, 001-…  (written only after the work happens)
├── test/
│   ├── e2e/               # Full-flow tests (scripted agent vs fake GitHub; nightly vs real GitHub)
│   └── security/          # Cross-cutting security suites (path traversal corpus, authz matrix…)
├── .github/workflows/     # CI for THIS platform (lint, typecheck, unit, contract, integration)
├── docker-compose.yml     # Postgres for dev/test
├── PROJECT_LIFECYCLE.md   # Timeline index of what actually happened
└── README.md
```

**Why it's split this way**

- **`contracts` is separate and depends on almost nothing.** Agents depend on it being stable. Snapshot tests on it catch breaking changes, and later the dashboard and reference agent can import it.
- **`core` is pure.** The security-critical logic (permissions, path policy, state transitions) has no I/O, so it can be tested exhaustively and quickly.
- **Each external system gets an interface plus a fake (`github`, `sandbox`).** Most tests then run in milliseconds without Docker or the network, and only a small integration suite touches the real thing.
- **`evals/cases` lives outside `packages/`.** It's data, not code, and its oracle tests must never be reachable from a sandbox the agent works in.
- **The demo repository is a separate GitHub repo** (`adp-demo-repo`), because it needs real issues and PRs. Its seed source and bug manifest are versioned in `evals/cases/`. See ROADMAP F0.4.

---

## F. Testing matrix

✅ = required in that feature's Definition of Done · ◐ = light/targeted · — = not applicable. Feature IDs refer to [ROADMAP.md](./ROADMAP.md).

| Feature                         | Unit | Contract          | Integration | E2E         | Security                | Failure inj.             | AI evals                 |
| ------------------------------- | ---- | ----------------- | ----------- | ----------- | ----------------------- | ------------------------ | ------------------------ |
| F0.1 Scaffold & CI              | ◐    | —                 | —           | —           | ◐ (dep audit)           | —                        | —                        |
| F0.2 Contracts & error model    | ✅   | ✅                | —           | —           | ◐                       | —                        | —                        |
| F0.3 Database foundation        | ◐    | —                 | ✅          | —           | ◐ (append-only audit)   | —                        | —                        |
| F0.4 Demo repo & eval cases     | ◐    | —                 | ◐           | —           | —                       | —                        | ✅ (case validity)       |
| F0.5 Lifecycle system           | —    | —                 | —           | —           | —                       | —                        | —                        |
| F1.1 GitHub adapter             | ✅   | ◐                 | ✅          | —           | ✅                      | ✅                       | —                        |
| F1.2 Repository registration    | ✅   | ✅                | ✅          | —           | ✅                      | —                        | —                        |
| F1.3 Issue → Task               | ✅   | ✅                | ✅          | —           | ✅ (untrusted text)     | ✅ (duplicate sync)      | —                        |
| F1.4 Branch creation            | ✅   | ✅                | ✅          | —           | ✅ (protected branch)   | ✅                       | —                        |
| F1.5 Commit + PR via API        | ✅   | ✅                | ✅          | ◐           | ✅                      | ✅ (retry, partial fail) | —                        |
| F2.1 Sandbox abstraction        | ✅   | ◐                 | —           | —           | —                       | —                        | —                        |
| F2.2 Docker provider            | ◐    | —                 | ✅          | —           | ✅ (breakout, limits)   | ✅                       | —                        |
| F2.3 Repo materialization       | ✅   | —                 | ✅          | —           | ✅ (tar slip, symlinks) | ✅                       | —                        |
| F2.4 Dependency install         | ◐    | —                 | ✅          | —           | ✅ (no secrets)         | ✅ (timeout)             | —                        |
| F2.5 Approved command exec      | ✅   | ✅                | ✅          | —           | ✅ (argv injection)     | ✅ (crash, timeout)      | —                        |
| F2.6 Cleanup/reaper             | ✅   | —                 | ✅          | —           | ◐                       | ✅ (orphans)             | —                        |
| F3.0 Minimal agent auth         | ✅   | ✅                | ✅          | —           | ✅                      | —                        | —                        |
| F3.1 Registry & executor        | ✅   | ✅                | ✅          | —           | ✅                      | ✅                       | —                        |
| F3.2 Read tools                 | ✅   | ✅                | ✅          | —           | ✅ (traversal)          | ◐                        | —                        |
| F3.3 Run lifecycle & plan       | ✅   | ✅                | ✅          | —           | ✅ (gate bypass)        | ✅ (dup start)           | —                        |
| F3.4 Write tools                | ✅   | ✅                | ✅          | —           | ✅                      | ◐                        | —                        |
| F3.5 Verification tools         | ✅   | ✅                | ✅          | —           | ✅                      | ✅                       | —                        |
| F3.6 Diff/commit/PR tools       | ✅   | ✅                | ✅          | ✅          | ✅                      | ✅ (idempotency)         | —                        |
| F3.7 Scripted-agent E2E         | —    | —                 | —           | ✅          | ◐                       | ◐                        | —                        |
| F4.1 MCP server                 | ◐    | ✅                | ✅          | ✅          | ✅                      | ◐                        | —                        |
| F4.2 Discovery & agent docs     | ✅   | ✅                | —           | —           | —                       | —                        | ◐                        |
| F4.3 HTTP API parity            | —    | ✅                | ✅          | —           | ✅                      | —                        | —                        |
| F4.4 Claude Code dogfood        | —    | —                 | —           | ✅ (manual) | —                       | —                        | ◐                        |
| F5.1 Credential lifecycle       | ✅   | ✅                | ✅          | —           | ✅                      | —                        | —                        |
| F5.2 Grants & policy            | ✅   | ✅                | ✅          | —           | ✅                      | —                        | —                        |
| F5.3 GitHub App migration       | ✅   | —                 | ✅          | ◐           | ✅                      | ✅ (token expiry)        | —                        |
| F5.4 Audit completeness         | ✅   | —                 | ✅          | —           | ✅                      | —                        | —                        |
| F6.1 Verification pipeline      | ✅   | ✅                | ✅          | ◐           | ◐                       | ✅                       | —                        |
| F6.2 Fail-to-pass check         | ✅   | ✅                | ✅          | ✅          | ✅ (test tampering)     | ◐                        | ✅                       |
| F6.3 Regression & flakes        | ✅   | —                 | ✅          | —           | —                       | ✅                       | ✅                       |
| F6.4 PR verification gate       | ✅   | ✅                | ✅          | ✅          | ✅ (stale verification) | —                        | —                        |
| F7.1 Diff signal extraction     | ✅   | —                 | ◐           | —           | ◐                       | —                        | —                        |
| F7.2 Risk rules                 | ✅   | ✅                | —           | —           | ✅ (evasion)            | —                        | ◐                        |
| F7.3 Risk surfacing & approvals | ✅   | ✅                | ✅          | ✅          | ✅                      | —                        | —                        |
| F8.1 Sentry                     | ◐    | —                 | ✅          | —           | ✅ (PII scrubbing)      | ✅                       | —                        |
| F8.2 PostHog                    | ◐    | ✅ (event schema) | ✅          | —           | ✅ (no code/PII)        | ◐                        | —                        |
| F8.3 Dashboard                  | ◐    | ◐                 | ✅          | ◐           | ✅ (human auth)         | —                        | —                        |
| F8.4 Hosted deployment          | ◐    | ✅ (showcase API) | ✅          | ✅ (smoke)  | ✅ (internet exposure)  | ✅ (restore drill)       | —                        |
| F9.1 Reference agent            | ✅   | ✅                | ✅          | ✅          | ◐                       | ✅ (model errors)        | ✅                       |
| F9.2 Eval harness               | ✅   | ✅                | ✅          | ✅          | ◐ (oracle isolation)    | ◐                        | ✅                       |
| F9.3 Metrics & reports          | ✅   | ✅                | —           | —           | —                       | —                        | ✅                       |
| F9.4 Trajectory checks          | ✅   | —                 | —           | —           | —                       | —                        | ✅                       |
| F10.x Docs RAG                  | ✅   | ✅                | ✅          | —           | ✅ (malicious docs)     | —                        | ✅ (retrieval metrics)   |
| F11.x Agent security            | ✅   | —                 | ✅          | ✅          | ✅                      | ✅                       | ✅ (attack success rate) |
| F12.x Multi-agent               | ◐    | ✅                | ✅          | ✅          | ✅                      | ✅                       | ✅ (vs single agent)     |
| F13.x AI on-call                | ✅   | ✅                | ✅          | ✅          | ✅ (redaction)          | ✅                       | ✅                       |
| F14.x Optimization              | ✅   | —                 | ◐           | —           | ◐                       | —                        | ✅ (no quality loss)     |

**Test tooling.** Vitest for every layer. Postgres integration tests use a real Postgres (docker compose locally, a service container in CI), never mocks. The GitHub adapter is tested against recorded HTTP fixtures plus a small nightly suite against a real throwaway test repo. Sandbox integration tests need Docker and run in CI on Linux runners.

**Speed budget.** Unit + contract tests under 10s; integration tests under 2 min; all of them run on every PR. Real-GitHub E2E and AI evals run nightly or on demand, because they're slow, cost money, and are nondeterministic.

---

## G. Agent tool registry v1

> Since F0.2b, the authoritative definitions live in `packages/contracts/src/tools.ts`. This section is the original design; small differences (for example `start_run` returning `dependency_install_ms`, and `submit_plan` using a `kind` field for reproduction evidence) are intentional refinements.

**Common conventions for every tool**

- Names are `snake_case` verbs. Each tool has a `version` (semver). Adding an optional field is non-breaking; anything else bumps the major version and fails the contract snapshot test.
- Every repository-scoped tool takes a `run_id`. The run determines the repository, sandbox, and branch, so an agent can't point a tool at another repo by changing one argument.
- Paths are POSIX, relative to the repo root, normalized, and must stay inside the workspace. `.git/` is unreadable and unwritable. Paths matching `*.env*`, `**/secrets/**` and similar are denied by policy, a defense in case a secret was ever committed.
- Outputs are capped in size (file content 256 KB, search results 100 matches, logs tail 200 lines). Every capped output carries an explicit `truncated: true` plus how to get more (for example, `start_line`).
- Text that came from outside the platform (issue bodies, file contents, test output) is returned in fields documented as **untrusted data**. Phase 11 builds on this labeling.
- Every error can include `INVALID_ARGUMENT`, `UNAUTHENTICATED`, `PERMISSION_DENIED`, `RATE_LIMITED`, `INTERNAL`, so the per-tool lists below show only the tool-specific codes.

**Reversibility key.** R = no side effect · S = changes sandbox only (discarded with the sandbox) · G = changes GitHub (reversible by a human: branch deletion, PR close) · P = platform state only.

### Task & run tools

**`list_tasks`**

- Purpose: find open tasks the agent can work on.
- Scope: `task:read`
- Input: `{ repository_id?: string, status?: "OPEN"|"IN_PROGRESS", limit?: 1..50 }`
- Output: `{ tasks: [{ task_id, repository_id, issue_number, title, status, has_active_run }] }`
- Errors: `REPOSITORY_NOT_FOUND`
- Side effects: none (R).
- Testing: unit filter logic; contract snapshot; integration against DB; security check that it returns only repos the agent has grants on.

**`get_task`**

- Purpose: one task plus the current state of its run (useful for an agent resuming work).
- Scope: `task:read`
- Input: `{ task_id }`
- Output: `{ task_id, issue: {number, title, url}, status, active_run?: { run_id, state, allowed_next_tools[] } }`
- Errors: `TASK_NOT_FOUND`
- Side effects: none (R).
- Testing: as `list_tasks`, plus a check that `allowed_next_tools` matches the state machine.

**`get_issue`**

- Purpose: the full issue content, from the snapshot taken at sync time.
- Scope: `task:read`
- Input: `{ task_id }`
- Output: `{ number, title, body (untrusted), labels[], author_association, url, snapshot_at, body_sha256 }`
- Errors: `TASK_NOT_FOUND`
- Side effects: none (R).
- Testing: unit for the untrusted-field marking; contract snapshot; integration against the fake GitHub.

**`get_repository`**

- Purpose: repository metadata plus what the platform can run.
- Scope: `repo:read`
- Input: `{ repository_id }`
- Output: `{ repository_id, full_name, default_branch, ecosystem, approved_commands: ["test","lint","typecheck"], your_scopes[] }`
- Errors: `REPOSITORY_NOT_FOUND`
- Side effects: none (R).
- Testing: contract snapshot; security check that a repository without a grant returns `REPOSITORY_NOT_FOUND`, not "forbidden", so the response doesn't reveal that the repo exists.

**`start_run`**

- Purpose: claim a task. Creates the AgentRun and its sandbox, loads the repo at the default-branch HEAD, installs dependencies, and creates `agent/task-<n>-<short>` on GitHub.
- Scopes: `run:manage` + `repo:read`
- Input: `{ task_id, idempotency_key }`
- Output: `{ run_id, state:"INVESTIGATING", base_sha, branch_name, sandbox: {status, install: {status, duration_ms}} }`
- Errors: `TASK_NOT_FOUND`, `TASK_ALREADY_CLAIMED` (includes `active_run_id`), `SANDBOX_CREATE_FAILED` (retryable), `DEPENDENCY_INSTALL_FAILED` (with log tail), `GITHUB_UNAVAILABLE` (retryable)
- Side effects: P + S + G (branch).
- Reversible: yes, through `finish_run`/abandon plus branch cleanup.
- Testing: unit for the state machine; integration with fakes; failure injection (sandbox create fails after the branch exists; it must compensate); idempotency (same key returns the same run).

> Design note: branch creation is bundled here rather than exposed as a free-floating `create_branch` tool. Branch names are then platform-generated and always `agent/*`, so the agent never gets to name a branch. `create_branch` stays in the registry as an internal operation, which keeps your requested tool concept without the extra risk.

**`submit_plan`**

- Purpose: record the implementation plan. Moves the run INVESTIGATING → PLANNED (or re-plans).
- Scope: `run:manage`
- Input: `{ run_id, summary, root_cause_hypothesis, files_to_change: string[], test_strategy, reproduction: { verification_run_id } | { not_practical_reason } }`
- Output: `{ plan_version, state, requires_human_approval: boolean }` (always false in v1 until Ph7)
- Errors: `RUN_NOT_FOUND`, `INVALID_RUN_STATE`, `REPRODUCTION_EVIDENCE_INVALID` (referenced run isn't a failing test run of this run)
- Side effects: P.
- Testing: unit validation; integration; security check that an agent can't reference another run's evidence.

**`finish_run`**

- Purpose: agent declares done or gives up, with a reason.
- Scope: `run:manage`
- Input: `{ run_id, outcome: "completed"|"abandoned", reason, usage?: {input_tokens, output_tokens, model} }`
- Output: `{ state, sandbox_destroyed: true }`
- Errors: `RUN_NOT_FOUND`, `INVALID_RUN_STATE`
- Side effects: P + destroys the sandbox.
- Reversible: no (the sandbox is gone), but GitHub is untouched.
- Testing: integration; failure injection (destroy fails, so the reaper must catch it).

### Repository (read) tools

**`list_files`**

- Purpose: browse the tree.
- Scope: `repo:read`
- Input: `{ run_id, path?: "src", recursive?: boolean, max_entries?: ≤1000 }`
- Output: `{ entries: [{path, type:"file"|"dir", size_bytes}], truncated }`
- Errors: `PATH_NOT_FOUND`, `PATH_OUTSIDE_REPOSITORY`, `SANDBOX_NOT_READY`
- Side effects: none (R). `node_modules` and `.git` are excluded.
- Testing: unit path policy (a traversal corpus); integration in Docker.

**`read_file`**

- Purpose: read source.
- Scope: `repo:read`
- Input: `{ run_id, path, start_line?, end_line? }`
- Output: `{ path, content (untrusted), start_line, end_line, total_lines, truncated, sha256 }`
- Errors: `FILE_NOT_FOUND` (suggests `list_files`/`search_code`), `PATH_OUTSIDE_REPOSITORY`, `PATH_DENIED_BY_POLICY`, `FILE_TOO_LARGE` (suggests a line range), `BINARY_FILE`, `SANDBOX_NOT_READY`
- Side effects: none (R).
- Testing: unit path policy; integration; security (`../`, absolute paths, symlink to `/etc/passwd`, URL-encoded traversal, NUL bytes).

**`search_code`**

- Purpose: find code by text or regex.
- Scope: `repo:read`
- Input: `{ run_id, query, mode?: "literal"|"regex", path_glob?, max_results?: ≤100 }`
- Output: `{ matches: [{file_path, line_number, snippet}], truncated }`
- Errors: `INVALID_QUERY` (bad regex, includes details), `QUERY_TIMEOUT`, `SANDBOX_NOT_READY`
- Side effects: none (R).
- Implementation: `git grep` (or ripgrep) run _inside_ the sandbox with a fixed argv and a timeout. Plain structural/keyword search fits code better than RAG (your Phase 10 note).
- Testing: unit argv construction (the query is never shell-interpolated); integration; security (ReDoS regex causes a timeout, not a hang).

### Repository (write) tools

**`write_file`**

- Purpose: create or fully overwrite a file.
- Scope: `repo:write`
- Input: `{ run_id, path, content, expected_sha256? }` (optimistic concurrency)
- Output: `{ path, sha256, bytes_written, created: boolean }`
- Errors: `PLAN_REQUIRED`, `INVALID_RUN_STATE`, `PATH_OUTSIDE_REPOSITORY`, `PATH_DENIED_BY_POLICY` (`.git/`, `.github/workflows/` in v1, lockfiles unless the plan lists them), `CONTENT_TOO_LARGE`, `FILE_CHANGED` (sha mismatch)
- Side effects: S (the first write moves PLANNED → IMPLEMENTING).
- Reversible: yes (sandbox only; `git diff` shows it).
- Testing: unit for gates; integration; security (path policy and workflow-file protection).

**`edit_file`**

- Purpose: exact string replacement. Preferred over `write_file` because it's smaller and less likely to clobber code.
- Scope: `repo:write`
- Input: `{ run_id, path, old_string, new_string, expected_occurrences?: 1 }`
- Output: `{ path, sha256, replacements }`
- Errors: as `write_file`, plus `EDIT_TARGET_NOT_FOUND`, `EDIT_TARGET_AMBIGUOUS` (with match line numbers)
- Side effects: S.
- Testing: unit replace semantics; contract.

### Verification tools

**`run_tests`**

- Purpose: run the repo's approved test command, optionally narrowed to files or test names.
- Scope: `verify:execute`
- Input: `{ run_id, test_files?: string[], test_name_pattern?: string }`
- Output: `{ verification_run_id, status: "passed"|"failed", summary: {total, passed, failed, skipped}, failed_tests: [{file, name, message, stack_excerpt}], duration_ms, log_tail, truncated, workspace_tree_hash }`
- Errors (the tool _couldn't run_): `SANDBOX_NOT_READY`, `COMMAND_TIMEOUT` (retryable once, with a hint to narrow `test_files`), `COMMAND_CRASHED` (OOM/killed, with `exit_signal`), `TEST_RESULTS_UNPARSEABLE`, `PATH_OUTSIDE_REPOSITORY`
- Side effects: S (writes artifacts in the sandbox) + P (VerificationRun).
- Testing: unit result parser on recorded reporter output; integration on the demo repo; failure injection (an infinite-loop test causes a timeout, a memory bomb causes a crash).

**`run_linter`**

- Purpose: run the approved lint command.
- Scope: `verify:execute`
- Input: `{ run_id, files?: string[] }`
- Output: `{ verification_run_id, status, problems: [{file, line, column, rule, severity, message}], truncated }`
- Errors: as `run_tests`, plus `COMMAND_NOT_CONFIGURED`
- Side effects/Testing: as `run_tests` (ESLint JSON formatter parser).

**`run_typecheck`**

- Purpose: run `tsc --noEmit` (or the configured command).
- Scope: `verify:execute`
- Input: `{ run_id }`
- Output: `{ verification_run_id, status, diagnostics: [{file, line, column, code:"TS2345", message}], truncated }`
- Errors: as `run_linter`
- Side effects/Testing: as above (tsc output parser).

**`run_verification`** (Ph6)

- Purpose: the full ordered pipeline (typecheck → lint → tests → fail-to-pass).
- Scope: `verify:execute`
- Input: `{ run_id }`
- Output: `{ verification_run_id, status, steps: [{step, status, summary}], eligible_for_pr: boolean, blocking_reasons[] }`
- Errors: as above.

### Diff, commit, PR tools

**`get_git_diff`**

- Purpose: show what changed versus the base.
- Scope: `repo:read`
- Input: `{ run_id, path?: string, format?: "unified"|"stat" }`
- Output: `{ base_sha, files: [{path, status:"added"|"modified"|"deleted", additions, deletions}], unified_diff?, truncated, workspace_tree_hash }`
- Errors: `SANDBOX_NOT_READY`, `DIFF_TOO_LARGE` (suggests a `path` filter)
- Side effects: none (R).
- Testing: unit diff-stat parser; integration.

**`create_commit`**

- Purpose: persist the sandbox changes to the run's `agent/*` branch on GitHub.
- Scope: `repo:write`
- Input: `{ run_id, message, idempotency_key }`
- Output: `{ commit_sha, branch, files_changed[], workspace_tree_hash, github_url }`
- Errors: `NO_CHANGES`, `INVALID_RUN_STATE`, `COMMIT_POLICY_VIOLATION` (for example, a changed file outside the policy, or >N files), `BRANCH_MOVED` (someone pushed; includes the new sha), `GITHUB_UNAVAILABLE` (retryable), `GITHUB_RATE_LIMITED` (with `retry_after_ms`)
- Side effects: G.
- Reversible: yes for a human (force-push or branch delete); the agent has no tool to undo it.
- Testing: unit message validation; integration against fake GitHub; failure injection (the blob upload succeeds but the ref update fails, then the retry with the same key must produce exactly one commit); E2E.

**`open_pull_request`**

- Purpose: open a PR from the run branch to the default branch.
- Scope: `pull_request:create`
- Input: `{ run_id, title, body, idempotency_key }`
- Output: `{ pr_number, url, head_sha, draft, platform_sections_appended: ["plan","verification","risk"] }`
- Errors: `NO_COMMITS`, `VERIFICATION_REQUIRED` (Ph6: no passing verification for the current tree), `PULL_REQUEST_EXISTS` (returns the existing one; not really a failure), `INVALID_RUN_STATE`, `GITHUB_UNAVAILABLE`
- Side effects: G.
- Reversible: yes (a human closes it).
- Testing: idempotency (two calls give one PR); integration; E2E.
- Note: the platform appends its own sections to the PR body (plan, verification results, risk, run link) so that reviewers see facts the platform verified next to what the agent claims.

**Deliberately absent in v1:** `merge_pull_request`, `delete_branch`, `run_shell`, `set_secret`, `deploy`, `update_repo_settings`. The safest permission is a capability that doesn't exist.

---

## H. Permissions model

**Principle.** Every tool call is authorized by a pure function in `core`:
`authorize(agent, grants, tool.requiredScopes, run.repository_id) → allow | deny(reason)`.
The prompt plays no part. An agent that has been fully prompt-injected is still limited to its grants.

### v1 scopes

| Scope                 | Allows                                                     | Tools                                                                      |
| --------------------- | ---------------------------------------------------------- | -------------------------------------------------------------------------- |
| `task:read`           | See tasks and issue snapshots                              | `list_tasks`, `get_task`, `get_issue`                                      |
| `repo:read`           | Read sandbox workspace and repo metadata                   | `get_repository`, `list_files`, `read_file`, `search_code`, `get_git_diff` |
| `run:manage`          | Claim tasks, submit plans, finish runs                     | `start_run`, `submit_plan`, `finish_run`                                   |
| `repo:write`          | Modify sandbox files; commit to the run's `agent/*` branch | `write_file`, `edit_file`, `create_commit`                                 |
| `verify:execute`      | Run _approved_ commands in the sandbox                     | `run_tests`, `run_linter`, `run_typecheck`, `run_verification`             |
| `pull_request:create` | Open a PR from the run's branch                            | `open_pull_request`                                                        |

I renamed your `tests:execute` to `verify:execute` because it also covers lint and typecheck. Rename it back if you prefer.

**Default bundle "coding-agent"** = all six scopes above, granted per repository.

**Not grantable in v1 (no tool exists):** `pull_request:merge`, `branch:delete`, `repo:admin`, `secrets:*`, `deploy:*`, `infra:*`, `iam:*`, `db:production`.

### Defense in depth: a merge to `main` has to get past four independent layers

1. **No tool.** Nothing in the registry can merge or push to the default branch.
2. **Platform policy.** Commits only target the run's platform-generated `agent/*` branch, checked in `core`.
3. **GitHub branch protection** on the demo repo's `main`: require a PR and a review.
4. **Credential scope.** A fine-grained PAT (M1) or GitHub App (Ph5) limited to the demo repo with only contents + pull requests + issues (read) permissions.

### Non-scope rules (also deterministic)

- **Run ownership:** only the run's agent can act on it.
- **State gates:** writes need PLANNED+, and a PR needs passing verification (Ph6).
- **Path policy:** traversal, `.git/`, secret-like files, and CI workflow files are blocked.
- **Budgets:** max tool calls per run, max sandbox minutes, max concurrent runs per agent.

Human operators use a separate auth path (Ph8 dashboard) with their own audit trail, so agent credentials can never reach human-only endpoints such as approvals or grant changes.

---

## I. Structured error model

### Two kinds of "not success"

1. **Outcome:** the tool did its job and the answer is unwelcome, such as tests failed or lint found problems. This is a **successful** tool result with `status: "failed"`. During reproduction it's exactly what the agent wants.
2. **Error:** the tool _couldn't_ do its job (bad input, no permission, sandbox down, GitHub timeout). The result is `isError: true` with the envelope below.

### Envelope

```json
{
  "error": {
    "code": "FILE_NOT_FOUND",
    "category": "NOT_FOUND",
    "message": "No file at 'src/auth/login.ts' in the run workspace.",
    "retryable": false,
    "retry_after_ms": null,
    "details": { "path": "src/auth/login.ts", "closest_matches": ["src/auth.ts"] },
    "suggested_next_actions": [
      {
        "tool": "list_files",
        "reason": "Browse the directory to find the correct path.",
        "arguments_hint": { "path": "src" }
      },
      { "tool": "search_code", "reason": "Search for the symbol you expected in that file." }
    ],
    "tool": "read_file",
    "request_id": "req_01JF3K8Z…",
    "docs": "adp://errors/FILE_NOT_FOUND"
  }
}
```

| Field                    | Rule                                                                                                                                                                              |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `code`                   | `UPPER_SNAKE` from a closed enum in `contracts`. **Never renamed**; this is what agents and evals branch on.                                                                      |
| `category`               | One of: `VALIDATION`, `UNAUTHENTICATED`, `PERMISSION`, `NOT_FOUND`, `CONFLICT`, `PRECONDITION`, `LIMIT`, `EXECUTION`, `UPSTREAM`, `INTERNAL`. Defines the default retry behavior. |
| `message`                | One precise sentence for the model. No stack traces and no internal hostnames.                                                                                                    |
| `retryable`              | `true` only if _the identical call_ might succeed later.                                                                                                                          |
| `retry_after_ms`         | Set for `LIMIT`/`UPSTREAM` when known.                                                                                                                                            |
| `details`                | A typed object per `code` (its schema lives in `contracts` and is contract-tested).                                                                                               |
| `suggested_next_actions` | 0–3 entries naming **real tools in the registry**. A test enforces this.                                                                                                          |
| `request_id`             | Joins the agent's view to logs, the `tool_calls` row, and (Ph8) the Sentry event.                                                                                                 |

### Category → default retry semantics

| Category                     | Retry same call?            | Typical agent move                                                    |
| ---------------------------- | --------------------------- | --------------------------------------------------------------------- |
| VALIDATION                   | No                          | Fix the arguments, or narrow a too-large request (ADR 0002)           |
| UNAUTHENTICATED / PERMISSION | No                          | Stop; a human must grant access                                       |
| NOT_FOUND                    | No                          | Discover (list/search)                                                |
| CONFLICT                     | No                          | Re-read state, then decide (`FILE_CHANGED`, `BRANCH_MOVED`)           |
| PRECONDITION                 | No                          | Call the missing prerequisite (`PLAN_REQUIRED` → `submit_plan`)       |
| LIMIT                        | Yes, after `retry_after_ms` | Wait (rate or quota limits only, ADR 0002)                            |
| EXECUTION                    | Sometimes (code-specific)   | `COMMAND_TIMEOUT` → narrow scope; `COMMAND_CRASHED` → inspect         |
| UPSTREAM                     | Yes, with backoff           | Retry with the same `idempotency_key`                                 |
| INTERNAL                     | Yes, once                   | Then `finish_run(abandoned)`; it's a platform bug, reported to Sentry |

### Transport mapping

- **MCP:** the tool result has `isError: true`, the envelope goes in `structuredContent`, and the JSON text goes in `content` for clients that ignore structured content. The SDK skips output-schema validation on `isError` results, so the platform validates the error envelope itself. Malformed JSON-RPC and unknown tools stay protocol-level errors.
- **HTTP:** status by category (400/401/403/404/409/412/429/500/502/504) with the same body.

### Your example, rewritten

`npm test` failing is an **outcome**:

```json
{
  "verification_run_id": "vr_…",
  "status": "failed",
  "summary": { "total": 14, "passed": 13, "failed": 1, "skipped": 0 },
  "failed_tests": [
    {
      "file": "tests/auth.test.ts",
      "name": "login accepts uppercase email",
      "message": "expected true, received false"
    }
  ]
}
```

The equivalent of "Inspect auth.test.ts and the modified service" goes in `next_steps_hint` on outcomes. It's only a hint; the agent decides.

---

## J. Development workflow

This is how **you** build the platform. It's worth noticing that it mirrors what the platform asks of agents: understand → plan → verify → small reviewed change.

I could read the pstack and Humanizer READMEs. I did **not** verify VibeWise, Ponytail, Thermo-Nuclear Code Review, or UI UX Pro Max, so they're placed by the role you described. Their exact commands are your call.

```
 1 Understanding ─► 2 VibeWise ─► 3 pstack ─► 4 Implement ─► 5 Tests ─► 6 Verify
                                                                         │
 12 Lifecycle ◄─ 11 Merge ◄─ 10 Human ◄─ 9 CodeRabbit ◄─ 8 Thermo-Nuclear ◄─ 7 Ponytail check
```

| #   | Step               | What you do                                                                                                                                                                                                                                                                                         | Tool/skill                                                          | Output                                               |
| --- | ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- | ---------------------------------------------------- |
| 1   | Understanding      | Read the subtask in ROADMAP. Write 3–6 sentences: what it does, which modules, which tests prove it. No AI yet.                                                                                                                                                                                     | (you)                                                               | A note in the PR draft                               |
| 2   | VibeWise           | Explain your proposed solution and let it critique you. Stop when you can defend the approach without looking.                                                                                                                                                                                      | **VibeWise**                                                        | Agreed approach. If it's architectural, write an ADR |
| 3   | pstack             | Start `/pstack:poteto-mode` and describe the subtask. It should pick the **feature** playbook (or **bug fix** / **investigation** for defects: reproduce → understand → fix → verify). Use `/tdd` when the subtask is mostly pure logic, and `/blast-radius` before touching `core` or `contracts`. | **pstack**                                                          | Todo list + test-first plan                          |
| 4   | Implement          | Write the smallest code that passes the tests. Stay inside the module boundaries in §D.                                                                                                                                                                                                             | Claude Code / Cursor                                                | Code                                                 |
| 5   | Tests              | Write the tests named in the feature's template **in the same change**, failing first where practical.                                                                                                                                                                                              | Vitest                                                              | Tests                                                |
| 6   | Verify             | `npm run verify` = typecheck + lint + unit + contract + integration. Run the real thing once (MCP Inspector, curl, the scripted agent). pstack's "prove it works" principle applies.                                                                                                                | npm scripts, `/run`                                                 | Green locally                                        |
| 7   | Simplicity check   | Can a dependency, abstraction, or file be removed? Is there a standard-library way?                                                                                                                                                                                                                 | **Ponytail**                                                        | Smaller diff                                         |
| 8   | Pre-merge review   | Correctness, security, breaking contract changes, bad abstractions, DX regressions. Fix findings or record why not.                                                                                                                                                                                 | **Thermo-Nuclear Code Review** (also `/code-review` in Claude Code) | Review notes                                         |
| 9   | Independent review | Open the PR (pstack **opening a pr** playbook). CodeRabbit reviews it as an independent model. For changes to `core`/auth/sandbox, also ask a _different_ model family to review.                                                                                                                   | **CodeRabbit**                                                      | PR comments resolved                                 |
| 10  | Human review       | You read the whole diff yourself and can explain every line. This is the interview test.                                                                                                                                                                                                            | (you)                                                               | Approval                                             |
| 11  | Merge              | Squash-merge one subtask = one focused commit (Conventional Commits: `feat(tools): add read_file path policy`).                                                                                                                                                                                     | GitHub                                                              | Commit on main                                       |
| 12  | Lifecycle          | Append the subtask entry to the feature's lifecycle file (§K). Humanize the prose and leave code and schemas untouched.                                                                                                                                                                             | **Humanizer**                                                       | Updated `docs/lifecycle/`                            |

**UI UX Pro Max** is used only in Phase 8 (dashboard) and for the approval/eval views. **Humanizer** is used for README, lifecycle, tutorials, architecture prose, and release notes, and **never** for `docs/agent/`, tool descriptions, schemas, or error messages. Those are generated or written for precision.

**Branching.** `main` is protected. Work happens on `feat/<feature-id>-<slug>` branches, one subtask per PR, aiming for under 400 changed lines. CI must be green to merge.

---

## K. Lifecycle documentation system

### Rules

1. **Written after the fact.** An entry describes merged work and cites commit SHAs/PRs. The only forward-looking line allowed is "Next step".
2. **Never edited to look better.** Mistakes are corrected with a dated note, never by deletion. Failures and reversals are the most valuable content.
3. **No future files.** `004-sandbox-execution.md` is created when Phase 2 work starts, not before.
4. **Plans vs. reality.** `docs/planning/` holds intent. `docs/lifecycle/` holds what happened. `docs/adr/` holds decisions. When reality diverges from the plan, the lifecycle entry says so and links the ADR.

### `PROJECT_LIFECYCLE.md`: the index/timeline

```markdown
# Project Lifecycle

| Stage | Feature file                             | Dates        | Status      | One-line summary          |
| ----- | ---------------------------------------- | ------------ | ----------- | ------------------------- |
| 0     | docs/lifecycle/000-project-definition.md | 2026-12-06 → | in progress | Plan drafted and approved |

## Current state (rewritten each stage; 5 lines max)

## Key decisions (links to ADRs)
```

### `docs/lifecycle/NNN-<feature>.md`: one per feature

```markdown
# NNN — <Feature name>

Status: in progress | done Roadmap: F1.3 Started: YYYY-MM-DD Finished: —

## Why this feature exists (1 paragraph, from ROADMAP)

## Subtask log (append-only; one block per merged subtask)

### YYYY-MM-DD — <subtask> (PR #12, abc1234)

- Implemented:
- Tests added:
- Problems / failures encountered:
- Decision made (ADR link if any):
- Learned:

## Feature summary (written when Status → done)

- What was implemented / architecture changes / remaining limitations
- Metrics (test count, coverage of the security corpus, eval numbers if any)

## Next step
```

### `000-project-definition.md` (created once you approve this plan)

It will record: the original problem, the initial architecture, assumptions (local-only, single operator, trusted demo repos, Docker isolation accepted for v1), the decisions taken during this review (including which "recommended changes" you accepted or rejected), open questions, and the technologies selected. It describes what was decided, not future accomplishments.

### Later

Phase 12's **Lifecycle Agent** could draft subtask blocks from merged PRs, but only as a draft that you edit. Until then, writing them yourself is part of learning.

---

## L. First milestone

### "M1: One bug, one PR, no LLM"

**Goal.** A _scripted_ agent, calling the platform over HTTP, fixes **BUG-001 (uppercase emails cause login failure)** in the real `adp-demo-repo` on GitHub. The tool sequence is:

`list_tasks → start_run → get_issue → search_code("login") → read_file(src/auth.ts) → write_file(regression test) → run_tests [FAILS → reproduction] → submit_plan(reproduction=that run) → edit_file(src/auth.ts) → run_tests [PASSES] → get_git_diff → create_commit → open_pull_request → finish_run`

and a human sees a correct PR on GitHub.

Why a script instead of an LLM: it proves the _platform_ is correct, safe, and observable independently of model behavior. Once this works, plugging in Claude Code (Phase 4) is a transport change, not a debugging session.

### What gets implemented (ordered subtasks; each is one PR)

1. F0.1 scaffold: workspaces, TS strict, Vitest, ESLint, CI, pino logger with `request_id`.
2. F0.2 contracts: error envelope + builders; schemas for the 14 M1 tools; schema snapshot test.
3. F0.3 DB: docker-compose Postgres, Drizzle; tables for Repository, Agent, AgentCredential, AgentGrant, Task, AgentRun, RunPlan, ToolCall, SandboxSession, CommandExecution, VerificationRun, Commit, PullRequest, AuditEvent.
4. F0.4 demo repo: `adp-demo-repo` with BUG-001..003, issues filed, `main` protected; `evals/cases/BUG-001/` with oracle test.
5. F1.1 GitHub adapter (fine-grained PAT): get repo, get issue, get tarball, create branch, create commit from files, open PR, plus a fake.
6. F1.2 + F1.3: register repo (CLI script), sync issues → Tasks (idempotent).
7. F2.1–F2.3: sandbox interface + Docker provider (limits, non-root, no mounts) + tarball materialization + baseline git commit.
8. F2.4–F2.5: `npm ci` (network on), approved `test` command (network off), Vitest JSON parsing, timeouts.
9. F2.6: destroy on `finish_run` + startup reaper for orphaned containers.
10. F3.0–F3.1: static API key → agent, grants, executor pipeline, `tool_calls` recording, structured errors.
11. F3.2–F3.4: read tools with path policy, run lifecycle + plan gate, write/edit tools.
12. F3.5 (tests only) + F3.6: `run_tests`, `get_git_diff`, `create_commit`, `open_pull_request` (idempotent).
13. F3.7: scripted agent + E2E test (fake GitHub in CI; real GitHub via `npm run e2e:live`).
14. Write `001`…`00N` lifecycle entries as each lands.

### Intentionally deferred out of M1

MCP transport (Ph4) · lint/typecheck tools (same mechanism as tests; added right after) · full verification pipeline and fail-to-pass check (Ph6) · risk engine (Ph7) · credential rotation/GitHub App (Ph5) · dashboard, Sentry, PostHog (Ph8) · any LLM (Ph9) · webhooks/real-time issue sync · job queue · network egress allowlist · gVisor.

### M1 is complete when

- [ ] `npm run e2e` (fake GitHub) passes in CI, and `npm run e2e:live` opened a real PR on `adp-demo-repo` that fixes BUG-001 with a regression test. The PR link is recorded in the lifecycle entry.
- [ ] The hidden oracle test for BUG-001 passes against the PR branch.
- [ ] The `tool_calls` table shows the complete sequence for that run with durations, and one SQL query reconstructs the run timeline.
- [ ] Security suite green: path-traversal corpus rejected; a call without/with wrong key gets `UNAUTHENTICATED`; an agent without `repo:write` gets `PERMISSION_DENIED`; `write_file` before `submit_plan` gets `PLAN_REQUIRED`; no tool can target `main`.
- [ ] Failure injection green: `open_pull_request` retried with the same idempotency key creates exactly one PR; a test that loops forever produces `COMMAND_TIMEOUT` and the container is gone afterwards; killing the server mid-run leaves no container after restart (reaper).
- [ ] `docker ps -a` shows zero sandbox containers after the E2E run.
- [ ] You can explain, without notes, why the sandbox never has a GitHub token.

---

## M. Decisions (2026-12-06)

| #   | Question                              | Decision           | Consequence                                                                                                                                                                     |
| --- | ------------------------------------- | ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Accept the eight recommended changes? | **Yes, all eight** | They're part of the plan as written.                                                                                                                                            |
| 2   | LLM for the Phase 9 reference agent   | **Claude API**     | The model is configurable. Evals compare at least two models (e.g. `claude-sonnet-5-5` vs `claude-opus-5-5`).                                                                   |
| 3   | Demo repo visibility                  | **Private**        | The credential path is exercised in M1: the tarball download needs `contents:read`. Recruiters can't see the repo, so the hosted demo (§N) must show the PRs and diffs instead. |
| 4   | Hosting                               | **Hosted**         | Adds §N and roadmap feature F8.4. Moves auth hardening (F5.1–F5.3) and sandbox hardening (F11.4) to before going online.                                                        |
| 5   | Time budget                           | **1–2 hours/week** | Adds §O: subtasks are sliced to one session each, and the scope is cut honestly.                                                                                                |

---

## N. Hosted deployment

**What "hosted" means here.** The hosted demo is a public, **read-only** showcase plus a private operator area. It isn't a service that strangers can use.

| Surface                   | Who                               | Can do                                                                                                               |
| ------------------------- | --------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Public showcase           | Anyone with the link (recruiters) | View recorded runs: tool-call timeline, plan, verification results, risk, diff, eval reports. **Cannot start runs.** |
| Operator area             | You (single admin, GitHub OAuth)  | Sync issues, start runs, approve high-risk changes, manage agents and grants                                         |
| Agent endpoint (MCP/HTTP) | Agents holding a key you issued   | The tool API, as designed                                                                                            |

**Why the public can't trigger runs.** Every run starts a sandbox that runs code, uses LLM tokens (Phase 9+), and writes to GitHub. A public trigger means a stranger spends your money and executes code on your server. It would also force abuse protection that teaches little. Showing recorded runs gives a recruiter everything they need to judge the work.

**Shape.**

```
Internet ──HTTPS──► reverse proxy (TLS) ──► platform server ──► Postgres (managed or same VM)
                                                   │
                                                   └──► Docker daemon + gVisor runtime ──► sandboxes
                                                                    (egress: npm registry only during install)
```

- **Where:** a single Linux VM you control. Sandboxes need a container runtime the platform can drive directly, and most app-hosting platforms don't give you one. The provider gets chosen in an ADR when F8.4 starts. The `SandboxProvider` interface (F2.1) also allows swapping to a managed sandbox service later without touching tools.
- **Secrets:** the GitHub App private key, the Anthropic API key, and the DB URL live in the VM's secret store or env, are never in the repo, and never enter a sandbox.
- **Cost guardrails:** max concurrent sandboxes = 2; per-run budgets (F5.2); an LLM spend cap on the Anthropic account.

**What hosting pulls forward (prerequisites for F8.4):**

1. F5.1–F5.3: credential lifecycle, grants/budgets, and the GitHub App instead of a long-lived PAT on a public server.
2. F11.4: gVisor + egress allowlist. Plain Docker on an internet-facing box is not acceptable.
3. F8.1: Sentry, so you find out when the hosted system breaks.
4. F8.3: the dashboard, split into the public read-only showcase and the authenticated operator pages.

---

## O. Pacing at 1–2 hours/week

I've assumed **per week**. If you meant per day, multiply the speed by about five and keep the same order.

**Session-sized subtasks.** Every subtask is sliced to fit **one 60–90 minute session**, including the VibeWise/review/lifecycle steps. A session that runs out of time ends with the pstack **pause safely** playbook and a "where I stopped" note in the lifecycle block, never with uncommitted, half-understood code.

**A lighter workflow for small subtasks.** The full 12-step workflow (§J) applies to anything touching `core`, `contracts`, auth, sandbox, or GitHub writes. For low-risk subtasks (docs, test fixtures, scaffolding), use: understand → implement + tests → verify → CodeRabbit → merge → lifecycle line. Running every step on every change would use up the hours you have.

**Honest scope at this pace.**

| Cut                    | Contents                                                                                                                                                                          | Rough sessions | Rough calendar   |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------- | ---------------- |
| **M1**                 | Phases 0–3 vertical slice (§L)                                                                                                                                                    | ~25            | ~4–6 months      |
| **M2 "Agent-ready"**   | MCP + discovery (Ph4) + Claude Code dogfooding + lint/typecheck tools                                                                                                             | ~10            | +2–3 months      |
| **M3 "Portfolio cut"** | Auth hardening (Ph5), fail-to-pass gate (F6.2), sandbox hardening (F11.4), Sentry, showcase dashboard, hosted deploy (F8.4), reference agent + a small eval (4 cases × 5 repeats) | ~30            | +6–8 months      |
| Stretch                | Risk engine, PostHog, full evals, RAG, injection evals, multi-agent, on-call, optimization                                                                                        | —              | Only if M3 lands |

**M3 is the real portfolio target.** A hosted, hardened, evaluated single-agent platform is a strong story on its own. Phases 10–14 stay in the roadmap as documented next steps you can discuss in interviews, which is honest and still valuable.
