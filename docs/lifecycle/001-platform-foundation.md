# 001 — Platform Foundation

Status: in progress · Roadmap: F0.1–F0.5 · Started: 2026-12-06 · Finished: —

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

## Next step

F0.2, contracts and the structured error model.
