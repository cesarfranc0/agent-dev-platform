import { afterEach, describe, expect, it, vi } from 'vitest';
import { main } from './cli.ts';

// Usage errors are caught before anything connects to the database or GitHub.
describe('adp command line', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each([
    ['no arguments', []],
    ['an unknown command', ['repo', 'remove', 'demo/service']],
    ['a missing repository', ['repo', 'add']],
    ['a stray extra argument', ['repo', 'add', 'demo/service', '{"test":["npm","test"]}']],
    ['--commands without a value', ['repo', 'add', 'demo/service', '--commands']],
    ['an unknown option', ['repo', 'add', 'demo/service', '--force']],
    ['--commands that is not JSON', ['repo', 'add', 'demo/service', '--commands', '{test:']],
    ['tasks sync without a repository', ['tasks', 'sync']],
    ['--commands on tasks sync', ['tasks', 'sync', 'demo/service', '--commands', '{}']],
  ])('exits with 2 and prints usage for %s', async (_label, argv) => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await main(argv)).toBe(2);
    expect(error).toHaveBeenCalled();
  });
});
