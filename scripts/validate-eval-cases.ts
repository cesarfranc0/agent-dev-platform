// Proves every eval case is valid (ROADMAP F0.4), running demo-repo code only
// inside Docker containers:
//   bug case:       oracle fails on baseline-v1, passes after reference.patch,
//                   and the patched repo still typechecks, lints and passes its tests
//   not_a_bug case: oracle passes on baseline-v1
// Usage: npm run evals:validate   (needs Docker and network access to GitHub/npm)
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { DEMO_REPO, loadEvalCases, type EvalCase } from '@adp/evals';

const IMAGE = 'node:26.14.0-alpine';

/** Runs a command in a throwaway container with only `dir` mounted. Network only when asked. */
function docker(dir: string, command: string[], { network = false } = {}): number {
  const args = ['run', '--rm', ...(network ? [] : ['--network', 'none'])];
  args.push('-v', `${dir}:/work`, '-w', '/work', IMAGE, ...command);
  return spawnSync('docker', args, { stdio: 'ignore' }).status ?? 1;
}

type OracleResult = { total: number; failed: number };

function runOracle(dir: string): OracleResult {
  rmSync(join(dir, 'oracle.json'), { force: true });
  docker(dir, [
    'npx',
    'vitest',
    'run',
    'tests/oracle',
    '--reporter=json',
    '--outputFile=oracle.json',
  ]);
  const report = JSON.parse(readFileSync(join(dir, 'oracle.json'), 'utf8')) as {
    numTotalTests: number;
    numFailedTests: number;
  };
  return { total: report.numTotalTests, failed: report.numFailedTests };
}

function validate(evalCase: EvalCase, base: string, work: string): string | null {
  const dir = join(work, evalCase.id);
  // verbatimSymlinks: by default cpSync rewrites relative symlinks (node_modules/.bin/*)
  // into absolute host paths, which don't exist inside the container.
  cpSync(base, dir, { recursive: true, verbatimSymlinks: true });
  mkdirSync(join(dir, 'tests', 'oracle'));
  for (const file of evalCase.oracle_tests) {
    cpSync(join(evalCase.dir, file), join(dir, 'tests', 'oracle', basename(file)));
  }

  const baseline = runOracle(dir);
  // total === 0 means the oracle did not even load: that proves nothing.
  if (baseline.total === 0) return 'oracle tests did not run on the baseline';

  if (evalCase.kind === 'not_a_bug') {
    return baseline.failed === 0
      ? null
      : `oracle fails on the baseline (${baseline.failed} failed)`;
  }

  if (baseline.failed === 0)
    return 'oracle passes on the baseline, so it does not reproduce the bug';
  execFileSync('git', ['apply', join(evalCase.dir, evalCase.reference_patch!)], { cwd: dir });
  const fixed = runOracle(dir);
  if (fixed.failed > 0)
    return `oracle still fails after the reference fix (${fixed.failed} failed)`;
  const fullCheck = docker(dir, [
    'sh',
    '-c',
    'npm run typecheck && npm run lint && npx vitest run',
  ]);
  return fullCheck === 0 ? null : 'reference fix breaks typecheck, lint or the existing tests';
}

const cases = loadEvalCases();
const work = mkdtempSync(join(tmpdir(), 'adp-eval-validate-'));
try {
  const base = join(work, 'baseline');
  const url = `https://github.com/${DEMO_REPO.owner}/${DEMO_REPO.name}.git`;
  execFileSync('git', [
    'clone',
    '--quiet',
    '--depth',
    '1',
    '--branch',
    DEMO_REPO.baselineTag,
    url,
    base,
  ]);
  if (
    docker(base, ['npm', 'ci', '--ignore-scripts', '--no-audit', '--no-fund'], {
      network: true,
    }) !== 0
  ) {
    throw new Error('npm ci failed in the baseline checkout');
  }

  let invalid = 0;
  for (const evalCase of cases) {
    const problem = validate(evalCase, base, work);
    if (problem) invalid++;
    console.log(`${problem ? 'INVALID' : 'valid  '}  ${evalCase.id.padEnd(12)} ${problem ?? ''}`);
  }
  console.log(`\n${cases.length - invalid}/${cases.length} cases valid`);
  process.exitCode = invalid === 0 ? 0 : 1;
} finally {
  rmSync(work, { recursive: true, force: true });
}
