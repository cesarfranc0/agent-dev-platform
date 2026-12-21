import { describe, expect, it } from 'vitest';
import { listFiles, readFile, runTests, startRun, submitPlan } from './tools.ts';

describe('tool input schemas', () => {
  it('fill in documented defaults', () => {
    expect(listFiles.input.parse({ run_id: 'run_1' })).toEqual({
      run_id: 'run_1',
      path: '.',
      recursive: false,
      max_entries: 200,
    });
  });

  it('reject unknown types and out-of-range values', () => {
    expect(readFile.input.safeParse({ run_id: 'run_1', path: 'a.ts', start_line: 0 }).success).toBe(
      false,
    );
    expect(listFiles.input.safeParse({ run_id: 'run_1', max_entries: 5000 }).success).toBe(false);
    expect(readFile.input.safeParse({ run_id: 'run_1', path: '' }).success).toBe(false);
  });

  it('require a long enough idempotency key on GitHub-changing tools', () => {
    expect(startRun.input.safeParse({ task_id: 't1', idempotency_key: 'short' }).success).toBe(
      false,
    );
    expect(
      startRun.input.safeParse({ task_id: 't1', idempotency_key: 'run-attempt-1' }).success,
    ).toBe(true);
  });

  it.each(['attempt 1x', 'attempt-1\nPlatform-Run: x', 'attempt/1/x', 'clé-unique-1'])(
    'reject idempotency key %j (keys end up in commit trailers)',
    (key) => {
      expect(startRun.input.safeParse({ task_id: 't1', idempotency_key: key }).success).toBe(false);
    },
  );

  it('accept a UUID or a namespaced key', () => {
    for (const key of ['2f1c9a0e-8b3d-4c56-9e7f-0123456789ab', 'commit:fix-login.v2_1']) {
      expect(startRun.input.safeParse({ task_id: 't1', idempotency_key: key }).success).toBe(true);
    }
  });

  describe('submit_plan reproduction evidence', () => {
    const base = {
      run_id: 'run_1',
      summary: 'Normalize email case before lookup.',
      root_cause_hypothesis: 'login() compares emails case-sensitively.',
      files_to_change: ['src/auth.ts', 'tests/auth.test.ts'],
      test_strategy: 'Regression test for an uppercase email login.',
    };

    it('accepts a failing test run', () => {
      const result = submitPlan.input.safeParse({
        ...base,
        reproduction: { kind: 'failing_test', verification_run_id: 'vr_1' },
      });
      expect(result.success).toBe(true);
    });

    it('accepts a reason when reproduction is not practical', () => {
      const result = submitPlan.input.safeParse({
        ...base,
        reproduction: { kind: 'not_practical', reason: 'Requires a real SMTP server.' },
      });
      expect(result.success).toBe(true);
    });

    it('rejects evidence that mixes both kinds or names neither', () => {
      expect(
        submitPlan.input.safeParse({
          ...base,
          reproduction: { kind: 'not_practical', verification_run_id: 'vr_1' },
        }).success,
      ).toBe(false);
      expect(submitPlan.input.safeParse({ ...base, reproduction: {} }).success).toBe(false);
    });
  });
});

describe('tool output schemas', () => {
  it('treat failing tests as a normal result, not an error', () => {
    const result = runTests.output.safeParse({
      verification_run_id: 'vr_1',
      status: 'failed',
      summary: { total: 3, passed: 2, failed: 1, skipped: 0 },
      failed_tests: [
        { file: 'tests/auth.test.ts', name: 'accepts uppercase email', message: 'expected true' },
      ],
      duration_ms: 812,
      log_tail: '1 failed',
      truncated: false,
      workspace_tree_hash: 'a'.repeat(40),
      next_steps_hint: 'Inspect tests/auth.test.ts and src/auth.ts.',
    });
    expect(result.success).toBe(true);
  });
});
