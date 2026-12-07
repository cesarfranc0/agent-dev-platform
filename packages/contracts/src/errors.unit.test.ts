import { describe, expect, it } from 'vitest';
import { ERROR_CATALOG, ERROR_CODES, toolError, type ErrorCategory } from './errors.ts';

const ctx = { tool: 'read_file', request_id: 'req_test' } as const;
const entries = ERROR_CODES.map((code) => [code, ERROR_CATALOG[code]] as const);

describe('error catalog', () => {
  it.each(entries)('%s: example matches its details schema', (_code, spec) => {
    expect(spec.details.safeParse(spec.example).success).toBe(true);
  });

  it.each(entries)('%s: message is one clean sentence for a model', (_code, spec) => {
    const message = (spec.message as (d: unknown) => string)(spec.details.parse(spec.example));
    expect(message.length).toBeGreaterThan(10);
    expect(message.length).toBeLessThan(500);
    expect(message).not.toMatch(/undefined|null|\[object Object\]|NaN/);
    // No stack traces or absolute host paths.
    expect(message).not.toMatch(/\n\s+at |\/Users\/|\/home\/|\/var\//);
  });

  it.each(entries)('%s: has at most 3 suggestions', (_code, spec) => {
    expect(spec.next.length).toBeLessThanOrEqual(3);
  });

  // The category decides the default retry behaviour (PLAN §I).
  const neverRetry: ErrorCategory[] = [
    'VALIDATION',
    'UNAUTHENTICATED',
    'PERMISSION',
    'NOT_FOUND',
    'CONFLICT',
    'PRECONDITION',
  ];
  const alwaysRetry: ErrorCategory[] = ['LIMIT', 'UPSTREAM', 'INTERNAL'];

  it.each(entries)('%s: retryable is consistent with its category', (_code, spec) => {
    if (neverRetry.includes(spec.category)) expect(spec.retryable).toBe(false);
    if (alwaysRetry.includes(spec.category)) expect(spec.retryable).toBe(true);
  });
});

describe('toolError', () => {
  it('fills category, retryable, message and docs from the catalog', () => {
    const { error } = toolError('FILE_NOT_FOUND', { path: 'src/x.ts', closest_matches: [] }, ctx);
    expect(error).toMatchObject({
      code: 'FILE_NOT_FOUND',
      category: 'NOT_FOUND',
      retryable: false,
      retry_after_ms: null,
      tool: 'read_file',
      request_id: 'req_test',
      docs: 'adp://errors/FILE_NOT_FOUND',
    });
    expect(error.message).toBe("No file at 'src/x.ts' in the run workspace.");
    expect(error.suggested_next_actions.map((a) => a.tool)).toEqual(['list_files', 'search_code']);
  });

  it('strips detail keys the schema does not list, so internals never reach the agent', () => {
    // Passed through a variable, so TypeScript does NOT flag the extra key:
    // this is exactly the case only the runtime stripping protects against.
    const leaky = { path: 'src/x.ts', closest_matches: [], db_row: { secret: 'x' } };
    const { error } = toolError('FILE_NOT_FOUND', leaky, ctx);
    expect(error.details).toEqual({ path: 'src/x.ts', closest_matches: [] });
  });

  it('throws on details of the wrong shape (a programmer bug)', () => {
    // @ts-expect-error — path must be a string
    expect(() => toolError('FILE_NOT_FOUND', { path: 42, closest_matches: [] }, ctx)).toThrow();
  });

  it('lets the caller replace the default suggestions', () => {
    const { error } = toolError(
      'PLAN_REQUIRED',
      { run_id: 'run_1' },
      {
        ...ctx,
        tool: 'write_file',
        suggested_next_actions: [{ tool: 'get_task', reason: 'Check the run first.' }],
      },
    );
    expect(error.suggested_next_actions).toEqual([
      { tool: 'get_task', reason: 'Check the run first.' },
    ]);
  });

  it('carries retry_after_ms for retryable errors', () => {
    const { error } = toolError('GITHUB_RATE_LIMITED', {}, { ...ctx, retry_after_ms: 30_000 });
    expect(error.retry_after_ms).toBe(30_000);
  });

  it('refuses retry_after_ms on a non-retryable error', () => {
    expect(() =>
      toolError('PLAN_REQUIRED', { run_id: 'run_1' }, { ...ctx, retry_after_ms: 1000 }),
    ).toThrow(/non-retryable/);
  });
});
