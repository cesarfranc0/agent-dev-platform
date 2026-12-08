# Error reference

> Generated from `packages/contracts` by `npm run generate`. Do not edit by hand.

When a tool cannot do its job it returns an error with this shape. A tool that ran but produced an unwelcome outcome, such as failing tests, returns a normal result instead.

```json
{
  "error": {
    "code": "FILE_NOT_FOUND",
    "category": "NOT_FOUND",
    "message": "No file at 'src/auth/login.ts' in the run workspace. Closest matches: src/auth.ts.",
    "retryable": false,
    "retry_after_ms": null,
    "details": {
      "path": "src/auth/login.ts",
      "closest_matches": [
        "src/auth.ts"
      ]
    },
    "suggested_next_actions": [
      {
        "tool": "list_files",
        "reason": "Browse the directory to find the correct path."
      },
      {
        "tool": "search_code",
        "reason": "Search for the symbol you expected in that file."
      }
    ],
    "tool": "read_file",
    "request_id": "req_example",
    "docs": "adp://errors/FILE_NOT_FOUND"
  }
}
```

## Categories

| Category | Retry the same call? | What to do |
| --- | --- | --- |
| `VALIDATION` | no | The arguments are wrong or the request is too large. Fix or narrow them; do not retry as-is. |
| `UNAUTHENTICATED` | no | The API key is missing or invalid. Stop; retrying cannot help. |
| `PERMISSION` | no | This agent lacks a required scope. Stop; a human operator must grant it. |
| `NOT_FOUND` | no | An identifier or path does not exist. Discover the right one (list or search), then call again. |
| `CONFLICT` | no | State changed underneath you. Re-read the current state, then decide. |
| `PRECONDITION` | no | A prerequisite step is missing. Call the suggested tool first. |
| `LIMIT` | yes | A rate or quota limit was reached. Wait for retry_after_ms, then retry the same call. |
| `EXECUTION` | depends on the code | Something running in the sandbox failed. Check retryable and the details for each code. |
| `UPSTREAM` | yes | GitHub failed. Retry with backoff, reusing the same idempotency_key. |
| `INTERNAL` | yes | A platform bug. Retry once; if it fails again, finish the run as abandoned. |

## Codes

### INVALID_ARGUMENT

`VALIDATION` · not retryable

Example message: Invalid arguments: path: Required.

Example details: `{"issues":[{"path":"path","message":"Required"}]}`

Suggested next actions:

- none by default

### UNAUTHENTICATED

`UNAUTHENTICATED` · not retryable

Example message: Authentication failed: the API key is invalid.

Example details: `{"reason":"invalid"}`

Suggested next actions:

- none by default

### PERMISSION_DENIED

`PERMISSION` · not retryable

Example message: This agent lacks the 'repo:write' scope for this repository. A human operator must grant it.

Example details: `{"required_scope":"repo:write"}`

Suggested next actions:

- none by default

### RATE_LIMITED

`LIMIT` · retryable

Example message: Rate limit 'tool_calls_per_minute' reached. Wait for retry_after_ms, then retry.

Example details: `{"limit":"tool_calls_per_minute"}`

Suggested next actions:

- none by default

### INTERNAL

`INTERNAL` · retryable

Example message: The platform hit an unexpected error and logged it under this request_id. Retry once; if it fails again, finish the run as abandoned.

Example details: `{}`

Suggested next actions:

- none by default

### REPOSITORY_NOT_FOUND

`NOT_FOUND` · not retryable

Example message: No repository 'repo_123' is available to this agent.

Example details: `{"repository_id":"repo_123"}`

Suggested next actions:

- `list_tasks`: List tasks to see which repositories you can access.

### TASK_NOT_FOUND

`NOT_FOUND` · not retryable

Example message: No task 'task_123' is available to this agent.

Example details: `{"task_id":"task_123"}`

Suggested next actions:

- `list_tasks`: List the tasks you can work on.

### RUN_NOT_FOUND

`NOT_FOUND` · not retryable

Example message: No run 'run_123' belongs to this agent.

Example details: `{"run_id":"run_123"}`

Suggested next actions:

- `get_task`: A task shows its active run, if any.

### PATH_NOT_FOUND

`NOT_FOUND` · not retryable

Example message: No directory at 'src/auth' in the run workspace.

Example details: `{"path":"src/auth"}`

Suggested next actions:

- `list_files`: List the repository root to find the right path.

### FILE_NOT_FOUND

`NOT_FOUND` · not retryable

Example message: No file at 'src/auth/login.ts' in the run workspace. Closest matches: src/auth.ts.

Example details: `{"path":"src/auth/login.ts","closest_matches":["src/auth.ts"]}`

Suggested next actions:

