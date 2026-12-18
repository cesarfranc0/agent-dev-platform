import { createHash } from 'node:crypto';
import type { TaskStatus } from '@adp/contracts';

// Task status rules (ROADMAP F1.3). Pure functions: every caller (issue sync,
// run start, run finish) asks here instead of writing statuses directly.
//
//   OPEN ──start run──▶ IN_PROGRESS ──PR opened, run completed──▶ DONE
//    ▲  ◀──run abandoned/failed──┘                                   │
//    │                                                              ▼
//    └──────────── issue reopened ◀── CLOSED ◀── issue closed ───────┘
//                                       ▲
//   OPEN ───────── issue closed ────────┘

const TRANSITIONS: Record<TaskStatus, readonly TaskStatus[]> = {
  OPEN: ['IN_PROGRESS', 'CLOSED'],
  IN_PROGRESS: ['OPEN', 'DONE'],
  DONE: ['CLOSED'],
  CLOSED: ['OPEN'],
};

export function canTransition(from: TaskStatus, to: TaskStatus): boolean {
  return TRANSITIONS[from].includes(to);
}

/**
 * The status a task should have after an issue sync, given whether its issue is
 * open on GitHub. A task with an agent working on it (IN_PROGRESS) is left
 * alone: the run decides how it ends, and closing the issue doesn't yank the
 * task away mid-run.
 */
export function statusAfterSync(current: TaskStatus, issueOpen: boolean): TaskStatus {
  const wanted = issueOpen ? 'OPEN' : 'CLOSED';
  if (current === wanted || current === 'IN_PROGRESS') return current;
  // DONE stays DONE while the issue is open (its PR awaits review); it becomes
  // CLOSED once the issue is closed, typically when the PR merges.
  if (current === 'DONE' && issueOpen) return current;
  return canTransition(current, wanted) ? wanted : current;
}

/** Hex SHA-256 of a text's UTF-8 bytes: the fingerprint of an issue snapshot. */
export function sha256Hex(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}
