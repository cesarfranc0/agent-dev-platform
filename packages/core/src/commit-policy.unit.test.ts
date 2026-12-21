import { describe, expect, it } from 'vitest';
import {
  COMMIT_LIMITS,
  commitPolicyViolations,
  WHOLE_COMMIT,
  type ChangedFile,
} from './commit-policy.ts';

const file = (path: string, sizeBytes = 10, deleted = false): ChangedFile => ({
  path,
  deleted,
  sizeBytes,
});
const rulesFor = (path: string) => commitPolicyViolations([file(path)]).map((v) => v.rule);

describe('commit policy: paths', () => {
  it.each([
    'src/user.ts',
    'README.md',
    'test/fixtures/a b.txt',
    '.github/CODEOWNERS',
    '.github/ISSUE_TEMPLATE/bug.md',
    'docs/.gitkeep',
    '.gitignore',
    'src/github/workflows.ts',
    'workflows/.github/x',
  ])('allows %s', (path) => {
    expect(commitPolicyViolations([file(path)])).toEqual([]);
  });

  it.each([
    ['.github/workflows/ci.yml', 'ci_files_protected'],
    ['.github/workflows/sub/x.yml', 'ci_files_protected'],
    ['.GitHub/Workflows/ci.yml', 'ci_files_protected'],
    ['.github/actions/setup/action.yml', 'ci_files_protected'],
    ['.git/config', 'git_internals'],
    ['.git/hooks/pre-commit', 'git_internals'],
    ['vendor/lib/.git/config', 'git_internals'],
    ['.GIT/HEAD', 'git_internals'],
    ['.gitmodules', 'git_internals'],
    ['', 'path_invalid'],
    ['/etc/passwd', 'path_invalid'],
    ['src/', 'path_invalid'],
    ['src//user.ts', 'path_invalid'],
    ['./src/user.ts', 'path_invalid'],
    ['src/../.github/workflows/ci.yml', 'path_invalid'],
    ['..', 'path_invalid'],
    ['src\\..\\x', 'path_invalid'],
    ['src/user.ts\n', 'path_invalid'],
    ['src/\u0000user.ts', 'path_invalid'],
    ['a'.repeat(COMMIT_LIMITS.maxPathLength + 1), 'path_invalid'],
  ])('rejects %j as %s', (path, rule) => {
    expect(rulesFor(path)).toEqual([rule]);
  });

  it('applies path rules to deletions too', () => {
    expect(commitPolicyViolations([file('.github/workflows/ci.yml', 0, true)])).toEqual([
      { path: '.github/workflows/ci.yml', rule: 'ci_files_protected' },
    ]);
  });

  it('rejects the same path twice', () => {
    expect(commitPolicyViolations([file('a.ts'), file('a.ts', 0, true)])).toEqual([
      { path: 'a.ts', rule: 'duplicate_path' },
    ]);
  });

  it('reports every violation, not just the first', () => {
    const rules = commitPolicyViolations([file('.git/x'), file('ok.ts'), file('/abs')]);
    expect(rules).toEqual([
      { path: '.git/x', rule: 'git_internals' },
      { path: '/abs', rule: 'path_invalid' },
    ]);
  });
});

describe('commit policy: sizes', () => {
  const { maxFiles, maxFileBytes, maxTotalBytes } = COMMIT_LIMITS;
  const many = (n: number, size = 1) => Array.from({ length: n }, (_, i) => file(`f${i}.ts`, size));

  it('allows exactly the limits', () => {
    expect(commitPolicyViolations(many(maxFiles))).toEqual([]);
    expect(commitPolicyViolations([file('big.bin', maxFileBytes)])).toEqual([]);
    const fiveAtMax = many(maxTotalBytes / maxFileBytes, maxFileBytes);
    expect(commitPolicyViolations(fiveAtMax)).toEqual([]);
  });

  it('rejects one file too many', () => {
    expect(commitPolicyViolations(many(maxFiles + 1))).toEqual([
      { path: WHOLE_COMMIT, rule: 'too_many_files' },
    ]);
  });

  it('rejects a file one byte over the limit', () => {
    expect(commitPolicyViolations([file('big.bin', maxFileBytes + 1)])).toEqual([
      { path: 'big.bin', rule: 'file_too_large' },
    ]);
  });

  it('rejects a commit one byte over the total', () => {
    const files = [...many(maxTotalBytes / maxFileBytes, maxFileBytes), file('one-more', 1)];
    expect(commitPolicyViolations(files)).toEqual([
      { path: WHOLE_COMMIT, rule: 'commit_too_large' },
    ]);
  });

  it("doesn't count deleted files toward size", () => {
    expect(commitPolicyViolations([file('gone.bin', maxFileBytes * 10, true)])).toEqual([]);
  });
});
