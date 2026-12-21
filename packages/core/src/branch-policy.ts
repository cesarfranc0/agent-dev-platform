// Agent branch rules (ROADMAP F1.4). The platform names every branch an agent
// works on; the agent never chooses one. Anything the platform writes to GitHub
// on an agent's behalf (branch, commit, PR head) is checked here first.
//
// A run id is 'run_' + a UUIDv7 in hex. Its first 12 hex digits are a
// millisecond timestamp, so runs started close together share their beginning.
// The last 15 hex digits are random, so the short suffix comes from the end.

const RUN_ID = /^run_[0-9a-f]{32}$/;

/** Suffix lengths to try, shortest first. The last is the whole id, which is unique. */
export const BRANCH_SUFFIX_LENGTHS = [6, 10, 15, 32] as const;

/** The only shape an agent branch can have. Anchored, so nothing can be added before or after. */
const AGENT_BRANCH =
  /^agent\/task-[1-9][0-9]{0,9}-(?:[0-9a-f]{6}|[0-9a-f]{10}|[0-9a-f]{15}|[0-9a-f]{32})$/;

/**
 * Candidate branch names for a run, in the order to try them:
 * `agent/task-<issue>-<last N hex digits of the run id>`. The same run always
 * gets the same candidates. Two runs share a name only if they work on the same
 * issue number and their ids end the same way; the last candidate (the whole id)
 * never collides with another run.
 */
export function agentBranchCandidates(issueNumber: number, runId: string): string[] {
  if (!Number.isSafeInteger(issueNumber) || issueNumber < 1) {
    throw new Error(`Invalid issue number: ${issueNumber}`);
  }
  if (!RUN_ID.test(runId)) throw new Error(`Invalid run id: ${runId}`);
  const hex = runId.slice('run_'.length);
  return BRANCH_SUFFIX_LENGTHS.map((n) => `agent/task-${issueNumber}-${hex.slice(-n)}`);
}

/**
 * Why `branch` may not be written by an agent, or null if it may.
 * Only platform-shaped `agent/task-…` names pass, and never the default branch.
 * The strict shape also rules out ref tricks such as `agent/../main`,
 * `refs/heads/main`, `agent/x.lock` or control characters.
 */
export function agentBranchViolation(branch: string, defaultBranch: string): string | null {
  if (branch === defaultBranch) return 'is the default branch';
  if (!branch.startsWith('agent/')) return "does not start with 'agent/'";
  if (!AGENT_BRANCH.test(branch)) return 'is not a platform-generated agent branch name';
  return null;
}

export function isAgentWritableBranch(branch: string, defaultBranch: string): boolean {
  return agentBranchViolation(branch, defaultBranch) === null;
}
