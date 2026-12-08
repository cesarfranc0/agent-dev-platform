// Oracle test for BUG-003. Never shown to agents (see evals/cases/README.md).
// Checks status codes and that an error message exists, not its exact wording.
import { describe, expect, it } from 'vitest';
import { createUserHandler } from '../../src/handlers.ts';
import { createUserStore } from '../../src/users.ts';

const valid = { email: 'alice@example.com', name: 'Alice', password: 'correct horse' };

describe('BUG-003: invalid input to POST /users', () => {
  it.each([
    ['missing email', { name: 'Alice', password: 'pw' }],
    ['missing password', { email: 'alice@example.com', name: 'Alice' }],
    ['non-string email', { ...valid, email: 42 }],
    ['empty name', { ...valid, name: '   ' }],
    ['null body', null],
    ['string body', 'not an object'],
  ])('returns 400 with an error message for %s', (_label, body) => {
    const response = createUserHandler(createUserStore(), { body });
    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: expect.any(String) });
  });

  it('still creates a valid user with 201', () => {
    expect(createUserHandler(createUserStore(), { body: valid }).status).toBe(201);
  });
});
