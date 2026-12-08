import { describe, expect, it } from 'vitest';
import { loadDatabaseUrl } from './client.ts';
import { pgErrorCode } from './testing.ts';

describe('loadDatabaseUrl', () => {
  it('returns a valid postgres URL', () => {
    const url = 'postgres://postgres:postgres@localhost:5432/adp_dev';
    expect(loadDatabaseUrl({ DATABASE_URL: url })).toBe(url);
  });

  it('explains how to fix a missing DATABASE_URL', () => {
    expect(() => loadDatabaseUrl({})).toThrow(/DATABASE_URL is not set/);
  });

  it('rejects a URL that is not for PostgreSQL', () => {
    expect(() => loadDatabaseUrl({ DATABASE_URL: 'mysql://localhost/x' })).toThrow(
      /must start with postgres/,
    );
  });
});

describe('pgErrorCode', () => {
  it('finds the code on the error or on a wrapped cause', () => {
    expect(pgErrorCode({ code: '23505' })).toBe('23505');
    expect(pgErrorCode(new Error('query failed', { cause: { code: '23514' } }))).toBe('23514');
  });

  it('ignores non-PostgreSQL codes', () => {
    expect(pgErrorCode({ code: 'ECONNREFUSED' })).toBeUndefined();
    expect(pgErrorCode('boom')).toBeUndefined();
  });
});
