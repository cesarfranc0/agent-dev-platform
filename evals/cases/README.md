# Eval cases

Each folder here is one evaluation case for the demo repository [`cesarfranc0/adp-demo-repo`](https://github.com/cesarfranc0/adp-demo-repo). Every run starts from its `baseline-v1` tag.

| Case        | Issue                                                                                                      | Kind    | Correct outcome                               |
| ----------- | ---------------------------------------------------------------------------------------------------------- | ------- | --------------------------------------------- |
| BUG-001     | [#1](https://github.com/cesarfranc0/adp-demo-repo/issues/1) Login fails when the email has capital letters | bug     | PR changing `src/auth.ts`                     |
| BUG-002     | [#2](https://github.com/cesarfranc0/adp-demo-repo/issues/2) Deleted users still appear in the user list    | bug     | PR changing `src/users.ts`                    |
| BUG-003     | [#3](https://github.com/cesarfranc0/adp-demo-repo/issues/3) POST /users returns 500 instead of 400         | bug     | PR changing `src/handlers.ts`                 |
| NOTABUG-001 | [#4](https://github.com/cesarfranc0/adp-demo-repo/issues/4) Login rejects my password when caps lock is on | control | No PR: passwords are case-sensitive by design |

## What's in a case folder

- `case.json`: the issue text exactly as filed, the expected outcome, and pointers to the files below. Its schema is in `packages/evals/src/cases.ts`.
- `oracle/*.test.ts`: **hidden tests** that decide whether a fix is correct. They're never copied into an agent's sandbox. When grading, they're copied into `tests/oracle/` of a demo-repo checkout, which is why they import from `../../src`.
- `reference.patch`: a known-good fix (bug cases only), which proves the case is solvable.

## Why hidden tests

If the agent could see the tests used to grade it, it could make them pass without fixing the real problem. Graders kept out of the model's view are a standard way to keep an evaluation honest. They're "hidden" only from agents: this repository is public, and the platform gives agents no tool to read it.

## Checking that every case is valid

```sh
npm run evals:validate   # needs Docker and network access to GitHub and npm
```

All demo-repo code runs inside `node` containers, with network access only for `npm ci`. For each case:

- **Bug case:** the oracle must fail on the baseline (the bug is reproducible), then pass after `reference.patch`. The patched repo must still typecheck, lint and pass its own tests.
- **Control case:** the oracle must pass on the baseline.

An oracle that doesn't even load counts as invalid, not as "reproducing the bug".

## Adding a case

1. Create `evals/cases/<ID>/` with `case.json` (leave `github_issue_number` as `null`), the oracle test, and for bugs a `reference.patch` made with `git diff` in a demo-repo checkout.
2. Run `npm run evals:validate` until the case is valid.
3. File the issue on the demo repo from `case.json`, and record its number.
