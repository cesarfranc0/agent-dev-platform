// Oracle test for BUG-002. Never shown to agents (see evals/cases/README.md).
import { describe, expect, it } from 'vitest';
import { createUserStore } from '../../src/users.ts';

describe('BUG-002: deleted users in listUsers', () => {
  it('lists only active users', () => {
    const store = createUserStore();
    const alice = store.createUser({ email: 'alice@example.com', name: 'Alice', password: 'pw' });
    const bob = store.createUser({ email: 'bob@example.com', name: 'Bob', password: 'pw' });
    store.deleteUser(alice.id);
    expect(store.listUsers().map((u) => u.id)).toEqual([bob.id]);
  });

  it('returns an empty list when every user is deleted', () => {
    const store = createUserStore();
    const alice = store.createUser({ email: 'alice@example.com', name: 'Alice', password: 'pw' });
    store.deleteUser(alice.id);
    expect(store.listUsers()).toEqual([]);
  });

  it('lets a deleted email be registered again and listed once', () => {
    const store = createUserStore();
    const first = store.createUser({ email: 'alice@example.com', name: 'Alice', password: 'pw' });
    store.deleteUser(first.id);
    store.createUser({ email: 'alice@example.com', name: 'Alice again', password: 'pw' });
    expect(store.listUsers().map((u) => u.name)).toEqual(['Alice again']);
  });
});
