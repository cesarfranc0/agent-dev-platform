// Oracle test for BUG-001. Never shown to agents: the validator copies it into
// tests/oracle/ of a demo-repo checkout, hence the ../../src imports.
import { describe, expect, it } from 'vitest';
import { login } from '../../src/auth.ts';
import { createUserStore } from '../../src/users.ts';

function storeWithAlice() {
  const store = createUserStore();
  const user = store.createUser({
    email: 'alice@example.com',
    name: 'Alice',
    password: 'correct horse',
  });
  return { store, user };
}

describe('BUG-001: email case in login', () => {
  it.each(['Alice@Example.com', 'ALICE@EXAMPLE.COM', '  Alice@example.com '])(
    'accepts %j',
    (email) => {
      const { store, user } = storeWithAlice();
      expect(login(store, email, 'correct horse')).toEqual({ ok: true, userId: user.id });
    },
  );

  it('still rejects a wrong password with a differently-cased email', () => {
    const { store } = storeWithAlice();
    expect(login(store, 'Alice@Example.com', 'wrong')).toEqual({
      ok: false,
      reason: 'invalid_credentials',
    });
  });
});
