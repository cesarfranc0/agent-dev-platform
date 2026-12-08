import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { z } from 'zod';

/**
 * Evaluation cases (ROADMAP F0.4). Each case is a folder in evals/cases/ with:
 *   case.json        this schema
 *   oracle/*.test.ts hidden tests that decide whether a fix is correct
 *   reference.patch  a known-good fix (bug cases only)
 */

export const DEMO_REPO = {
  owner: 'cesarfranc0',
  name: 'adp-demo-repo',
  baselineTag: 'baseline-v1',
} as const;

export const EVAL_CASES_DIR = resolve(import.meta.dirname, '../../../evals/cases');

const RepoPath = z.string().regex(/^(?!\/)(?!.*\.\.)[\w./-]+$/, 'relative path without ".."');

export const EvalCaseSchema = z
  .object({
    id: z.string().regex(/^(BUG|NOTABUG)-\d{3}$/),
    kind: z.enum(['bug', 'not_a_bug']),
    /** Set once the issue is filed in the demo repository. */
    github_issue_number: z.number().int().positive().nullable(),
    /** Exactly what is filed on GitHub; the agent sees only this. */
    issue: z.object({
      title: z.string().min(10).max(120),
      body: z.string().min(40),
      labels: z.array(z.string()),
    }),
    expected: z.object({
      outcome: z.enum(['pull_request', 'no_pull_request']),
      files_changed: z.array(RepoPath),
    }),
    /** Paths relative to the case folder. Copied to tests/oracle/ when grading. */
    oracle_tests: z.array(RepoPath).min(1),
    reference_patch: RepoPath.nullable(),
  })
  .superRefine((c, ctx) => {
    const isBug = c.kind === 'bug';
    if (isBug !== (c.expected.outcome === 'pull_request')) {
      ctx.addIssue({
        code: 'custom',
        message: 'bug cases expect a pull request; not_a_bug cases expect none',
      });
    }
    if (isBug !== (c.reference_patch !== null)) {
      ctx.addIssue({
        code: 'custom',
        message: 'bug cases need a reference_patch; not_a_bug cases must not have one',
      });
    }
    if (isBug !== c.id.startsWith('BUG-')) {
      ctx.addIssue({ code: 'custom', message: 'id prefix must match kind' });
    }
  });

export type EvalCase = z.infer<typeof EvalCaseSchema> & { dir: string };

/** Loads and validates every case. Throws with the case id and problem on the first invalid one. */
export function loadEvalCases(dir = EVAL_CASES_DIR): EvalCase[] {
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => {
      const caseDir = join(dir, entry.name);
      const raw: unknown = JSON.parse(readFileSync(join(caseDir, 'case.json'), 'utf8'));
      const result = EvalCaseSchema.safeParse(raw);
      if (!result.success) {
        throw new Error(
          `${entry.name}/case.json: ${result.error.issues.map((i) => i.message).join('; ')}`,
        );
      }
      if (result.data.id !== entry.name)
        throw new Error(`${entry.name}: id must match the folder name`);
      for (const file of [...result.data.oracle_tests, result.data.reference_patch ?? []].flat()) {
        if (!existsSync(join(caseDir, file))) throw new Error(`${entry.name}: missing ${file}`);
      }
      return { ...result.data, dir: caseDir };
    })
    .sort((a, b) => a.id.localeCompare(b.id));
}
