# Project Lifecycle

This is a record of what actually happened on the Agent-First Developer Platform. Plans live in [`docs/planning/`](docs/planning/) and decisions live in [`docs/adr/`](docs/adr/). This file and [`docs/lifecycle/`](docs/lifecycle/) describe only what actually happened.

| Stage | Feature file                                                            | Dates                   | Status      | Summary                                                                                                                                                               |
| ----- | ----------------------------------------------------------------------- | ----------------------- | ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0     | [000-project-definition.md](docs/lifecycle/000-project-definition.md)   | 2026-12-06              | done        | Plan written and approved; hosted target, private demo repo, Claude API, 1–2 h/week pacing                                                                            |
| 1     | [001-platform-foundation.md](docs/lifecycle/001-platform-foundation.md) | 2026-12-06 → 2026-12-07 | done        | Phase 0: scaffold and CI, contracts (16 tools, 41 errors), Postgres schema (14 tables, append-only audit), demo repo with 4 validated eval cases, lifecycle templates |
| 2     | [002-github-integration.md](docs/lifecycle/002-github-integration.md)   | 2026-12-13 →            | in progress | F1.1 GitHub adapter (fake + Octokit client, live suite against github.com); F1.2 repository registration; F1.4 agent branches; F1.5a commits                          |
| 3     | [003-task-model.md](docs/lifecycle/003-task-model.md)                   | 2026-12-18 → 2026-12-20 | done        | F1.3 issues become tasks (snapshots, status rules, audit) and the task/issue tool handlers                                                                            |

## Current state

- Phase 0 (platform foundation) is done. See [001](docs/lifecycle/001-platform-foundation.md).
- F1.1 is done: `@adp/github` has a fake and a real Octokit client, and both pass the same behavior suite. The real one runs nightly against [`adp-github-suite`](https://github.com/cesarfranc0/adp-github-suite). See [002](docs/lifecycle/002-github-integration.md).
- F1.2 is done: `npm run adp -- repo add owner/name` registers a repository and its approved commands (argv arrays, allowlisted executables). The demo repo is registered locally.
- F1.3 is done: `npm run adp -- tasks sync owner/name` turns open issues into tasks with fixed, hashed snapshots, and `@adp/tools` has the `list_tasks`, `get_task` and `get_issue` handlers (not reachable by agents until F3.1). See [003](docs/lifecycle/003-task-model.md).
- F1.4 is done: the platform creates `agent/task-<issue>-<suffix>` branches through `createRunBranch`, and a policy in `core` refuses any other branch. One test branch exists on the demo repo.
- F1.5a is done: `createRunCommit` commits through the GitHub API under a commit policy in `core` (no workflow or `.git` files, size limits), and a retry never makes a second commit. No agent runs yet.
- A plain-language overview is kept in [`docs/overview/project-overview.html`](docs/overview/project-overview.html) and republished after every push.
- Next: F1.5b (pull requests through the GitHub API).

## Key decisions

- See "Decisions made during review" in [000](docs/lifecycle/000-project-definition.md). ADRs: [0001 modular monolith](docs/adr/0001-modular-monolith.md), [0002 Zod as contract source](docs/adr/0002-zod-as-contract-source.md), [0003 fine-grained token now, GitHub App later](docs/adr/0003-pat-now-github-app-later.md).
