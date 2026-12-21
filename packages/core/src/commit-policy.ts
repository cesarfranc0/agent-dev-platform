// Commit policy (ROADMAP F1.5). Every commit the platform makes for an agent is
// checked here first. The rules are about *where* a change may go and *how big*
// it may be; whether the change is correct is what verification is for.
//
// Why .github/workflows and .github/actions: a pull request from a branch in the
// same repository runs that branch's version of its workflows, with access to
// the repository's secrets. An agent able to edit a workflow could exfiltrate
// them. Editing ordinary code that CI runs (tests, package scripts) is the
// agent's job and can't be forbidden; the demo repo's CI therefore exposes no
// secrets to pull requests (GitHub-side setting, the second layer).

export type ChangedFile = { path: string; deleted: boolean; sizeBytes: number };
export type CommitViolation = { path: string; rule: CommitRule };
export type CommitRule =
  | 'path_invalid'
  | 'git_internals'
  | 'ci_files_protected'
  | 'duplicate_path'
  | 'file_too_large'
  | 'too_many_files'
  | 'commit_too_large';

export const COMMIT_LIMITS = {
  maxFiles: 50,
  maxFileBytes: 1024 * 1024,
  maxTotalBytes: 5 * 1024 * 1024,
  maxPathLength: 1024,
} as const;

/** Rules about the whole commit report this path instead of a file. */
export const WHOLE_COMMIT = '(commit)';

// Control characters, backslashes (a Windows separator on some clients) and
// characters Git itself refuses in paths.
// eslint-disable-next-line no-control-regex
const BAD_CHARACTERS = /[\u0000-\u001f\u007f\\]/;

function pathRule(path: string): CommitRule | null {
  if (path.length === 0 || path.length > COMMIT_LIMITS.maxPathLength) return 'path_invalid';
  if (BAD_CHARACTERS.test(path) || path.startsWith('/') || path.endsWith('/'))
    return 'path_invalid';
  const segments = path.split('/');
  if (segments.some((s) => s === '' || s === '.' || s === '..')) return 'path_invalid';
  // Case-insensitive: macOS and Windows checkouts treat .GIT as .git.
  const lower = segments.map((s) => s.toLowerCase());
  if (lower.some((s) => s === '.git' || s === '.gitmodules')) return 'git_internals';
  if (lower[0] === '.github' && (lower[1] === 'workflows' || lower[1] === 'actions')) {
    return 'ci_files_protected';
  }
  return null;
}

/** Every reason this set of changes may not be committed; empty if it may. */
export function commitPolicyViolations(files: readonly ChangedFile[]): CommitViolation[] {
  const violations: CommitViolation[] = [];
  const seen = new Set<string>();
  let total = 0;
  for (const file of files) {
    const rule = pathRule(file.path);
    if (rule) violations.push({ path: file.path, rule });
    if (seen.has(file.path)) violations.push({ path: file.path, rule: 'duplicate_path' });
    seen.add(file.path);
    if (!file.deleted) {
      total += file.sizeBytes;
      if (file.sizeBytes > COMMIT_LIMITS.maxFileBytes) {
        violations.push({ path: file.path, rule: 'file_too_large' });
      }
    }
  }
  if (files.length > COMMIT_LIMITS.maxFiles) {
    violations.push({ path: WHOLE_COMMIT, rule: 'too_many_files' });
  }
  if (total > COMMIT_LIMITS.maxTotalBytes) {
    violations.push({ path: WHOLE_COMMIT, rule: 'commit_too_large' });
  }
  return violations;
}
