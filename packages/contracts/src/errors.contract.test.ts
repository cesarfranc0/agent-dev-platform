import { describe, expect, it } from 'vitest';
import { ERROR_CATALOG, ERROR_CODES, toolError, ToolErrorEnvelopeSchema } from './errors.ts';

// Agents depend on these shapes. A failure here means a breaking change for
// every agent: change it deliberately, never as a side effect.
describe('structured error wire format', () => {
  it.each(ERROR_CODES)('%s builds a valid envelope from its example', (code) => {
    const envelope = toolError(code, ERROR_CATALOG[code].example as never, {
      tool: 'read_file',
      request_id: 'req_contract',
    });
    expect(ToolErrorEnvelopeSchema.safeParse(envelope).success).toBe(true);
  });

  it('envelope has exactly the documented top-level fields', () => {
    const { error } = toolError('INTERNAL', {}, { tool: 'read_file', request_id: 'req_contract' });
    expect(Object.keys(error).sort()).toEqual(
      [
        'category',
        'code',
        'details',
        'docs',
        'message',
        'request_id',
        'retry_after_ms',
        'retryable',
        'suggested_next_actions',
        'tool',
      ].sort(),
    );
  });

  it('error codes are UPPER_SNAKE_CASE', () => {
    for (const code of ERROR_CODES) expect(code).toMatch(/^[A-Z]+(_[A-Z]+)*$/);
  });
});
