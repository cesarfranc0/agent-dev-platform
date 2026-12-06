# Agent-First Developer Platform

A layer on top of GitHub that lets an AI coding agent take a GitHub issue to a verified pull request, using typed, permissioned tools and throwaway sandboxes. A human always merges.

This is a learning and portfolio project. See [`docs/planning/PLAN.md`](docs/planning/PLAN.md) for the design, and [`PROJECT_LIFECYCLE.md`](PROJECT_LIFECYCLE.md) for what has actually been built so far.

## Getting started

You need Node.js 26 (the version is pinned in `.nvmrc`).

```sh
nvm use          # switches to the Node version in .nvmrc
npm ci           # installs exactly what package-lock.json lists
npm run verify   # typecheck → lint → format check → unit → contract → integration tests
```

`npm run verify` stops at the first failing step. CI runs the same command on every pull request.

## Layout

| Path                | What lives there                                        |
| ------------------- | ------------------------------------------------------- |
| `packages/core`     | Pure domain logic and shared utilities (logger for now) |
| `docs/planning`     | The approved plan and roadmap                           |
| `docs/lifecycle`    | What actually happened, one file per feature            |
| `.github/workflows` | CI                                                      |

More packages are added by the roadmap feature that first needs them.

## Test naming

Test files end in `.unit.test.ts`, `.contract.test.ts` or `.integration.test.ts`. Each category runs on its own, for example `npm run test:unit`.
