import { startRun } from '@adp/contracts';
import { describe, expect, it } from 'vitest';
import {
  agentBranchCandidates,
  agentBranchViolation,
  BRANCH_SUFFIX_LENGTHS,
  isAgentWritableBranch,
} from './branch-policy.ts';

// Two UUIDv7 run ids created in the same millisecond: same start, different random end.
const RUN_A = 'run_019b3c2d4e5f7a1b8c2d3e4f5a6b7c8d';
const RUN_B = 'run_019b3c2d4e5f7a1b9fedcba987654321';

describe('agentBranchCandidates', () => {
  it('names branches agent/task-<issue>-<end of the run id>, shortest first', () => {
    expect(agentBranchCandidates(42, RUN_A)).toEqual([
      'agent/task-42-6b7c8d',
      'agent/task-42-4f5a6b7c8d',
      'agent/task-42-c2d3e4f5a6b7c8d',
      'agent/task-42-019b3c2d4e5f7a1b8c2d3e4f5a6b7c8d',
    ]);
  });

  it('is deterministic', () => {
    expect(agentBranchCandidates(7, RUN_A)).toEqual(agentBranchCandidates(7, RUN_A));
  });

  it('uses the random end of the id, so runs started together still differ', () => {
    expect(agentBranchCandidates(7, RUN_A)[0]).not.toBe(agentBranchCandidates(7, RUN_B)[0]);
  });

  it('ends with the whole id, which no other run shares', () => {
    const last = agentBranchCandidates(7, RUN_A).at(-1);
    expect(last).toBe(`agent/task-7-${RUN_A.slice(4)}`);
    expect(BRANCH_SUFFIX_LENGTHS.at(-1)).toBe(32);
  });

  it('only produces names the policy accepts, and the start_run contract allows', () => {
    for (const name of agentBranchCandidates(1_234_567_890, RUN_A)) {
      expect(agentBranchViolation(name, 'main')).toBeNull();
      expect(startRun.output.shape.branch_name.safeParse(name).success).toBe(true);
    }
  });

  it.each([0, -1, 1.5, Number.NaN, 2 ** 53])('rejects issue number %s', (n) => {
    expect(() => agentBranchCandidates(n, RUN_A)).toThrow('Invalid issue number');
  });

  it.each(['run_123', 'agent_019b3c2d4e5f7a1b8c2d3e4f5a6b7c8d', `${RUN_A}0`, RUN_A.toUpperCase()])(
    'rejects run id %s',
    (id) => {
      expect(() => agentBranchCandidates(1, id)).toThrow('Invalid run id');
    },
  );
});

describe('agent branch policy', () => {
  it.each([
    'agent/task-1-abcdef',
    'agent/task-42-0123456789',
    'agent/task-42-0123456789abcde',
    'agent/task-9999999999-019b3c2d4e5f7a1b8c2d3e4f5a6b7c8d',
  ])('allows %s', (branch) => {
    expect(agentBranchViolation(branch, 'main')).toBeNull();
    expect(isAgentWritableBranch(branch, 'main')).toBe(true);
  });

  it.each([
    // The default branch, whatever it is called.
    ['main', 'main', 'is the default branch'],
    ['trunk', 'trunk', 'is the default branch'],
    ['agent/task-1-abcdef', 'agent/task-1-abcdef', 'is the default branch'],
    // Common protected names and anything outside agent/.
    ['master', 'main', "does not start with 'agent/'"],
    ['main', 'trunk', "does not start with 'agent/'"],
    ['feature/x', 'main', "does not start with 'agent/'"],
    ['refs/heads/agent/task-1-abcdef', 'main', "does not start with 'agent/'"],
    [' agent/task-1-abcdef', 'main', "does not start with 'agent/'"],
    ['', 'main', "does not start with 'agent/'"],
    // agent/ but not a platform-generated name: ref tricks and look-alikes.
    ['agent/../main', 'main', 'is not a platform-generated agent branch name'],
    ['agent/task-1-abcdef/../../main', 'main', 'is not a platform-generated agent branch name'],
    ['agent/task-1-abcdef.lock', 'main', 'is not a platform-generated agent branch name'],
    ['agent/task-1-abcdef\n', 'main', 'is not a platform-generated agent branch name'],
    ['agent/task-1-abc\u0000def', 'main', 'is not a platform-generated agent branch name'],
    ['agent/task-1-ABCDEF', 'main', 'is not a platform-generated agent branch name'],
    ['agent/task-01-abcdef', 'main', 'is not a platform-generated agent branch name'],
    ['agent/task-0-abcdef', 'main', 'is not a platform-generated agent branch name'],
    ['agent/task-1-abcde', 'main', 'is not a platform-generated agent branch name'],
    ['agent/task-1-abcdef0', 'main', 'is not a platform-generated agent branch name'],
    ['agent/task-12345678901-abcdef', 'main', 'is not a platform-generated agent branch name'],
    ['agent/task--abcdef', 'main', 'is not a platform-generated agent branch name'],
    ['agent/main', 'main', 'is not a platform-generated agent branch name'],
    ['agent/', 'main', 'is not a platform-generated agent branch name'],
  ])('rejects %j (default branch %j): %s', (branch, defaultBranch, reason) => {
    expect(agentBranchViolation(branch, defaultBranch)).toBe(reason);
    expect(isAgentWritableBranch(branch, defaultBranch)).toBe(false);
  });
});
