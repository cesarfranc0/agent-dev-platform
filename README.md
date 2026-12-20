# Agent-First Developer Platform

A layer on top of GitHub that lets an AI coding agent take a GitHub issue to a verified pull request, using typed, permissioned tools and throwaway sandboxes. A human always merges.

This is a learning and portfolio project. See [`docs/planning/PLAN.md`](docs/planning/PLAN.md) for the design, and [`PROJECT_LIFECYCLE.md`](PROJECT_LIFECYCLE.md) for what has actually been built so far.

## Getting started

You need Node.js 26 (the version is pinned in `.nvmrc`).

```sh
nvm use          # switches to the Node version in .nvmrc
npm ci           # installs exactly what package-lock.json lists
npm run db:up    # starts Postgres in Docker (needs a container runtime, e.g. OrbStack)
npm run verify   # typecheck → lint → format check → unit → contract → integration tests
```

Copy `.env.example` to `.env` to run `npm run db:migrate` against the development database. To register a repository the platform may work on (an operator action; it needs `GITHUB_TOKEN`):

```sh
npm run adp -- repo add cesarfranc0/adp-demo-repo
npm run adp -- tasks sync cesarfranc0/adp-demo-repo   # open issues become tasks
```

`npm run verify` stops at the first failing step. CI runs the same command on every pull request.

## Layout

| Path                 | What lives there                                                           |
| -------------------- | -------------------------------------------------------------------------- |
| `apps/server`        | Composition root; for now the operator command line (`npm run adp`)        |
| `packages/core`      | Pure domain logic and shared utilities (logger for now)                    |
| `packages/contracts` | Agent-facing schemas: tools, errors, scopes, run states                    |
| `packages/db`        | Postgres schema, migrations and test-database helpers                      |
| `packages/tools`     | One handler per agent tool (wired to agents in Phase 3)                    |
| `packages/github`    | `GitHubClient` interface and in-memory fake                                |
| `packages/evals`     | Eval case schema and loader                                                |
| `evals/cases`        | Eval cases: hidden oracle tests and reference fixes                        |
| `scripts`            | Code generation, migrations, eval-case validation                          |
| `docs/agent`         | Generated agent-facing docs (`npm run generate`)                           |
| `docs/planning`      | The approved plan and roadmap                                              |
| `docs/lifecycle`     | What actually happened, one file per feature (`_template.md` to start one) |
| `docs/overview`      | Plain-language project overview, published as a page after every push      |
| `docs/adr`           | Architecture decision records (`_template.md` to start one)                |
| `.github/workflows`  | CI                                                                         |

More packages are added by the roadmap feature that first needs them.

## Test naming

Test files end in `.unit.test.ts`, `.contract.test.ts` or `.integration.test.ts`. Each category runs on its own, for example `npm run test:unit`. Files ending in `.live.test.ts` call real external services: `npm run test:live` needs `GITHUB_TOKEN` (see `.env.example`), and runs nightly in CI, never in `verify`.
