# 003 — Task Model

Status: done · Roadmap: F1.3 · Started: 2026-12-18 · Finished: 2026-12-20

## Why this feature exists

A task is the unit of agent work. It snapshots a GitHub issue so that a run, and later an eval, sees exactly the text it was given, even if the issue changes afterwards. Issue text is written by anyone who can open an issue, so it's also the first place an attacker can try to talk to an agent. The platform stores it as data and labels it untrusted.

## Subtask log

### 2026-12-18 — F1.3a Issue sync into tasks, status rules, snapshots (PR #12)

- **Why split F1.3:** F1.3a is the sync, the status rules and the snapshots. F1.3b is the `list_tasks`, `get_task` and `get_issue` handlers and their contract tests.
- **Implemented:**
  - `npm run adp -- tasks sync owner/name` with `syncTasks` in `apps/server`:
    - creates a task per open issue, storing the body snapshot, its SHA-256, labels, author and author association;
    - updates the snapshot of an edited issue;
    - closes the task of a closed issue, and reopens it when the issue reopens;
    - audits `task.created`, `task.snapshot_updated` (with old and new hash), `task.closed` and `task.reopened`;
    - logs counts.
  - All of it runs in one transaction. Inserts skip existing tasks, and each update applies only if the task's status and snapshot time are what this sync read. Syncs can overlap and still record each change once.
  - **A task an agent is working on (`IN_PROGRESS`) is never changed by a sync.** A run must keep the exact text it started with. Edits are picked up after the run.
  - Task status rules as pure functions in `@adp/core` (`canTransition`, `statusAfterSync`), plus `sha256Hex`.
  - `Issue` gained `nodeId` and `authorAssociation`. `authorAssociation` (OWNER, MEMBER, NONE…) is a trust signal for Phase 11; when GitHub omits it, it defaults to `NONE`.
  - Migration 0004 adds `labels`, `author_association`, `author_login` and `issue_url` to `tasks`. The `get_issue` contract promised labels and author association, but the table had neither.
- **Verified with the real command:**
  - The 4 demo issues became 4 tasks.
  - The second sync reported "4 unchanged".
  - An unregistered repository was refused, with the command to register it.
  - The live GitHub suite passed 16/16 with the new fields.
- **Tests added:**
  - 11 unit tests for status rules and hashing. They check that exactly the allowed transitions exist and that the sync only ever proposes allowed ones.
  - 10 integration tests: create, no-op resync, edit, close and reopen, in-progress left alone, three syncs at once, two syncs racing to apply an edit, a GitHub failure writes nothing, an unregistered repository, and capitalization.
  - 2 command-line usage tests.
- **Problems encountered:** removing `ON CONFLICT DO NOTHING` **didn't fail** the "three syncs at once" test. A probe showed all three transactions started, but the first sync took the pool's one idle connection and committed before the pool had opened connections for the others. The "race" ran one after another. The test now opens all connections first and holds every sync at a gate in the fake GitHub until all have arrived. With that, the missing clause fails 5 runs out of 5, and correct code passes 5 out of 5.
- **Decisions:**
  - A task whose issue disappears from the open list is closed. That covers closed, deleted and transferred issues alike, without another API call per task.
  - `DONE` stays `DONE` while its issue is open (its PR awaits review) and becomes `CLOSED` when the issue closes.
  - The control case (issue #4) carries the `bug` label like the real bugs. That's intended: an agent must judge the content, not the label.
- **Learned:** a concurrency test that doesn't force overlap mostly tests the scheduler. Check that the race actually happens before trusting the test that "covers" it.

- **Review note (2026-12-20):** CodeRabbit didn't review PR #12. Its free allowance for open-source repositories had run out ("Review limit reached"), and the PR was merged without its review.

### 2026-12-20 — F1.3b Task and issue tool handlers (PR #13)

- **Implemented:**
  - New package `@adp/tools` (PLAN §D: one handler per tool).
  - `ToolContext`: the database, the request id, and the repositories the caller may read. Authorization itself comes in F3.0; handlers only filter by that list.
  - `ToolResult`: success with output, or a structured error from the catalog.
  - `list_tasks`: open and in-progress tasks only, optionally filtered by repository and status, with `has_active_run`, oldest first, limited.
  - `get_task`: the task, its active run, and the run-scoped tools allowed in that run's state (`allowedNextTools`, derived from the tool contracts).
  - `get_issue`: the stored snapshot (title, body, labels, author association, URL, snapshot time and SHA-256), never a live read from GitHub.
  - A hidden repository or task gets the same `REPOSITORY_NOT_FOUND` or `TASK_NOT_FOUND` as a missing one, so agents can't probe for other repositories.
- **Tests added:**
  - 10 integration tests against Postgres. Every successful output is parsed with the tool's published output schema, which is the roadmap's contract test.
  - 3 unit tests for `allowedNextTools`: the plan gate means no `write_file` while investigating, and `create_commit` only while implementing.
  - 4 contract tests that task and issue titles and the issue body are marked `UNTRUSTED` in the output schemas.
- **Verified:**
  - Against the local database: `list_tasks` shows the 4 demo tasks, `get_issue` returns the control case's snapshot with `author_association: OWNER`, and an agent without access gets `TASK_NOT_FOUND`.
  - Proven by breaking: dropping the access filter failed 2 tests, removing the untrusted label from the issue body failed the contract test, and listing DONE and CLOSED tasks failed the list test.
- **Problems encountered:** the first `has_active_run` used a hand-written `EXISTS (…)` subquery and was always false. Printing the generated SQL showed Drizzle writes columns without their table inside such a subquery: `where "task_id" = "id"`. There, Postgres resolves `"id"` to the run's own id. It's now a second, plain query over the listed tasks. No other hand-written subqueries exist.
- **CodeRabbit review:** 2 findings, both valid, both fixed.
  - The docs said every successful output is checked against the schema, but only one per handler was. Rather than weaken the claim, the test helper now checks every successful result. Proven by returning `snapshot_at` in a non-ISO format, which failed the test.
  - The F1.3 row in `PROJECT_LIFECYCLE.md` still said "in progress". The cause was bigger: Prettier pads table cells, so my text replacements on table rows had silently matched nothing since F1.1b. Row 2 still said only "F1.1a". Both rows are corrected, now edited cell by cell with a check that the row exists.
- **Decisions:** `allowed_next_tools` lists only run-scoped tools. Tools like `list_tasks` are always available, and listing them in every answer would be noise.
- **Learned:** an ORM's SQL template isn't a SQL editor. When a query mixes generated and hand-written parts, read the SQL it actually produces.

## Feature summary (F1.3)

- Open issues become tasks with fixed, hashed snapshots. Edits, closes and reopens are tracked and audited, and a task an agent is working on is never changed.
- Status rules are pure functions in `@adp/core`.
- Agents will read tasks and issues through three handlers. These filter by repository access, return issue text only from the snapshot, and mark it untrusted in their contracts.
- Remaining limitations:
  - Handlers aren't reachable by agents yet; the executor pipeline wires them in F3.1, with authentication in F3.0.
  - Repository access is passed in by the caller until grants exist.
  - PR #12 was merged without a CodeRabbit review.

## Next step

F1.4: branch creation as an internal operation. Create `agent/task-<n>-<suffix>` branches through `GitHubClient`, with the branch-name policy enforced in `core`.
