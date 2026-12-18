import { TASK_STATUSES, type TaskStatus } from '@adp/contracts';
import { describe, expect, it } from 'vitest';
import { canTransition, sha256Hex, statusAfterSync } from './task-status.ts';

describe('task status transitions', () => {
  const allowed: Array<[TaskStatus, TaskStatus]> = [
    ['OPEN', 'IN_PROGRESS'],
    ['OPEN', 'CLOSED'],
    ['IN_PROGRESS', 'OPEN'],
    ['IN_PROGRESS', 'DONE'],
    ['DONE', 'CLOSED'],
    ['CLOSED', 'OPEN'],
  ];
  const key = ([a, b]: [TaskStatus, TaskStatus]) => `${a}→${b}`;
  const every = TASK_STATUSES.flatMap((a) =>
    TASK_STATUSES.map((b) => [a, b] as [TaskStatus, TaskStatus]),
  );

  it('allows exactly the transitions in the diagram', () => {
    const actual = every.filter(([a, b]) => canTransition(a, b)).map(key);
    expect(actual.sort()).toEqual(allowed.map(key).sort());
  });

  it('never "transitions" a status to itself', () => {
    for (const s of TASK_STATUSES) expect(canTransition(s, s)).toBe(false);
  });
});

describe('statusAfterSync', () => {
  it.each([
    ['OPEN', true, 'OPEN'],
    ['OPEN', false, 'CLOSED'],
    ['CLOSED', true, 'OPEN'], // reopened
    ['CLOSED', false, 'CLOSED'],
    ['DONE', true, 'DONE'], // PR open, awaiting review
    ['DONE', false, 'CLOSED'], // issue closed, e.g. the PR merged
    ['IN_PROGRESS', true, 'IN_PROGRESS'],
    ['IN_PROGRESS', false, 'IN_PROGRESS'], // the run decides, not the sync
  ] as const)('%s with the issue open=%s → %s', (current, open, expected) => {
    expect(statusAfterSync(current, open)).toBe(expected);
  });

  it('only ever proposes allowed transitions', () => {
    for (const s of TASK_STATUSES)
      for (const open of [true, false]) {
        const next = statusAfterSync(s, open);
        expect(next === s || canTransition(s, next), `${s} open=${open}`).toBe(true);
      }
  });
});

describe('sha256Hex', () => {
  it('matches a known digest and is sensitive to every byte', () => {
    expect(sha256Hex('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(sha256Hex('Login fails')).not.toBe(sha256Hex('Login fails '));
    expect(sha256Hex('café')).toBe(sha256Hex('café'));
    expect(sha256Hex('café')).toMatch(/^[0-9a-f]{64}$/);
  });
});
