import { describe, expect, it } from 'vitest';
import { EvalCaseSchema, loadEvalCases } from './cases.ts';

describe('eval cases in evals/cases', () => {
  const cases = loadEvalCases();

  it('include at least the three seeded bugs and one control case', () => {
    expect(cases.filter((c) => c.kind === 'bug').length).toBeGreaterThanOrEqual(3);
    expect(cases.filter((c) => c.kind === 'not_a_bug').length).toBeGreaterThanOrEqual(1);
  });

  it('are all filed as distinct GitHub issues', () => {
    const numbers = cases.map((c) => c.github_issue_number);
    expect(numbers.every((n) => n !== null)).toBe(true);
    expect(new Set(numbers).size).toBe(numbers.length);
  });
});

describe('EvalCaseSchema', () => {
  const base = {
    id: 'BUG-999',
    kind: 'bug',
    github_issue_number: null,
    issue: {
      title: 'Something is broken here',
      body: 'A body that is long enough to explain the problem.',
      labels: [],
    },
    expected: { outcome: 'pull_request', files_changed: ['src/a.ts'] },
    oracle_tests: ['oracle/a.test.ts'],
    reference_patch: 'reference.patch',
  };

  it('accepts a consistent bug case', () => {
    expect(EvalCaseSchema.safeParse(base).success).toBe(true);
  });

  it('rejects a bug case without a reference fix', () => {
    expect(EvalCaseSchema.safeParse({ ...base, reference_patch: null }).success).toBe(false);
  });

  it('rejects a control case that expects a pull request', () => {
    expect(
      EvalCaseSchema.safeParse({
        ...base,
        id: 'NOTABUG-999',
        kind: 'not_a_bug',
        reference_patch: null,
      }).success,
    ).toBe(false);
  });

  it('rejects paths that escape the case folder', () => {
    expect(
      EvalCaseSchema.safeParse({ ...base, oracle_tests: ['../../secrets.test.ts'] }).success,
    ).toBe(false);
  });
});
