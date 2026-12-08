# Project Lifecycle

This is a record of what actually happened on the Agent-First Developer Platform. Plans live in [`docs/planning/`](docs/planning/) and decisions live in [`docs/adr/`](docs/adr/). This file and [`docs/lifecycle/`](docs/lifecycle/) describe only what actually happened.

| Stage | Feature file                                                            | Dates        | Status      | Summary                                                                                                                                              |
| ----- | ----------------------------------------------------------------------- | ------------ | ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0     | [000-project-definition.md](docs/lifecycle/000-project-definition.md)   | 2026-12-06   | done        | Plan written and approved; hosted target, private demo repo, Claude API, 1–2 h/week pacing                                                           |
| 1     | [001-platform-foundation.md](docs/lifecycle/001-platform-foundation.md) | 2026-12-06 → | in progress | F0.1 scaffold, toolchain, logger, CI; F0.2 contracts (errors, tools, generated agent docs); F0.3 Postgres schema (14 tables, append-only audit) done |

## Current state

- F0.1 and F0.2 are done: the workspace, CI, logger, and the `@adp/contracts` package (error model, 16 tool definitions, generated agent docs in `docs/agent/`).
- F0.3 is done: PostgreSQL 18 with 14 tables, migrations, per-test-file databases and an append-only audit log. See [data-model.md](docs/architecture/data-model.md).
- Next: F0.4, the demo repository and eval cases.

## Key decisions

- See "Decisions made during review" in [000](docs/lifecycle/000-project-definition.md). ADRs: [0001 modular monolith](docs/adr/0001-modular-monolith.md), [0002 Zod as contract source](docs/adr/0002-zod-as-contract-source.md).
