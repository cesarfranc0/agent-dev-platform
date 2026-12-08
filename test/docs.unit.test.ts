import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Keeps the lifecycle system (PLAN §K) honest: every feature file and every ADR
// is numbered without gaps, reachable from PROJECT_LIFECYCLE.md, and every ADR
// has a known status. Templates start with "_" and are not entries.
const root = join(import.meta.dirname, '..');
const read = (path: string) => readFileSync(join(root, path), 'utf8');
const index = read('PROJECT_LIFECYCLE.md');

function entries(dir: string, digits: number) {
  const files = readdirSync(join(root, dir)).filter((f) => f.endsWith('.md') && !f.startsWith('_'));
  return files.map((file) => {
    const match = new RegExp(`^(\\d{${digits}})-[a-z0-9-]+\\.md$`).exec(file);
    return { file, path: `${dir}/${file}`, number: match ? Number(match[1]) : NaN };
  });
}

const lifecycle = entries('docs/lifecycle', 3);
const adrs = entries('docs/adr', 4);

describe('lifecycle files', () => {
  it('are named NNN-<feature>.md and numbered 000, 001, … without gaps', () => {
    expect(lifecycle.map((e) => e.number)).toEqual(lifecycle.map((_, i) => i));
  });

  it('are each listed in PROJECT_LIFECYCLE.md', () => {
    const missing = lifecycle.filter((e) => !index.includes(`](${e.path})`));
    expect(missing.map((e) => e.file)).toEqual([]);
  });

  it('start with a heading that matches their number', () => {
    for (const e of lifecycle) {
      expect(read(e.path), e.file).toMatch(new RegExp(`^# ${e.file.slice(0, 3)} — `));
    }
  });
});

describe('ADRs', () => {
  it('are named NNNN-<title>.md and numbered 0001, 0002, … without gaps', () => {
    expect(adrs.map((e) => e.number)).toEqual(adrs.map((_, i) => i + 1));
  });

  it('are each linked from PROJECT_LIFECYCLE.md', () => {
    const missing = adrs.filter((e) => !index.includes(`](${e.path})`));
    expect(missing.map((e) => e.file)).toEqual([]);
  });

  it('have a matching heading, a known status and a date', () => {
    for (const e of adrs) {
      const text = read(e.path);
      expect(text, e.file).toMatch(new RegExp(`^# ADR ${e.file.slice(0, 4)} — `));
      expect(text, e.file).toMatch(
        /^- \*\*Status:\*\* (proposed|accepted|deprecated|superseded by ADR \d{4})$/m,
      );
      expect(text, e.file).toMatch(/^- \*\*Date:\*\* \d{4}-\d{2}-\d{2}$/m);
    }
  });
});

describe('templates', () => {
  it('exist for lifecycle files and ADRs', () => {
    expect(read('docs/lifecycle/_template.md')).toContain('## Subtask log');
    expect(read('docs/adr/_template.md')).toContain('## Consequences');
  });
});