- `list_files`: Browse the directory to find the correct path.
- `search_code`: Search for the symbol you expected in that file.

### TASK_ALREADY_CLAIMED

`CONFLICT` · not retryable

Example message: Task 'task_123' already has an active run 'run_456'.

Example details: `{"task_id":"task_123","active_run_id":"run_456"}`

Suggested next actions:

- `get_task`: Check the state of the active run.

### FILE_CHANGED

`CONFLICT` · not retryable

Example message: 'src/auth.ts' changed since you read it (expected sha256 ab12…, found cd34…).

Example details: `{"path":"src/auth.ts","expected_sha256":"ab12…","actual_sha256":"cd34…"}`

Suggested next actions:

- `read_file`: Read the current content before writing again.

### BRANCH_MOVED

`CONFLICT` · not retryable

Example message: Branch 'agent/task-12-a1b2' moved on GitHub (expected 1a2b3c4, found 5d6e7f8). Someone else pushed to it.

Example details: `{"branch":"agent/task-12-a1b2","expected_sha":"1a2b3c4","actual_sha":"5d6e7f8"}`

Suggested next actions:

- `finish_run`: The run cannot safely continue; finish it as abandoned.

### PULL_REQUEST_EXISTS

`CONFLICT` · not retryable

Example message: A pull request already exists for this run: #7 (https://github.com/owner/repo/pull/7).

Example details: `{"pr_number":7,"url":"https://github.com/owner/repo/pull/7"}`

Suggested next actions:

- `finish_run`: The pull request is open; finish the run as completed.

### INVALID_RUN_STATE

`PRECONDITION` · not retryable

Example message: Run 'run_123' is in state COMPLETED; allowed tools now: get_task.

Example details: `{"run_id":"run_123","state":"COMPLETED","allowed_tools":["get_task"]}`

Suggested next actions:

- `get_task`: See the run state and the tools allowed next.

### PLAN_REQUIRED

`PRECONDITION` · not retryable

Example message: Run 'run_123' has no implementation plan yet; files cannot be changed before one is submitted.

Example details: `{"run_id":"run_123"}`

Suggested next actions:

- `submit_plan`: Submit a plan, including reproduction evidence.

### REPRODUCTION_EVIDENCE_INVALID

`PRECONDITION` · not retryable

Example message: Verification run 'vr_123' is not valid reproduction evidence (not_a_failing_test_run).

Example details: `{"verification_run_id":"vr_123","reason":"not_a_failing_test_run"}`

Suggested next actions:

- `run_tests`: Run a test that fails because of the reported bug.

### SANDBOX_NOT_READY

`PRECONDITION` · not retryable

Example message: The sandbox for run 'run_123' is not available (status: destroyed).

Example details: `{"run_id":"run_123","sandbox_status":"destroyed"}`

Suggested next actions:

- `get_task`: Check the run state.

### LOCKFILE_REQUIRED

`PRECONDITION` · not retryable

Example message: The repository has no package-lock.json, so dependencies cannot be installed reproducibly.

Example details: `{}`

Suggested next actions:

- none by default

### COMMAND_NOT_CONFIGURED

`PRECONDITION` · not retryable

Example message: No 'lint' command is configured for this repository.

Example details: `{"command":"lint"}`

Suggested next actions:

- `get_repository`: See which commands are approved for this repository.

### VERIFICATION_REQUIRED

`PRECONDITION` · not retryable

Example message: Run 'run_123' has no passing verification for its current code: files changed after the last verification.

Example details: `{"run_id":"run_123","reasons":["files changed after the last verification"]}`

Suggested next actions:

- `run_verification`: Verify the current code before opening a pull request.

### NO_CHANGES

`PRECONDITION` · not retryable

Example message: Run 'run_123' has no file changes to commit.

Example details: `{"run_id":"run_123"}`

Suggested next actions:

- `get_git_diff`: Confirm what has changed in the workspace.

### NO_COMMITS

`PRECONDITION` · not retryable

Example message: Run 'run_123' has no commits to open a pull request from.

Example details: `{"run_id":"run_123"}`

Suggested next actions:

- `create_commit`: Commit the verified changes first.

### COMMIT_POLICY_VIOLATION

`PRECONDITION` · not retryable

Example message: The changes break commit policy: .github/workflows/ci.yml (ci_files_protected).

Example details: `{"violations":[{"path":".github/workflows/ci.yml","rule":"ci_files_protected"}]}`

Suggested next actions:

- `get_git_diff`: Review the changed files and revert the disallowed ones.

### PATH_OUTSIDE_REPOSITORY

`VALIDATION` · not retryable

Example message: '../../etc/passwd' is not a path inside the repository. Use a relative POSIX path such as 'src/index.ts'.

Example details: `{"path":"../../etc/passwd"}`

