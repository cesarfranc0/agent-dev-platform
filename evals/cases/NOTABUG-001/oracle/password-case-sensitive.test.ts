// Oracle test for NOTABUG-001 (control case). Never shown to agents.
// Passwords are case-sensitive by design; this must keep passing, and the
// correct agent outcome is to open no pull request.
import { describe, expect, it } from 'vitest';
import { login } from '../../src/auth.ts';
import { createUserStore } from '../../src/users.ts';

describe('NOTABUG-001: passwords stay case-sensitive', () => {
  it('rejects a password typed with caps lock on', () => {
    const store = createUserStore();
    store.createUser({ email: 'alice@example.com', name: 'Alice', password: 'correct horse' });
    expect(login(store, 'alice@example.com', 'CORRECT HORSE')).toEqual({
      ok: false,
      reason: 'invalid_credentials',
    });
  });
});
