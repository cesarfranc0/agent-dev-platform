# 003 — Task Model

Status: in progress · Roadmap: F1.3 · Started: 2026-12-18 · Finished: —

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

## Next step

F1.3b: the `list_tasks`, `get_task` and `get_issue` handlers against this table, with issue text marked untrusted in their output, plus contract tests for the three tools.