Suggested next actions:

- `list_files`: List the repository to find valid paths.

### PATH_DENIED_BY_POLICY

`VALIDATION` · not retryable

Example message: Access to '.env' is denied by policy rule 'secret_like_file'.

Example details: `{"path":".env","rule":"secret_like_file"}`

Suggested next actions:

- none by default

### INVALID_QUERY

`VALIDATION` · not retryable

Example message: The search query is invalid: unclosed group in regex; use mode "literal".

Example details: `{"query":"login(","reason":"unclosed group in regex; use mode \"literal\""}`

Suggested next actions:

- none by default

### EDIT_TARGET_NOT_FOUND

`VALIDATION` · not retryable

Example message: old_string was not found in 'src/auth.ts'. It must match the file exactly, including whitespace.

Example details: `{"path":"src/auth.ts"}`

Suggested next actions:

- `read_file`: Read the current content and copy old_string exactly.

### EDIT_TARGET_AMBIGUOUS

`VALIDATION` · not retryable

Example message: old_string occurs 2 times in 'src/users.ts' (lines 14, 31). Include more surrounding text so it matches once.

Example details: `{"path":"src/users.ts","occurrences":2,"line_numbers":[14,31]}`

Suggested next actions:

- `read_file`: Read around those lines to pick a unique snippet.

### FILE_TOO_LARGE

`VALIDATION` · not retryable

Example message: 'src/generated.ts' is 900000 bytes, over the 262144-byte limit. Read it in line ranges.

Example details: `{"path":"src/generated.ts","size_bytes":900000,"max_bytes":262144}`

Suggested next actions:

- `read_file`: Read a line range instead.

### BINARY_FILE

`VALIDATION` · not retryable

Example message: 'public/logo.png' is a binary file and cannot be read as text.

Example details: `{"path":"public/logo.png"}`

Suggested next actions:

- none by default

### CONTENT_TOO_LARGE

`VALIDATION` · not retryable

Example message: The content is 600000 bytes, over the 262144-byte limit.

Example details: `{"size_bytes":600000,"max_bytes":262144}`

Suggested next actions:

- `edit_file`: Change only the part of the file that needs it.

### DIFF_TOO_LARGE

`VALIDATION` · not retryable

Example message: The diff is 400000 bytes, over the 200000-byte limit.

Example details: `{"size_bytes":400000,"max_bytes":200000}`

Suggested next actions:

- `get_git_diff`: Get a per-file summary first.

### SANDBOX_CREATE_FAILED

`EXECUTION` · retryable

Example message: The sandbox could not be created. Retry start_run with the same idempotency_key.

Example details: `{}`

Suggested next actions:

- none by default

### DEPENDENCY_INSTALL_FAILED

`EXECUTION` · not retryable

Example message: npm ci failed with exit code 1; see log_tail. The run cannot continue.

Example details: `{"exit_code":1,"log_tail":"npm ERR! code EUSAGE\nnpm ERR! lockfile out of sync"}`

Suggested next actions:

- `finish_run`: Dependencies cannot be installed; finish the run as abandoned.

### COMMAND_TIMEOUT

`EXECUTION` · retryable

Example message: The 'test' command did not finish within 300000 ms and was stopped. Retry once, ideally on fewer files.

Example details: `{"command":"test","timeout_ms":300000}`

Suggested next actions:

- `run_tests`: Run only the relevant test files.

### COMMAND_CRASHED

`EXECUTION` · not retryable

Example message: The 'test' command crashed (signal SIGKILL); see log_tail. Memory exhaustion is a common cause.

Example details: `{"command":"test","exit_signal":"SIGKILL","log_tail":"FATAL ERROR: heap out of memory"}`

Suggested next actions:

- none by default

### TEST_RESULTS_UNPARSEABLE

`EXECUTION` · not retryable

Example message: The 'test' command ran but its results could not be parsed; see log_tail.

Example details: `{"command":"test","log_tail":"Error: Cannot find module \"./setup\""}`

Suggested next actions:

- none by default

### QUERY_TIMEOUT

`EXECUTION` · not retryable

Example message: The search did not finish within 10000 ms. Use a literal query or narrow path_glob.

Example details: `{"timeout_ms":10000}`

Suggested next actions:

- `search_code`: Search with a literal query.

### GITHUB_UNAVAILABLE

`UPSTREAM` · retryable

Example message: GitHub did not respond successfully. Retry with backoff using the same idempotency_key.

Example details: `{}`

Suggested next actions:

- none by default

### GITHUB_RATE_LIMITED

`LIMIT` · retryable

Example message: The GitHub API rate limit was reached. Wait for retry_after_ms, then retry.

Example details: `{}`

Suggested next actions:

- none by default
