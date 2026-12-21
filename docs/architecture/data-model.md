# Data model

The platform's PostgreSQL schema, defined in [`packages/db/src/schema.ts`](../../packages/db/src/schema.ts). GitHub stays the source of truth for code, branches, commits and pull requests; these tables hold only what the platform needs to run agents safely and to explain afterwards what happened.

A unit test (`packages/db/src/data-model-doc.unit.test.ts`) fails if a table is added to the schema but not to this diagram, or the other way round.

```mermaid
erDiagram
  repositories ||--o{ tasks : "issues become"
  repositories ||--o{ agent_grants : "grants access to"
  repositories ||--o{ pull_requests : "receives"
  agents ||--o{ agent_credentials : "authenticates with"
  agents ||--o{ agent_grants : "is granted"
  agents ||--o{ agent_runs : "performs"
  agents ||--o{ tool_calls : "makes"
  tasks ||--o{ agent_runs : "is attempted by"
  agent_runs ||--o{ run_plans : "plans"
  agent_runs |o--o{ tool_calls : "contains"
  agent_runs ||--o{ sandbox_sessions : "runs in"
  sandbox_sessions ||--o{ command_executions : "executes"
  tool_calls |o--o{ command_executions : "causes"
  agent_runs ||--o{ verification_runs : "is verified by"
  tool_calls |o--o{ verification_runs : "produces"
  agent_runs ||--o{ commits : "creates"
  agent_runs ||--o| pull_requests : "opens"
  agent_runs |o--o{ audit_events : "is recorded in"

  repositories {
    text id PK "repo_…"
    bigint github_repo_id UK
    text owner
    text name
    jsonb commands "approved argv per command"
  }
  agents {
    text id PK "agent_…"
    text name UK
    text kind "external | reference | scripted"
    text status "active | disabled"
  }
  agent_credentials {
    text id PK "cred_…"
    text agent_id FK
    text key_prefix UK
    text key_hash "plaintext never stored"
  }
  agent_grants {
    text id PK "grant_…"
    text agent_id FK
    text repository_id FK
    text[] scopes "known scopes only"
  }
  tasks {
    text id PK "task_…"
    text repository_id FK
    int issue_number "unique per repository"
    text body_snapshot "fixed text for runs and evals; untrusted"
    text body_sha256
    text author_association "OWNER, MEMBER, NONE…"
    text status
  }
  agent_runs {
    text id PK "run_…"
    text task_id FK "one active run per task"
    text agent_id FK
    text state
    text branch_name "unique"
  }
  run_plans {
    text id PK "plan_…"
    text run_id FK
    int version "unique per run"
    jsonb reproduction
  }
  tool_calls {
    text id PK "call_…"
    text agent_id FK
    text run_id FK "null if not run-scoped"
    text tool_name
    text status "ok | error"
    text error_code "set exactly when status = error"
    text idempotency_key "one successful call per key"
  }
  sandbox_sessions {
    text id PK "sbx_…"
    text run_id FK "one live sandbox per run"
    text provider
    text status
    text image_digest
  }
  command_executions {
    text id PK "cmd_…"
    text sandbox_session_id FK
    text tool_call_id FK
    text[] argv "never a shell string"
    int exit_code
    boolean timed_out
  }
  verification_runs {
    text id PK "vr_…"
    text run_id FK
    text tool_call_id FK
    text kind
    text status
    text workspace_tree_hash "exact code verified"
  }
  commits {
    text id PK "commit_…"
    text run_id FK
    text sha UK
    text tree_hash
  }
  pull_requests {
    text id PK "pr_…"
    text run_id FK "one per run"
    text repository_id FK
    int number "unique per repository"
    text state "cached from GitHub"
  }
  audit_events {
    text id PK "evt_…"
    text actor_type "agent | human | system"
    text action "object.verb"
    text target_type
    text target_id
    text run_id FK
  }
```

## Rules the database enforces

These rules also get checked in application code, where they produce friendly errors. The database copies are there because two requests arriving at the same moment can both pass a check in code. Only a constraint stops both from succeeding.

| Rule                                                 | Mechanism                                                                                      | Why                                                                                                                     |
| ---------------------------------------------------- | ---------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| One registration per GitHub repository               | `UNIQUE (github_repo_id)`, plus a unique index on `lower(owner), lower(name)` (migration 0003) | Registering twice is a no-op; a recreated repository can't reuse a registered name, even with different capitalization. |
| One task per GitHub issue                            | `UNIQUE (repository_id, issue_number)`                                                         | Syncing issues twice never duplicates work.                                                                             |
| At most one active run per task                      | Partial unique index on `agent_runs(task_id)` for active states                                | Two agents never work on the same task at once.                                                                         |
| A branch belongs to one run                          | Unique index on `agent_runs(branch_name)` (migration 0005)                                     | Two runs never push to the same branch; a name collision moves the second run to a longer name.                         |
| One commit per idempotency key in a run              | `UNIQUE (run_id, idempotency_key)` on `commits` (migration 0006)                               | A retried `create_commit` returns the recorded commit instead of making a second one.                                   |
| At most one live sandbox per run                     | Partial unique index on `sandbox_sessions(run_id)` for `creating` and `ready`                  | A leaked or duplicate container is caught at insert time.                                                               |
| One successful call per idempotency key              | Partial unique index on `tool_calls` where `status = 'ok'`                                     | A retried `create_commit` can't record two commits. Failed calls may be retried with the same key.                      |
| An error always has a code, and a success never does | `CHECK ((status = 'error') = (error_code IS NOT NULL))`                                        | Evals can count failures by code without guessing.                                                                      |
| One pull request per run                             | `UNIQUE (run_id)` on `pull_requests`                                                           | Matches the `PULL_REQUEST_EXISTS` error.                                                                                |
| Only known states, statuses and scopes               | `CHECK` constraints built from the contract constants                                          | The database and the API share one list.                                                                                |
| The audit log is append-only                         | Trigger rejecting `UPDATE`, `DELETE` and `TRUNCATE` (migration 0002)                           | History can't be rewritten by a bug or by compromised application code.                                                 |
| History is never deleted by cascade                  | Foreign keys without `ON DELETE CASCADE`                                                       | Deleting something still referenced fails instead of silently removing records.                                         |

## What isn't constrained, on purpose

- **`tool_calls.tool_name` and `error_code`** are checked in code, not by `CHECK` constraints. They change often, and a database list would need a migration for every new error code.
- **`command_executions.command_key`** is free text until Phase 2 settles which commands exist.

## Not here yet

- `verification_steps` (Phase 6, full verification pipeline)
- `risk_assessments` and `approvals` (Phase 7)
