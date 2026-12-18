import { describe, expect, it } from 'vitest';
import { parseFullName, RegistrationError } from './register-repository.ts';

describe('parseFullName', () => {
  it.each([
    ['cesarfranc0/adp-demo-repo', { owner: 'cesarfranc0', name: 'adp-demo-repo' }],
    ['  octo-org/my.repo_v2  ', { owner: 'octo-org', name: 'my.repo_v2' }],
  ])('parses %s', (input, expected) => {
    expect(parseFullName(input)).toEqual(expected);
  });

  it.each([
    'adp-demo-repo',
    'owner/name/extra',
    '-owner/name',
    'own--er/name',
    'owner/..',
    'owner/na me',
    'https://github.com/owner/name',
    `${'a'.repeat(40)}/name`,
  ])('rejects %s', (input) => {
    expect(() => parseFullName(input)).toThrow(RegistrationError);
  });
});
