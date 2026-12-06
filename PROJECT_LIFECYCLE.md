# Project Lifecycle

This is a record of what actually happened on the Agent-First Developer Platform. Plans live in [`docs/planning/`](docs/planning/) and decisions live in [`docs/adr/`](docs/adr/). This file and [`docs/lifecycle/`](docs/lifecycle/) describe only what actually happened.

| Stage | Feature file                                                            | Dates        | Status      | Summary                                                                                    |
| ----- | ----------------------------------------------------------------------- | ------------ | ----------- | ------------------------------------------------------------------------------------------ |
| 0     | [000-project-definition.md](docs/lifecycle/000-project-definition.md)   | 2026-12-06   | done        | Plan written and approved; hosted target, private demo repo, Claude API, 1–2 h/week pacing |
| 1     | [001-platform-foundation.md](docs/lifecycle/001-platform-foundation.md) | 2026-12-06 → | in progress | F0.1 scaffold, toolchain, logger and CI done                                               |

## Current state

- F0.1 is done: the workspace, toolchain, logger and CI are in place, and CI passes on the private GitHub repo.
- Next: F0.2, contracts and the structured error model.

## Key decisions

- See "Decisions made during review" in [000](docs/lifecycle/000-project-definition.md). There are no ADRs yet. The first ones (`0001-modular-monolith`, `0002-zod-as-contract-source`) arrive with F0.1/F0.2.
