# ADR 0002 — Zod schemas are the single source of contracts

- **Status:** accepted
- **Date:** 2026-12-06
- **Feature:** F0.2a

## Context

Agents depend on stable shapes: tool inputs, outputs and errors. The same shape is needed in three forms: runtime validation, TypeScript types, and JSON Schema (for MCP `tools/list` and OpenAPI). Writing those three by hand lets them drift apart.

## Decision

- Define every agent-facing shape once, as a Zod 4 schema, in `@adp/contracts`. That package depends only on `zod`.
- Derive TypeScript types with `z.infer`.
- Generate JSON Schema from the Zod schemas (F0.2c).
- Define errors in one catalog (`ERROR_CATALOG`) that fixes each code's category, retryability, details schema and message. The builder `toolError()` strips unknown detail keys, so internal data can't leak to agents by accident.

## Consequences

- A schema change is visible in one place and caught by contract tests.
- Contracts depend on one library. If Zod were ever replaced, every schema would change.
- Refinement to PLAN §I made while implementing: "too large" errors (`FILE_TOO_LARGE`, `CONTENT_TOO_LARGE`, `DIFF_TOO_LARGE`) are `VALIDATION`, not `LIMIT`. The agent must narrow the request, and retrying the same call never helps. `LIMIT` now means rate or quota limits only, which are always retryable after waiting.
