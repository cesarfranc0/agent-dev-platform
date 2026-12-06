# 000 — Project Definition

Status: done Roadmap: Phase 0 (planning) Started: 2026-12-06 Finished: 2026-12-06

## Why this stage exists

Before writing any code, I wanted a plan I could defend in an interview: what the platform is, who uses it, how it stays safe, and how to tell whether it works.

## What happened

- Wrote a brief for an "agent-first developer platform", inspired by Y Combinator's "Make Something Agents Want". It's a layer on top of GitHub that lets one AI coding agent turn a GitHub issue into a verified pull request through typed, permissioned, sandboxed tools.
- Drafted the plan with Claude Code: [`docs/planning/PLAN.md`](../planning/PLAN.md) and [`docs/planning/ROADMAP.md`](../planning/ROADMAP.md).
- Reviewed it and approved it the same day. No code exists yet.

## Original problem

Coding agents today get broad human credentials, run repository code on machines that hold secrets, receive vague errors, follow no enforced process, and aren't measured.

## Initial architecture

A modular monolith in TypeScript. The pieces: MCP and HTTP adapters → agent gateway (authentication) → tool executor (validate, authorize, check state gates, execute, record) → repository, verification and run services → GitHub adapter and Docker sandbox provider. Postgres holds platform state and the audit trail. GitHub stays the source of truth.

## Decisions made during review

- Accepted all eight changes Claude proposed to the original brief:
  1. Minimal agent authentication moves into Phase 3.
  2. Structured logging starts in Phase 0.
  3. A failing test is a result, not an error.
  4. Commits go through the GitHub API, so the sandbox holds no credentials.
  5. A state machine enforces the plan and verification gates.
  6. A scripted agent comes before the LLM agent.
  7. The dashboard is deferred to Phase 8.
  8. Docker is documented as an imperfect boundary.
- The Phase 9 reference agent uses the **Claude API**.
- The demo repository is **private**.
- The platform will be **hosted**, as a public read-only showcase plus a private operator area. This moved auth hardening and sandbox hardening (gVisor, egress allowlist) ahead of deployment.
- The time budget is **1–2 hours/week**. Subtasks are sliced to one session each. The realistic target is milestone M3, the "portfolio cut". Phases 10–14 are stretch goals.

## Assumptions

- Single operator (me). No multi-tenant concerns.
- v1 only supports TypeScript/Node/npm repositories. The first target is my own demo repo.
- Plain Docker isolation is acceptable for local development only.

## Technologies selected (planned, not yet used)

TypeScript, Node.js LTS, npm workspaces, Zod, PostgreSQL + Drizzle, Vitest, Octokit, Docker (gVisor before hosting), MCP TypeScript SDK, Claude API, Sentry, PostHog, Next.js (dashboard only).

## Open questions

- VM provider and managed vs self-run Postgres for hosting (an ADR when F8.4 starts).
- Whether to make a public mirror of the demo repo later for portfolio visibility.

## Learned

- Several "AI" problems turned out to be ordinary engineering problems once I wrote them down: retries need idempotency, and "reproduce first" needs a state machine.

## Next step

F0.1, the repository scaffold: start with step 1 of the development workflow (write my own explanation of the approach before any code).
