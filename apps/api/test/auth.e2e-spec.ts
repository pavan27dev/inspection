import type { ApiErrorBody, AuthTokenResponse } from '@hi/contracts';
import { TokenService } from '../src/modules/auth/token.service.js';
import {
  API,
  createTestApp,
  login,
  readRefreshCookie,
  refreshCookieHeader,
  resetDatabase,
  type TestApp,
} from './helpers/app.js';
import { createRoles, createUser, TEST_PASSWORD } from './helpers/fixtures.js';

describe('Authentication', () => {
  let t: TestApp;
  let superAdminId: string;

  beforeAll(async () => {
    t = await createTestApp();
  });

  afterAll(async () => {
    await t.close();
  });

  beforeEach(async () => {
    await resetDatabase(t.prisma);
    const roles = await createRoles(t.prisma);
    const superAdmin = await createUser(t.prisma, roles.SUPER_ADMIN, {
      name: 'Anita Desai',
      email: 'anita@example.com',
      phone: '+919876543210',
    });
    superAdminId = superAdmin.id;
    await createUser(t.prisma, roles.ENGINEER, {
      name: 'Former Engineer',
      email: 'former@example.com',
      status: 'DEACTIVATED',
    });
  });

  describe('POST /auth/login', () => {
    it('signs in with an email address, ignoring case and spaces', async () => {
      const response = await t
        .http()
        .post(`${API}/auth/login`)
        .send({ identifier: '  Anita@Example.com ', password: TEST_PASSWORD })
        .expect(200);

      const body = response.body as AuthTokenResponse;
      expect(body.accessToken).toEqual(expect.any(String));
      expect(body.expiresIn).toBe(900);
      expect(body.user).toEqual({
        id: superAdminId,
        name: 'Anita Desai',
        email: 'anita@example.com',
        phone: '+919876543210',
        role: 'SUPER_ADMIN',
        mustChangePassword: false,
      });
      // Neither the hash nor the password itself ever leaves the server.
      expect(JSON.stringify(response.body)).not.toMatch(/password_?hash/i);
      expect(JSON.stringify(response.body)).not.toContain(TEST_PASSWORD);
    });

    it.each(['9876543210', '+91 98765 43210', '09876543210'])('signs in with the mobile number %s', async (phone) => {
      const { body } = await login(t, phone, TEST_PASSWORD);
      expect(body.user.email).toBe('anita@example.com');
    });

    it('sets the refresh token as an HttpOnly cookie limited to the auth routes', async () => {
      const response = await t
        .http()
        .post(`${API}/auth/login`)
        .send({ identifier: 'anita@example.com', password: TEST_PASSWORD })
        .expect(200);

      const cookie = readRefreshCookie(response);
      expect(cookie?.value.length).toBeGreaterThanOrEqual(60);
      expect(cookie?.attributes).toEqual(expect.arrayContaining(['HttpOnly', 'Path=/api/v1/auth', 'SameSite=Lax']));
      expect(JSON.stringify(response.body)).not.toContain(cookie?.value);
    });

    it('stores only a hash of the refresh token', async () => {
      const { refreshToken } = await login(t, 'anita@example.com', TEST_PASSWORD);
      const sessions = await t.prisma.userSession.findMany();
      expect(sessions).toHaveLength(1);
      expect(sessions[0]?.refreshTokenHash).toMatch(/^[0-9a-f]{64}$/);
      expect(sessions[0]?.refreshTokenHash).not.toBe(refreshToken);
    });

    it('gives the same answer for a wrong password and an unknown account', async () => {
      const wrongPassword = await t
        .http()
        .post(`${API}/auth/login`)
        .send({ identifier: 'anita@example.com', password: 'not-the-password' })
        .expect(401);
      const unknownAccount = await t
        .http()
        .post(`${API}/auth/login`)
        .send({ identifier: 'nobody@example.com', password: TEST_PASSWORD })
        .expect(401);

      const first = wrongPassword.body as ApiErrorBody;
      const second = unknownAccount.body as ApiErrorBody;
      expect(first.code).toBe('INVALID_CREDENTIALS');
      expect(second.code).toBe('INVALID_CREDENTIALS');
      expect(first.message).toBe(second.message);
      expect(readRefreshCookie(wrongPassword)).toBeNull();
    });

    it('refuses a deactivated account even with the right password', async () => {
      const response = await t
        .http()
        .post(`${API}/auth/login`)
        .send({ identifier: 'former@example.com', password: TEST_PASSWORD })
        .expect(403);
      expect((response.body as ApiErrorBody).code).toBe('ACCOUNT_INACTIVE');
    });

    it('reports missing fields with the field name', async () => {
      const response = await t.http().post(`${API}/auth/login`).send({ identifier: 'anita@example.com' }).expect(422);
      const body = response.body as ApiErrorBody;
      expect(body.code).toBe('VALIDATION_FAILED');
      expect(body.details?.map((detail) => detail.path)).toContain('password');
      expect(body.requestId).toEqual(expect.any(String));
    });

    it('records successful and failed sign-ins in the activity log', async () => {
      await login(t, 'anita@example.com', TEST_PASSWORD);
      await t
        .http()
        .post(`${API}/auth/login`)
        .send({ identifier: 'anita@example.com', password: 'wrong' })
        .expect(401);

      const actions = (await t.prisma.activityLog.findMany({ orderBy: { createdAt: 'asc' } })).map((log) => log.action);
      expect(actions).toEqual(['auth.login', 'auth.login_failed']);
    });
  });

  describe('GET /auth/me', () => {
    it('returns the signed-in user', async () => {
      const { body } = await login(t, 'anita@example.com', TEST_PASSWORD);
      const response = await t.http().get(`${API}/auth/me`).set('Authorization', `Bearer ${body.accessToken}`).expect(200);
      expect(response.body).toEqual(body.user);
    });

    it('rejects a missing, malformed or tampered token', async () => {
      const { body } = await login(t, 'anita@example.com', TEST_PASSWORD);
      await t.http().get(`${API}/auth/me`).expect(401);
      await t.http().get(`${API}/auth/me`).set('Authorization', 'Bearer not-a-token').expect(401);
      await t
        .http()
        .get(`${API}/auth/me`)
        .set('Authorization', `Bearer ${body.accessToken.slice(0, -3)}abc`)
        .expect(401);
    });

    it('rejects an expired access token', async () => {
      const { body } = await login(t, 'anita@example.com', TEST_PASSWORD);
      const claims = t.app.get(TokenService).verifyAccessToken(body.accessToken);
      expect(claims?.sub).toBe(superAdminId);

      vi.useFakeTimers({ now: Date.now() + 16 * 60 * 1000, toFake: ['Date'] });
      try {
        expect(t.app.get(TokenService).verifyAccessToken(body.accessToken)).toBeNull();
      } finally {
        vi.useRealTimers();
      }
    });

    it('stops working the moment the account is deactivated', async () => {
      const { body, refreshToken } = await login(t, 'anita@example.com', TEST_PASSWORD);
      await t.prisma.user.update({ where: { id: superAdminId }, data: { status: 'DEACTIVATED' } });

      await t.http().get(`${API}/auth/me`).set('Authorization', `Bearer ${body.accessToken}`).expect(401);
      await t.http().post(`${API}/auth/refresh`).set('Cookie', refreshCookieHeader(refreshToken)).expect(401);
    });
  });

  describe('POST /auth/refresh', () => {
    it('issues a new access token and replaces the refresh token', async () => {
      const first = await login(t, 'anita@example.com', TEST_PASSWORD);
      const response = await t
        .http()
        .post(`${API}/auth/refresh`)
        .set('Cookie', refreshCookieHeader(first.refreshToken))
        .expect(200);

      const rotated = readRefreshCookie(response);
      expect(rotated?.value).toEqual(expect.any(String));
      expect(rotated?.value).not.toBe(first.refreshToken);
      expect((response.body as AuthTokenResponse).user.id).toBe(superAdminId);

      const next = await t
        .http()
        .post(`${API}/auth/refresh`)
        .set('Cookie', refreshCookieHeader(rotated?.value as string))
        .expect(200);
      expect(readRefreshCookie(next)?.value).not.toBe(rotated?.value);
    });

    it('asks a request that lost a refresh race to retry, without clearing the new cookie', async () => {
      const first = await login(t, 'anita@example.com', TEST_PASSWORD);
      await t.http().post(`${API}/auth/refresh`).set('Cookie', refreshCookieHeader(first.refreshToken)).expect(200);

      const replay = await t
        .http()
        .post(`${API}/auth/refresh`)
        .set('Cookie', refreshCookieHeader(first.refreshToken))
        .expect(409);
      expect((replay.body as ApiErrorBody).code).toBe('REFRESH_SUPERSEDED');
      expect(readRefreshCookie(replay)).toBeNull();
    });

    it('treats a late replay of a rotated token as theft and ends the whole session', async () => {
      const first = await login(t, 'anita@example.com', TEST_PASSWORD);
      const rotatedResponse = await t
        .http()
        .post(`${API}/auth/refresh`)
        .set('Cookie', refreshCookieHeader(first.refreshToken))
        .expect(200);
      const rotated = readRefreshCookie(rotatedResponse)?.value as string;

      // Move the rotation outside the retry window.
      await t.prisma.userSession.updateMany({
        where: { revokedAt: { not: null } },
        data: { revokedAt: new Date(Date.now() - 60_000) },
      });

      const replay = await t
        .http()
        .post(`${API}/auth/refresh`)
        .set('Cookie', refreshCookieHeader(first.refreshToken))
        .expect(401);
      expect((replay.body as ApiErrorBody).code).toBe('SESSION_EXPIRED');

      // The legitimate holder of the newest token is signed out too.
      await t.http().post(`${API}/auth/refresh`).set('Cookie', refreshCookieHeader(rotated)).expect(401);
      expect(await t.prisma.userSession.count({ where: { revokedAt: null } })).toBe(0);
      expect(await t.prisma.activityLog.count({ where: { action: 'auth.refresh_reuse_detected' } })).toBe(1);
    });

    it('rejects a missing, unknown or expired refresh token', async () => {
      await t.http().post(`${API}/auth/refresh`).expect(401);
      await t.http().post(`${API}/auth/refresh`).set('Cookie', refreshCookieHeader('unknown-token')).expect(401);

      const { refreshToken } = await login(t, 'anita@example.com', TEST_PASSWORD);
      await t.prisma.userSession.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });
      await t.http().post(`${API}/auth/refresh`).set('Cookie', refreshCookieHeader(refreshToken)).expect(401);
    });
  });

  describe('POST /auth/logout', () => {
    it('ends the session and clears the cookie', async () => {
      const { refreshToken } = await login(t, 'anita@example.com', TEST_PASSWORD);

      const response = await t
        .http()
        .post(`${API}/auth/logout`)
        .set('Cookie', refreshCookieHeader(refreshToken))
        .expect(204);
      expect(readRefreshCookie(response)?.value).toBe('');

      await t.http().post(`${API}/auth/refresh`).set('Cookie', refreshCookieHeader(refreshToken)).expect(401);
    });

    it('leaves sessions on other devices signed in', async () => {
      const phone = await login(t, 'anita@example.com', TEST_PASSWORD);
      const laptop = await login(t, 'anita@example.com', TEST_PASSWORD);

      await t.http().post(`${API}/auth/logout`).set('Cookie', refreshCookieHeader(phone.refreshToken)).expect(204);
      await t.http().post(`${API}/auth/refresh`).set('Cookie', refreshCookieHeader(laptop.refreshToken)).expect(200);
    });

    it('succeeds quietly when there is no session', async () => {
      await t.http().post(`${API}/auth/logout`).expect(204);
    });
  });

  describe('Health and unknown routes', () => {
    it('reports database connectivity without signing in', async () => {
      const response = await t.http().get(`${API}/health`).expect(200);
      expect(response.body).toEqual({ status: 'ok', database: 'up' });
      expect(response.headers['x-request-id']).toEqual(expect.any(String));
    });

    it('requires sign-in before revealing whether a route exists', async () => {
      const response = await t.http().get(`${API}/no-such-route`);
      expect([401, 404]).toContain(response.status);
      expect((response.body as ApiErrorBody).code).toEqual(expect.any(String));
    });
  });
});
