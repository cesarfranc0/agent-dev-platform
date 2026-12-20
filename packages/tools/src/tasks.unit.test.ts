import { describe, expect, it } from 'vitest';
import { allowedNextTools } from './tasks.ts';

describe('allowedNextTools', () => {
  it('follows the plan gate: no edits while investigating', () => {
    const investigating = allowedNextTools('INVESTIGATING');
    expect(investigating).toEqual(
      expect.arrayContaining(['read_file', 'run_tests', 'submit_plan']),
    );
    expect(investigating).not.toContain('write_file');
    expect(investigating).not.toContain('create_commit');
  });

  it('allows edits once there is a plan, and commits only while implementing', () => {
    expect(allowedNextTools('PLANNED')).toContain('write_file');
    expect(allowedNextTools('PLANNED')).not.toContain('create_commit');
    expect(allowedNextTools('IMPLEMENTING')).toContain('create_commit');
  });

  it('never lists tools that are not run-scoped', () => {
    for (const state of ['INVESTIGATING', 'PLANNED', 'IMPLEMENTING', 'PR_OPENED'] as const) {
      expect(allowedNextTools(state)).not.toContain('list_tasks');
    }
  });
});
