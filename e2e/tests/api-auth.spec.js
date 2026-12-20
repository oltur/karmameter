const { test, expect } = require('@playwright/test');
const { ADMIN_EMAIL } = require('../support/app');

// Exercises the API through the same /api path the browser uses. These are
// the checks that actually matter for security: the UI hiding a button is
// presentation, whereas these assertions are the enforcement.
//
// With the identity stub in place the bearer token IS the email address, so
// "signing in" as anyone is a matter of sending their address as the token.
const asUser = (email) => ({ headers: { Authorization: `Bearer ${email}` } });

test.describe('API authorisation', () => {
  const PROTECTED = [
    ['get', '/api/me'],
    ['get', '/api/users'],
    ['post', '/api/users'],
    ['get', '/api/places'],
    ['put', '/api/places/anything'],
    ['delete', '/api/places/anything'],
    ['delete', '/api/places'],
    ['get', '/api/nearbySearch?lat=52.3&lng=4.9&radius=1000&type=cafe'],
    ['get', '/api/elevation'],
  ];

  for (const [method, path] of PROTECTED) {
    test(`${method.toUpperCase()} ${path} refuses an anonymous caller`, async ({ request }) => {
      const res = await request[method](path);
      expect(res.status(), await res.text()).toBe(401);
    });
  }

  test('refuses a forged token', async ({ request }) => {
    const res = await request.get('/api/me', asUser('not-a-real-token'));
    expect(res.status()).toBe(401);
  });

  test('refuses an address that is not on the allow-list', async ({ request }) => {
    const res = await request.get('/api/me', asUser('stranger@example.com'));
    expect(res.status()).toBe(403);
    expect((await res.json()).message).toMatch(/not authorized/i);
  });

  test('admin is recognised as an admin', async ({ request }) => {
    const res = await request.get('/api/me', asUser(ADMIN_EMAIL));
    expect(res.status()).toBe(200);
    expect(await res.json()).toMatchObject({ email: ADMIN_EMAIL, isAdmin: true });
  });

  test.describe('account management', () => {
    const member = 'member@example.com';

    test.beforeEach(async ({ request }) => {
      await request.delete(`/api/users/${encodeURIComponent(member)}`, asUser(ADMIN_EMAIL));
    });

    test('an admin can add, promote, demote and remove an account', async ({ request }) => {
      const added = await request.post('/api/users', {
        ...asUser(ADMIN_EMAIL),
        data: { email: member, isAdmin: false },
      });
      expect(added.status()).toBe(201);

      // The new member can use the app but not administer it.
      expect((await request.get('/api/places', asUser(member))).status()).toBe(200);
      expect((await request.get('/api/users', asUser(member))).status()).toBe(403);

      const promoted = await request.put(`/api/users/${encodeURIComponent(member)}`, {
        ...asUser(ADMIN_EMAIL),
        data: { isAdmin: true },
      });
      expect(promoted.status()).toBe(200);
      expect((await request.get('/api/users', asUser(member))).status()).toBe(200);

      const demoted = await request.put(`/api/users/${encodeURIComponent(member)}`, {
        ...asUser(ADMIN_EMAIL),
        data: { isAdmin: false },
      });
      expect(demoted.status()).toBe(200);
      expect((await request.get('/api/users', asUser(member))).status()).toBe(403);

      expect((await request.delete(`/api/users/${encodeURIComponent(member)}`, asUser(ADMIN_EMAIL))).status()).toBe(204);
      // Removed accounts lose access immediately.
      expect((await request.get('/api/me', asUser(member))).status()).toBe(403);
    });

    test('a non-admin cannot grant themselves access', async ({ request }) => {
      await request.post('/api/users', { ...asUser(ADMIN_EMAIL), data: { email: member, isAdmin: false } });
      const res = await request.post('/api/users', {
        ...asUser(member),
        data: { email: 'attacker@example.com', isAdmin: true },
      });
      expect(res.status()).toBe(403);
      // And the attempt really did not land.
      expect((await request.get('/api/me', asUser('attacker@example.com'))).status()).toBe(403);
    });

    test('rejects a malformed address and a duplicate', async ({ request }) => {
      expect((await request.post('/api/users', { ...asUser(ADMIN_EMAIL), data: { email: 'not-an-email' } })).status()).toBe(400);
      await request.post('/api/users', { ...asUser(ADMIN_EMAIL), data: { email: member } });
      expect((await request.post('/api/users', { ...asUser(ADMIN_EMAIL), data: { email: member } })).status()).toBe(409);
    });

    test('normalises case and surrounding whitespace', async ({ request }) => {
      await request.delete('/api/users/mixed@example.com', asUser(ADMIN_EMAIL));
      const res = await request.post('/api/users', {
        ...asUser(ADMIN_EMAIL),
        data: { email: '  Mixed@Example.COM ' },
      });
      expect(res.status()).toBe(201);
      expect((await res.json()).email).toBe('mixed@example.com');
      await request.delete('/api/users/mixed@example.com', asUser(ADMIN_EMAIL));
    });

    test('an admin cannot lock themselves out', async ({ request }) => {
      const demote = await request.put(`/api/users/${encodeURIComponent(ADMIN_EMAIL)}`, {
        ...asUser(ADMIN_EMAIL),
        data: { isAdmin: false },
      });
      expect(demote.status()).toBe(400);

      const remove = await request.delete(`/api/users/${encodeURIComponent(ADMIN_EMAIL)}`, asUser(ADMIN_EMAIL));
      expect(remove.status()).toBe(400);

      // Still an admin afterwards.
      expect((await request.get('/api/me', asUser(ADMIN_EMAIL))).json()).resolves.toMatchObject({ isAdmin: true });
    });

    test('reports a missing account as missing, not as a last-admin problem', async ({ request }) => {
      const res = await request.put('/api/users/nobody@example.com', {
        ...asUser(ADMIN_EMAIL),
        data: { isAdmin: false },
      });
      expect(res.status()).toBe(404);
    });
  });

  test.describe('place deletion', () => {
    const place_id = 'e2e-delete-test-place';

    test.afterEach(async ({ request }) => {
      await request.delete(`/api/places/${place_id}`, asUser(ADMIN_EMAIL));
    });

    test('an admin can delete a place by its Google place_id', async ({ request }) => {
      const created = await request.post('/api/places', {
        ...asUser(ADMIN_EMAIL),
        data: { place_id },
      });
      expect(created.status()).toBe(200);

      // Regression: DELETE used to match _id (the Mongo ObjectId) against
      // this route param, which is place_id - it always returned 204
      // without deleting anything.
      const deleted = await request.delete(`/api/places/${place_id}`, asUser(ADMIN_EMAIL));
      expect(deleted.status()).toBe(204);

      const remaining = await request.get(`/api/places?place_id=${place_id}`, asUser(ADMIN_EMAIL));
      expect(await remaining.json()).toEqual([]);
    });
  });
});
