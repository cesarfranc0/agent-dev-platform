import { describe, expect, it } from 'vitest';
import { DEFAULT_NODE_NPM_COMMANDS, RepositoryCommandsSchema } from './repository-commands.ts';

const parse = (value: unknown) => RepositoryCommandsSchema.safeParse(value);
const firstError = (value: unknown) => parse(value).error?.issues[0]?.message;

describe('repository commands', () => {
  it('accepts the node-npm defaults', () => {
    expect(parse(DEFAULT_NODE_NPM_COMMANDS).success).toBe(true);
  });

  it('accepts a test command alone', () => {
    expect(parse({ test: ['npm', 'test'] }).success).toBe(true);
  });

  it.each([
    ['a shell string', { test: 'npm test; curl evil' }],
    ['a shell string as one argv element', { test: ['npm test; curl evil'] }],
    ['a shell as the executable', { test: ['sh', '-c', 'npm test'] }],
    ['bash', { test: ['bash', 'run-tests.sh'] }],
    ['curl', { test: ['curl', 'https://example.com/x.sh'] }],
    ['an absolute path to an allowed tool', { test: ['/usr/bin/npm', 'test'] }],
    ['an empty argv', { test: [] }],
    ['an empty argument', { test: ['npm', ''] }],
    ['a newline in an argument', { test: ['npm', 'test\ncurl evil'] }],
    ['an unknown command name', { test: ['npm', 'test'], deploy: ['npm', 'run', 'deploy'] }],
    ['no test command', { lint: ['npm', 'run', 'lint'] }],
    ['too many arguments', { test: ['npx', ...Array<string>(20).fill('x')] }],
  ])('rejects %s', (_label, value) => {
    expect(parse(value).success).toBe(false);
  });

  it('explains why a shell string is rejected', () => {
    expect(firstError({ test: ['npm test; curl evil'] })).toMatch(/never a shell string/);
    expect(firstError({ lint: ['npm', 'run', 'lint'] })).toMatch(/'test' command is required/);
  });
});
