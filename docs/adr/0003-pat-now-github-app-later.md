# ADR 0003 — A fine-grained token now, a GitHub App later

- **Status:** accepted
- **Date:** 2026-12-17
- **Feature:** F1.1b

## Context

The platform needs a credential to read issues and to create branches, commits and pull requests. GitHub offers three options: a classic personal access token, a fine-grained personal access token, and a GitHub App.

- A **classic token** can reach every repository the user can, with coarse scopes. Too much power for an agent platform.
- A **fine-grained token** is limited to chosen repositories and chosen permissions, and it expires. It still acts as the user, lives as a long-lived secret, and shares the user's rate limit.
- A **GitHub App** gets short-lived installation tokens (one hour), acts as its own bot identity, and has its own rate limit. It needs an app registration, a private key and token-exchange code.

For M1 the platform runs on one laptop against two repositories the developer owns.

## Decision

- Use a **fine-grained token** until the platform is hosted.
  - Repository access: only `adp-demo-repo` and `adp-github-suite`.
  - Permissions: Contents read/write, Pull requests read/write, Issues read, Metadata read. No Administration, no Workflows, no Actions.
  - Expires after 90 days.
- CI's nightly suite uses a **separate token** limited to `adp-github-suite`, so either one can be revoked without breaking the other.
- The token is read from `GITHUB_TOKEN` at startup (failing fast if missing), handed only to Octokit, never logged, never stored in the database and never passed to a sandbox.
- Move to a **GitHub App** in F5.3, before the hosted demo (F8.4) runs on a public server.

## Consequences

- Commits and PRs appear as made by the developer's account, not a bot. Branch protection still stops the token from reaching `main` without a PR, and the platform has no merge tool.
- A leaked token is limited to two repositories and to 90 days. A check showed the token can't write to `agent-dev-platform` ("Resource not accessible by personal access token").
- The token must be renewed by hand every 90 days, and the nightly run fails when it expires. That failure is the reminder.
- All GitHub calls go through `GitHubClient`, so switching to an App changes how the client is created, not the tools.
