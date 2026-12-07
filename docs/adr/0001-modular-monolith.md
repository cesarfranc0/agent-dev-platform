# ADR 0001 — Modular monolith in one npm workspace

- **Status:** accepted
- **Date:** 2026-12-06
- **Feature:** F0.1

## Context

The platform has clear parts: transport adapters, the gateway, the tool executor, and adapters for GitHub, the sandbox and the database. It's built by one person in 1–2 hours a week. Microservices would add network calls, deployment pipelines and failure modes that teach little and slow everything down.

## Decision

Build one deployable Node.js process. Split its code into npm workspace packages (`contracts`, `core`, `db`, `github`, `sandbox`, `tools`, `apps/server`), and enforce dependency direction with a boundary test (`test/boundaries.unit.test.ts`).

## Consequences

- Local development and tests need no service orchestration.
- The boundaries are real and checked in CI, so a part could be split into its own service later if a measured need appears.
- Everything shares one process, so a crash in one module affects all of them. That's acceptable for v1.
