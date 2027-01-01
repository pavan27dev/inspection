import type { ApiErrorBody } from '@hi/contracts';

/**
 * The login limit is read when the auth controller is first loaded, so this file
 * sets it before importing anything from the app.
 */
describe('Login rate limit', () => {
  it('blocks further attempts from one address after the limit is reached', async () => {
    process.env.LOGIN_RATE_LIMIT_PER_MINUTE = '3';
    const { API, createTestApp, resetDatabase } = await import('./helpers/app.js');
    const { createRoles, createUser } = await import('./helpers/fixtures.js');

    const t = await createTestApp();
    try {
      await resetDatabase(t.prisma);
      const roles = await createRoles(t.prisma);
      await createUser(t.prisma, roles.SUPER_ADMIN, { name: 'Anita Desai', email: 'anita@example.com' });

      const attempt = () =>
        t.http().post(`${API}/auth/login`).send({ identifier: 'anita@example.com', password: 'guess' });

      for (let i = 0; i < 3; i++) {
        await attempt().expect(401);
      }
      const blocked = await attempt().expect(429);
      expect((blocked.body as ApiErrorBody).code).toBe('RATE_LIMITED');

      // Other routes are not affected by the login limit.
      await t.http().get(`${API}/health`).expect(200);
    } finally {
      await t.close();
    }
  });

  it('caps the requests one address can make in a minute, at the number set for the installation', async () => {
    process.env.RATE_LIMIT_PER_MINUTE = '60';
    const { API, createTestApp } = await import('./helpers/app.js');
    const t = await createTestApp();
    delete process.env.RATE_LIMIT_PER_MINUTE;
    try {
      for (let i = 0; i < 60; i++) await t.http().get(`${API}/auth/me`).expect(401);
      const blocked = await t.http().get(`${API}/auth/me`).expect(429);
      expect((blocked.body as ApiErrorBody).code).toBe('RATE_LIMITED');
      expect(blocked.headers['retry-after']).toBeDefined();
      // Health checks from the server's own monitoring are never counted or refused.
      await t.http().get(`${API}/health/live`).expect(200);
    } finally {
      await t.close();
    }
  });
});
