/**
 * Every tool in the v1 registry (PLAN §G). Full definitions (schemas, scopes,
 * side effects) arrive in F0.2b; the names exist now so that error suggestions
 * can only point at tools that really exist — enforced by the type system.
 */
export const TOOL_NAMES = [
  // Task & run
  'list_tasks',
  'get_task',
  'get_issue',
  'get_repository',
  'start_run',
  'submit_plan',
  'finish_run',
  // Repository (read)
  'list_files',
  'read_file',
  'search_code',
  // Repository (write)
  'write_file',
  'edit_file',
  // Verification
  'run_tests',
  'run_linter',
  'run_typecheck',
  'run_verification',
  // Diff, commit, PR
  'get_git_diff',
  'create_commit',
  'open_pull_request',
] as const;

export type ToolName = (typeof TOOL_NAMES)[number];
