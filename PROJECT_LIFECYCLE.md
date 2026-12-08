# Project Lifecycle

This is a record of what actually happened on the Agent-First Developer Platform. Plans live in [`docs/planning/`](docs/planning/) and decisions live in [`docs/adr/`](docs/adr/). This file and [`docs/lifecycle/`](docs/lifecycle/) describe only what actually happened.

| Stage | Feature file                                                            | Dates                   | Status | Summary                                                                                                                                                               |
| ----- | ----------------------------------------------------------------------- | ----------------------- | ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0     | [000-project-definition.md](docs/lifecycle/000-project-definition.md)   | 2026-12-06              | done   | Plan written and approved; hosted target, private demo repo, Claude API, 1–2 h/week pacing                                                                            |
| 1     | [001-platform-foundation.md](docs/lifecycle/001-platform-foundation.md) | 2026-12-06 → 2026-12-07 | done   | Phase 0: scaffold and CI, contracts (16 tools, 41 errors), Postgres schema (14 tables, append-only audit), demo repo with 4 validated eval cases, lifecycle templates |

## Current state

- Phase 0 (platform foundation) is done: workspace, CI, contracts, database, eval cases and lifecycle templates. See [001](docs/lifecycle/001-platform-foundation.md).
- Nothing talks to GitHub or runs an agent yet.
- New feature files and ADRs start from [`docs/lifecycle/_template.md`](docs/lifecycle/_template.md) and [`docs/adr/_template.md`](docs/adr/_template.md). A unit test checks that both are numbered and linked here.
- Next: Phase 1, starting with F1.1 (GitHub adapter).

## Key decisions

- See "Decisions made during review" in [000](docs/lifecycle/000-project-definition.md). ADRs: [0001 modular monolith](docs/adr/0001-modular-monolith.md), [0002 Zod as contract source](docs/adr/0002-zod-as-contract-source.md).
