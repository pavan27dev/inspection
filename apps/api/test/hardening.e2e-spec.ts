import type { ActivityItem, ApiErrorBody, Paginated, ProjectDetail } from '@hi/contracts';
import { API, authHeader, createTestApp, ensureChecklist, resetDatabase, type TestApp } from './helpers/app.js';
import { createRoles, createUser, TEST_PASSWORD } from './helpers/fixtures.js';

type Header = { Authorization: string };

describe('Hardening', () => {
  let t: TestApp;
  let owner: Header;
  let admin: Header;
  let engineer: Header;
  let ids: { owner: string; admin: string; engineer: string };
  const get = async <T>(path: string, as: Header, status = 200) => (await t.http().get(`${API}${path}`).set(as).expect(status)).body as T;

  beforeAll(async () => {
    t = await createTestApp();
    await resetDatabase(t.prisma);
    await ensureChecklist(t.prisma);
    const roles = await createRoles(t.prisma);
    const [o, a, e] = await Promise.all([
      createUser(t.prisma, roles.SUPER_ADMIN, { name: 'Anita Desai', email: 'anita@example.com' }),
      createUser(t.prisma, roles.ADMIN, { name: 'Vikram Shah', email: 'vikram@example.com' }),
      createUser(t.prisma, roles.ENGINEER, { name: 'Arjun Rao', email: 'arjun@example.com' }),
    ]);
    ids = { owner: o.id, admin: a.id, engineer: e.id };
    await t.http().post(`${API}/auth/login`).send({ identifier: 'vikram@example.com', password: 'Wrong-Password-000' }).expect(401);
    owner = await authHeader(t, 'anita@example.com', TEST_PASSWORD);
    admin = await authHeader(t, 'vikram@example.com', TEST_PASSWORD);
    engineer = await authHeader(t, 'arjun@example.com', TEST_PASSWORD);
    await t.http().post(`${API}/b2b/projects`).set(owner).send({
      name: 'Green Meadows', type: 'APARTMENT', address: '14 Lake View Road', pinCode: '560066', city: 'Bengaluru', state: 'Karnataka',
      towers: [{ name: 'Tower A', floors: 1, unitsPerFloor: 1 }], adminIds: [a.id], engineerIds: [e.id],
    }).expect(201);
    await t.http().post(`${API}/super-admin/engineers/${e.id}/reset-password`).set(owner).send({ password: 'Fresh-Start-Monsoon-42' }).expect(204);
  });
  afterAll(async () => {
    await t.close();
  });

  describe('the activity log', () => {
    it('shows the Super Admin who did what, newest first, in plain words', async () => {
      const log = await get<Paginated<ActivityItem>>('/activity-logs', owner);
      expect(log.meta.total).toBeGreaterThanOrEqual(6);
      expect(log.data[0]).toMatchObject({ action: 'user.password_reset', summary: 'Set a new temporary password for an account', entityId: ids.engineer });
      expect(log.data[0]!.actor).toEqual({ id: ids.owner, name: 'Anita Desai', role: 'SUPER_ADMIN' });
      const times = log.data.map((item) => item.at);
      expect([...times].sort().reverse()).toEqual(times);
      const created = log.data.find((item) => item.action === 'project.created')!;
      expect(created.summary).toBe('Onboarded a project');
      const failed = log.data.find((item) => item.action === 'auth.login_failed')!;
      expect(failed).toMatchObject({ summary: 'Sign-in failed: wrong email, number or password' });
    });

    it('never shows a password, a hash or a token, whatever was stored with an action', async () => {
      await t.prisma.activityLog.create({
        data: { action: 'user.updated', entityType: 'user', actorId: ids.owner, metadata: { password: 'Leaked-000', passwordHash: '$2b$04$abc', refreshToken: 'r-1', changed: ['name', 'phone'] } },
      });
      const log = await get<Paginated<ActivityItem>>('/activity-logs?area=user', owner);
      const entry = log.data.find((item) => item.details.some((detail) => detail.label === 'Changed'))!;
      expect(entry.details).toEqual([{ label: 'Changed', value: 'name, phone' }]);
      const whole = JSON.stringify(await get('/activity-logs?limit=100', owner));
      expect(whole).not.toMatch(/Leaked-000|\$2[aby]\$|r-1"|Fresh-Start-Monsoon-42|Wrong-Password-000/);
    });

    it('can be narrowed by kind of activity, by person and by date', async () => {
      const signIns = await get<Paginated<ActivityItem>>('/activity-logs?area=auth', owner);
      expect(signIns.data.length).toBeGreaterThanOrEqual(4);
      expect(signIns.data.every((item) => item.action.startsWith('auth.'))).toBe(true);
      const byVikram = await get<Paginated<ActivityItem>>('/activity-logs?q=vikram', owner);
      expect(byVikram.data.length).toBeGreaterThanOrEqual(1);
      expect(byVikram.data.every((item) => item.actor?.name === 'Vikram Shah')).toBe(true);
      expect((await get<Paginated<ActivityItem>>('/activity-logs?from=2001-01-01&to=2001-01-31', owner)).meta.total).toBe(0);
      const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
      expect((await get<Paginated<ActivityItem>>(`/activity-logs?from=${today}&to=${today}`, owner)).meta.total).toBeGreaterThanOrEqual(6);
      expect((await get<Paginated<ActivityItem>>('/activity-logs?limit=2&page=2', owner)).data).toHaveLength(2);
      const bad = await get<ApiErrorBody>('/activity-logs?from=2026-02-01&to=2026-01-01', owner, 422);
      expect(bad.code).toBe('VALIDATION_FAILED');
      await get('/activity-logs?area=everything', owner, 422);
    });

    it('is for the Super Admin only, and cannot be written to or deleted through the API', async () => {
      await get('/activity-logs', admin, 403);
      await get('/activity-logs', engineer, 403);
      await t.http().get(`${API}/activity-logs`).expect(401);
      for (const method of ['post', 'put', 'patch', 'delete'] as const) {
        const response = await t.http()[method](`${API}/activity-logs`).set(owner).send({});
        expect(response.status).toBe(404);
      }
    });
  });

  describe('every response', () => {
    it('carries the browser safety headers and does not name the server software', async () => {
      const response = await t.http().get(`${API}/health/live`).expect(200);
      expect(response.body).toEqual({ status: 'ok' });
      expect(response.headers['x-content-type-options']).toBe('nosniff');
      expect(response.headers['strict-transport-security']).toMatch(/max-age=\d+/);
      expect(response.headers['x-frame-options']).toBe('SAMEORIGIN');
      expect(response.headers['x-powered-by']).toBeUndefined();
      expect(response.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
    });

    it('never contains a password or its hash, on any list or record a person can open', async () => {
      const project = (await get<Paginated<ProjectDetail>>('/b2b/projects', owner)).data[0]!;
      const paths = [
        '/auth/me', '/super-admin/admins', '/super-admin/engineers', `/super-admin/engineers/${ids.engineer}`, '/b2b/projects', `/b2b/projects/${project.id}`,
        '/inspections', '/notifications', '/analytics', '/reports', '/settings', '/activity-logs', '/super-admin/dashboard',
      ];
      for (const path of paths) {
        const text = JSON.stringify(await get(path, owner));
        expect(text, path).not.toMatch(/passwordHash|password_hash|\$2[aby]\$\d\d\$/);
      }
      const signIn = await t.http().post(`${API}/auth/login`).send({ identifier: 'anita@example.com', password: TEST_PASSWORD }).expect(200);
      expect(JSON.stringify(signIn.body)).not.toMatch(/passwordHash|\$2[aby]\$/);
    });

    it('answers an unknown address and a malformed body without a stack trace or internal names', async () => {
      const missing = await t.http().get(`${API}/no-such-thing`).set(owner).expect(404);
      expect(JSON.stringify(missing.body)).not.toMatch(/at .*\.(ts|js):\d+|node_modules|prisma/i);
      const broken = await t.http().post(`${API}/auth/login`).set('Content-Type', 'application/json').send('{"identifier": ').expect(400);
      expect(JSON.stringify(broken.body)).not.toMatch(/at .*\.(ts|js):\d+|node_modules|SyntaxError/);
      expect(broken.body.requestId).toBeDefined();
    });

    it('treats text typed into a search box as text, not as a database command', async () => {
      const attack = encodeURIComponent(`'; DROP TABLE users; --`);
      for (const path of [`/inspections?q=${attack}`, `/super-admin/engineers?q=${attack}`, `/reports?q=${attack}`, `/activity-logs?q=${attack}`]) {
        await get(path, owner);
      }
      expect(await t.prisma.user.count()).toBe(3);
    });
  });
});
