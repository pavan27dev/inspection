import type { ApiErrorBody, AuthUser, ManagedUser, Paginated, SuperAdminDashboard } from '@hi/contracts';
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

const TEMP_PASSWORD = 'Temp-Password-4821';
const OWN_PASSWORD = 'My-Own-Password-77';

describe('User management', () => {
  let t: TestApp;
  let token: string;
  let superAdminId: string;
  let roles: Awaited<ReturnType<typeof createRoles>>;

  const auth = () => ({ Authorization: `Bearer ${token}` });
  const newAdmin = (overrides: Record<string, unknown> = {}) => ({
    name: 'Vikram Shah',
    email: 'vikram@example.com',
    phone: '98765 11111',
    password: TEMP_PASSWORD,
    ...overrides,
  });

  async function createVia(path: 'admins' | 'engineers', body: Record<string, unknown>): Promise<ManagedUser> {
    const response = await t.http().post(`${API}/super-admin/${path}`).set(auth()).send(body).expect(201);
    return response.body as ManagedUser;
  }

  beforeAll(async () => {
    t = await createTestApp();
  });

  afterAll(async () => {
    await t.close();
  });

  beforeEach(async () => {
    await resetDatabase(t.prisma);
    roles = await createRoles(t.prisma);
    const superAdmin = await createUser(t.prisma, roles.SUPER_ADMIN, {
      name: 'Anita Desai',
      email: 'anita@example.com',
      phone: '+919876543210',
    });
    superAdminId = superAdmin.id;
    token = (await login(t, 'anita@example.com', TEST_PASSWORD)).body.accessToken;
  });

  describe('creating accounts', () => {
    it('creates an Admin who can sign in with the temporary password', async () => {
      const created = await createVia('admins', newAdmin({ email: '  Vikram@Example.com ' }));

      expect(created).toEqual({
        id: expect.any(String),
        name: 'Vikram Shah',
        email: 'vikram@example.com',
        phone: '+919876511111',
        role: 'ADMIN',
        status: 'ACTIVE',
        mustChangePassword: true,
        lastLoginAt: null,
        createdAt: expect.any(String),
        assignedProjects: 0,
      });
      expect(JSON.stringify(created)).not.toMatch(/password_?hash/i);
      expect(JSON.stringify(created)).not.toContain(TEMP_PASSWORD);

      const session = await login(t, 'vikram@example.com', TEMP_PASSWORD);
      expect(session.body.user).toMatchObject({ role: 'ADMIN', mustChangePassword: true });
      // The mobile number works as a login too.
      await login(t, '9876511111', TEMP_PASSWORD);
    });

    it('creates an Engineer through the engineers path', async () => {
      const created = await createVia('engineers', {
        name: 'Ravi Kumar',
        email: 'ravi@example.com',
        phone: '+91 91234 56789',
        password: TEMP_PASSWORD,
      });
      expect(created).toMatchObject({ role: 'ENGINEER', phone: '+919123456789', mustChangePassword: true });

      const stored = await t.prisma.user.findUniqueOrThrow({ where: { id: created.id } });
      expect(stored.createdById).toBe(superAdminId);
      expect(stored.passwordHash).toMatch(/^\$2[aby]\$/);
      expect(stored.passwordHash).not.toContain(TEMP_PASSWORD);
    });

    it('refuses an email or mobile number that another account already uses, naming the field', async () => {
      await createVia('admins', newAdmin());

      const sameEmail = await t
        .http()
        .post(`${API}/super-admin/engineers`)
        .set(auth())
        .send(newAdmin({ email: 'VIKRAM@example.com', phone: '9000000001' }))
        .expect(409);
      expect((sameEmail.body as ApiErrorBody).code).toBe('CONFLICT');
      expect((sameEmail.body as ApiErrorBody).details).toEqual([
        { path: 'email', message: 'Another account already uses this email address' },
      ]);

      // Same number, written differently.
      const samePhone = await t
        .http()
        .post(`${API}/super-admin/admins`)
        .set(auth())
        .send(newAdmin({ email: 'other@example.com', phone: '+91-98765-11111' }))
        .expect(409);
      expect((samePhone.body as ApiErrorBody).details?.map((detail) => detail.path)).toEqual(['phone']);

      // The Super Admin's own details are protected too.
      const superAdminClash = await t
        .http()
        .post(`${API}/super-admin/admins`)
        .set(auth())
        .send(newAdmin({ email: 'anita@example.com', phone: '9876543210' }))
        .expect(409);
      expect((superAdminClash.body as ApiErrorBody).details?.map((detail) => detail.path)).toEqual(['email', 'phone']);

      expect(await t.prisma.user.count()).toBe(2);
    });

    it('turns a duplicate that slips past the check into a 409, not a server error', async () => {
      const [first, second] = await Promise.all([
        t.http().post(`${API}/super-admin/admins`).set(auth()).send(newAdmin()),
        t.http().post(`${API}/super-admin/admins`).set(auth()).send(newAdmin()),
      ]);
      expect([first.status, second.status].sort()).toEqual([201, 409]);
      expect(await t.prisma.user.count({ where: { email: 'vikram@example.com' } })).toBe(1);
    });

    it.each([
      ['a missing name', { name: ' ' }, 'name'],
      ['an invalid email', { email: 'not-an-email' }, 'email'],
      ['a mobile number with letters', { phone: '98765abcde' }, 'phone'],
      ['a mobile number that is too short', { phone: '+91 12345' }, 'phone'],
      ['a short password', { password: 'short' }, 'password'],
      ['a password padded with spaces', { password: '  padded-password  ' }, 'password'],
    ])('rejects %s', async (_label, overrides, field) => {
      const response = await t.http().post(`${API}/super-admin/admins`).set(auth()).send(newAdmin(overrides)).expect(422);
      const body = response.body as ApiErrorBody;
      expect(body.code).toBe('VALIDATION_FAILED');
      expect(body.details?.map((detail) => detail.path)).toContain(field);
      expect(await t.prisma.user.count()).toBe(1);
    });

    it('raises the dashboard counts', async () => {
      await createVia('admins', newAdmin());
      await createVia('engineers', newAdmin({ name: 'Ravi Kumar', email: 'ravi@example.com', phone: '9000000002' }));
      const response = await t.http().get(`${API}/super-admin/dashboard`).set(auth()).expect(200);
      expect((response.body as SuperAdminDashboard).totals).toMatchObject({ adminUsers: 1, engineers: 1 });
    });
  });

  describe('temporary passwords', () => {
    let adminToken: string;
    let adminRefresh: string;

    beforeEach(async () => {
      await createVia('admins', newAdmin());
      const session = await login(t, 'vikram@example.com', TEMP_PASSWORD);
      adminToken = session.body.accessToken;
      adminRefresh = session.refreshToken;
    });

    it('close every route except "who am I" and "change my password"', async () => {
      const me = await t.http().get(`${API}/auth/me`).set('Authorization', `Bearer ${adminToken}`).expect(200);
      expect((me.body as AuthUser).mustChangePassword).toBe(true);

      for (const path of ['/super-admin/dashboard', '/super-admin/admins', '/super-admin/engineers']) {
        const response = await t.http().get(`${API}${path}`).set('Authorization', `Bearer ${adminToken}`).expect(403);
        expect((response.body as ApiErrorBody).code).toBe('PASSWORD_CHANGE_REQUIRED');
      }
    });

    it('are replaced by the user, which opens the account and signs out their other devices', async () => {
      const otherDevice = await login(t, 'vikram@example.com', TEMP_PASSWORD);

      await t
        .http()
        .post(`${API}/auth/change-password`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ currentPassword: TEMP_PASSWORD, newPassword: OWN_PASSWORD })
        .expect(204);

      const me = await t.http().get(`${API}/auth/me`).set('Authorization', `Bearer ${adminToken}`).expect(200);
      expect((me.body as AuthUser).mustChangePassword).toBe(false);

      // Now the only refusal is about the role, not the password.
      const dashboard = await t
        .http()
        .get(`${API}/super-admin/dashboard`)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(403);
      expect((dashboard.body as ApiErrorBody).code).toBe('FORBIDDEN');

      await t.http().post(`${API}/auth/login`).send({ identifier: 'vikram@example.com', password: TEMP_PASSWORD }).expect(401);
      await login(t, 'vikram@example.com', OWN_PASSWORD);

      // This device stays signed in; the other one does not.
      await t.http().post(`${API}/auth/refresh`).set('Cookie', refreshCookieHeader(adminRefresh)).expect(200);
      await t.http().post(`${API}/auth/refresh`).set('Cookie', refreshCookieHeader(otherDevice.refreshToken)).expect(401);
    });

    it('cannot be replaced without the current password, or with the same password', async () => {
      const wrongCurrent = await t
        .http()
        .post(`${API}/auth/change-password`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ currentPassword: 'not-the-password', newPassword: OWN_PASSWORD })
        .expect(422);
      expect((wrongCurrent.body as ApiErrorBody).details).toEqual([
        { path: 'currentPassword', message: 'Your current password is incorrect' },
      ]);

      const unchanged = await t
        .http()
        .post(`${API}/auth/change-password`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ currentPassword: TEMP_PASSWORD, newPassword: TEMP_PASSWORD })
        .expect(422);
      expect((unchanged.body as ApiErrorBody).details?.map((detail) => detail.path)).toEqual(['newPassword']);

      const tooShort = await t
        .http()
        .post(`${API}/auth/change-password`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ currentPassword: TEMP_PASSWORD, newPassword: 'short' })
        .expect(422);
      expect((tooShort.body as ApiErrorBody).details?.map((detail) => detail.path)).toEqual(['newPassword']);

      await t.http().post(`${API}/auth/change-password`).send({ currentPassword: 'a', newPassword: OWN_PASSWORD }).expect(401);
      await login(t, 'vikram@example.com', TEMP_PASSWORD);
    });
  });

  describe('listing', () => {
    beforeEach(async () => {
      for (let index = 1; index <= 5; index++) {
        await createUser(t.prisma, roles.ADMIN, {
          name: `Admin ${index}`,
          email: `admin${index}@example.com`,
          phone: `+91900000010${index}`,
          status: index === 5 ? 'DEACTIVATED' : 'ACTIVE',
        });
      }
      await createUser(t.prisma, roles.ADMIN, { name: 'Leela Menon', email: 'leela@menon.example', phone: '+919811122233' });
      await createUser(t.prisma, roles.ENGINEER, { name: 'Ravi Kumar', email: 'ravi@example.com', phone: '+919700000001' });
    });

    const list = async (path: string) => {
      const response = await t.http().get(`${API}/super-admin/${path}`).set(auth()).expect(200);
      return response.body as Paginated<ManagedUser>;
    };

    it('returns only accounts of the requested kind, newest first', async () => {
      const admins = await list('admins');
      expect(admins.meta).toEqual({ page: 1, limit: 20, total: 6, totalPages: 1 });
      expect(admins.data.every((user) => user.role === 'ADMIN')).toBe(true);
      expect(admins.data[0]?.name).toBe('Leela Menon');

      const engineers = await list('engineers');
      expect(engineers.data.map((user) => user.name)).toEqual(['Ravi Kumar']);
      expect(JSON.stringify([admins, engineers])).not.toContain('anita@example.com');
    });

    it('pages without overlap or gaps', async () => {
      const first = await list('admins?limit=4&page=1');
      const second = await list('admins?limit=4&page=2');
      expect(first.meta).toEqual({ page: 1, limit: 4, total: 6, totalPages: 2 });
      expect(first.data).toHaveLength(4);
      expect(second.data).toHaveLength(2);
      expect(new Set([...first.data, ...second.data].map((user) => user.id)).size).toBe(6);

      const beyond = await list('admins?limit=4&page=9');
      expect(beyond.data).toEqual([]);
      expect(beyond.meta.total).toBe(6);
    });

    it('searches by name, email and mobile number in any format', async () => {
      expect((await list('admins?q=leela')).data.map((user) => user.name)).toEqual(['Leela Menon']);
      expect((await list('admins?q=MENON.example')).data.map((user) => user.name)).toEqual(['Leela Menon']);
      expect((await list(`admins?q=${encodeURIComponent('98111 22233')}`)).data.map((user) => user.name)).toEqual([
        'Leela Menon',
      ]);
      expect((await list('admins?q=nobody-by-this-name')).meta.total).toBe(0);
      // A search never reaches across kinds.
      expect((await list('admins?q=ravi')).meta.total).toBe(0);
    });

    it('filters by status', async () => {
      expect((await list('admins?status=DEACTIVATED')).data.map((user) => user.name)).toEqual(['Admin 5']);
      expect((await list('admins?status=ACTIVE')).meta.total).toBe(5);
    });

    it.each(['page=0', 'limit=500', 'status=PAUSED', 'page=abc'])('rejects ?%s', async (query) => {
      const response = await t.http().get(`${API}/super-admin/admins?${query}`).set(auth()).expect(422);
      expect((response.body as ApiErrorBody).code).toBe('VALIDATION_FAILED');
    });
  });

  describe('editing', () => {
    let admin: ManagedUser;
    let engineer: ManagedUser;

    beforeEach(async () => {
      admin = await createVia('admins', newAdmin());
      engineer = await createVia('engineers', newAdmin({ name: 'Ravi Kumar', email: 'ravi@example.com', phone: '9000000002' }));
    });

    it('changes the name, email and mobile number', async () => {
      const response = await t
        .http()
        .put(`${API}/super-admin/admins/${admin.id}`)
        .set(auth())
        .send({ name: 'Vikram R. Shah', email: 'V.Shah@Example.com', phone: '9000000009' })
        .expect(200);
      expect(response.body).toMatchObject({ name: 'Vikram R. Shah', email: 'v.shah@example.com', phone: '+919000000009' });

      await t.http().post(`${API}/auth/login`).send({ identifier: 'vikram@example.com', password: TEMP_PASSWORD }).expect(401);
      await login(t, 'v.shah@example.com', TEMP_PASSWORD);
    });

    it('lets a user keep their own email and number while changing something else', async () => {
      await t
        .http()
        .put(`${API}/super-admin/admins/${admin.id}`)
        .set(auth())
        .send({ name: 'Vikram Shah Jr', email: admin.email, phone: '98765 11111' })
        .expect(200);
    });

    it('refuses details that belong to someone else', async () => {
      const response = await t
        .http()
        .put(`${API}/super-admin/admins/${admin.id}`)
        .set(auth())
        .send({ email: 'ravi@example.com' })
        .expect(409);
      expect((response.body as ApiErrorBody).details?.map((detail) => detail.path)).toEqual(['email']);
    });

    it('rejects an empty update', async () => {
      await t.http().put(`${API}/super-admin/admins/${admin.id}`).set(auth()).send({}).expect(422);
    });

    it('answers 404 for the wrong kind of account, the Super Admin, an unknown id and a malformed id', async () => {
      const paths = [
        `admins/${engineer.id}`,
        `engineers/${admin.id}`,
        `admins/${superAdminId}`,
        'admins/00000000-0000-4000-8000-000000000000',
        'admins/not-a-uuid',
      ];
      for (const path of paths) {
        await t.http().get(`${API}/super-admin/${path}`).set(auth()).expect(404);
        await t.http().put(`${API}/super-admin/${path}`).set(auth()).send({ name: 'Changed Name' }).expect(404);
        await t.http().patch(`${API}/super-admin/${path}/status`).set(auth()).send({ status: 'DEACTIVATED' }).expect(404);
        await t.http().post(`${API}/super-admin/${path}/reset-password`).set(auth()).send({ password: TEMP_PASSWORD }).expect(404);
      }
      expect((await t.prisma.user.findUniqueOrThrow({ where: { id: superAdminId } })).status).toBe('ACTIVE');
      expect((await t.prisma.user.findUniqueOrThrow({ where: { id: engineer.id } })).name).toBe('Ravi Kumar');
    });
  });

  describe('deactivating and reactivating', () => {
    it('signs the user out at once and blocks sign-in until reactivated', async () => {
      const admin = await createVia('admins', newAdmin());
      const session = await login(t, 'vikram@example.com', TEMP_PASSWORD);

      const deactivated = await t
        .http()
        .patch(`${API}/super-admin/admins/${admin.id}/status`)
        .set(auth())
        .send({ status: 'DEACTIVATED' })
        .expect(200);
      expect((deactivated.body as ManagedUser).status).toBe('DEACTIVATED');

      await t.http().get(`${API}/auth/me`).set('Authorization', `Bearer ${session.body.accessToken}`).expect(401);
      await t.http().post(`${API}/auth/refresh`).set('Cookie', refreshCookieHeader(session.refreshToken)).expect(401);
      const blocked = await t
        .http()
        .post(`${API}/auth/login`)
        .send({ identifier: 'vikram@example.com', password: TEMP_PASSWORD })
        .expect(403);
      expect((blocked.body as ApiErrorBody).code).toBe('ACCOUNT_INACTIVE');
      expect(readRefreshCookie(blocked)).toBeNull();

      await t.http().patch(`${API}/super-admin/admins/${admin.id}/status`).set(auth()).send({ status: 'ACTIVE' }).expect(200);
      await login(t, 'vikram@example.com', TEMP_PASSWORD);
    });

    it('rejects a status other than active or deactivated', async () => {
      const admin = await createVia('admins', newAdmin());
      await t.http().patch(`${API}/super-admin/admins/${admin.id}/status`).set(auth()).send({ status: 'INVITED' }).expect(422);
    });
  });

  describe('resetting a password', () => {
    it('replaces the password, signs the user out and forces a change at next sign-in', async () => {
      const admin = await createVia('admins', newAdmin());
      const first = await login(t, 'vikram@example.com', TEMP_PASSWORD);
      await t
        .http()
        .post(`${API}/auth/change-password`)
        .set('Authorization', `Bearer ${first.body.accessToken}`)
        .send({ currentPassword: TEMP_PASSWORD, newPassword: OWN_PASSWORD })
        .expect(204);

      const NEW_TEMP = 'Second-Temp-9911';
      await t
        .http()
        .post(`${API}/super-admin/admins/${admin.id}/reset-password`)
        .set(auth())
        .send({ password: NEW_TEMP })
        .expect(204);

      await t.http().post(`${API}/auth/refresh`).set('Cookie', refreshCookieHeader(first.refreshToken)).expect(401);
      await t.http().post(`${API}/auth/login`).send({ identifier: 'vikram@example.com', password: OWN_PASSWORD }).expect(401);
      const session = await login(t, 'vikram@example.com', NEW_TEMP);
      expect(session.body.user.mustChangePassword).toBe(true);
    });

    it('rejects a weak temporary password', async () => {
      const admin = await createVia('admins', newAdmin());
      await t.http().post(`${API}/super-admin/admins/${admin.id}/reset-password`).set(auth()).send({ password: '1234' }).expect(422);
    });
  });

  describe('who may manage users', () => {
    it('requires sign-in', async () => {
      await t.http().get(`${API}/super-admin/admins`).expect(401);
      await t.http().post(`${API}/super-admin/engineers`).send(newAdmin()).expect(401);
    });

    it('is closed to Admins and Engineers, for reading and for writing', async () => {
      const admin = await createUser(t.prisma, roles.ADMIN, { name: 'Leela Menon', email: 'leela@example.com' });
      await createUser(t.prisma, roles.ENGINEER, { name: 'Ravi Kumar', email: 'ravi@example.com' });

      for (const email of ['leela@example.com', 'ravi@example.com']) {
        const bearer = { Authorization: `Bearer ${(await login(t, email, TEST_PASSWORD)).body.accessToken}` };
        const responses = await Promise.all([
          t.http().get(`${API}/super-admin/admins`).set(bearer),
          t.http().get(`${API}/super-admin/engineers`).set(bearer),
          t.http().post(`${API}/super-admin/engineers`).set(bearer).send(newAdmin()),
          t.http().put(`${API}/super-admin/admins/${admin.id}`).set(bearer).send({ name: 'Hijacked' }),
          t.http().patch(`${API}/super-admin/admins/${admin.id}/status`).set(bearer).send({ status: 'DEACTIVATED' }),
          t.http().post(`${API}/super-admin/admins/${admin.id}/reset-password`).set(bearer).send({ password: TEMP_PASSWORD }),
        ]);
        for (const response of responses) {
          expect(response.status).toBe(403);
          expect((response.body as ApiErrorBody).code).toBe('FORBIDDEN');
        }
      }
      expect(await t.prisma.user.count()).toBe(3);
      expect((await t.prisma.user.findUniqueOrThrow({ where: { id: admin.id } })).name).toBe('Leela Menon');
    });
  });

  it('records who did what, without ever recording a password', async () => {
    const admin = await createVia('admins', newAdmin());
    await t.http().put(`${API}/super-admin/admins/${admin.id}`).set(auth()).send({ name: 'Vikram R. Shah' }).expect(200);
    await t.http().post(`${API}/super-admin/admins/${admin.id}/reset-password`).set(auth()).send({ password: 'Second-Temp-9911' }).expect(204);
    await t.http().patch(`${API}/super-admin/admins/${admin.id}/status`).set(auth()).send({ status: 'DEACTIVATED' }).expect(200);
    await t.http().patch(`${API}/super-admin/admins/${admin.id}/status`).set(auth()).send({ status: 'ACTIVE' }).expect(200);

    const logs = await t.prisma.activityLog.findMany({
      where: { entityId: admin.id, action: { startsWith: 'user.' } },
      orderBy: { createdAt: 'asc' },
    });
    expect(logs.map((log) => log.action)).toEqual([
      'user.created',
      'user.updated',
      'user.password_reset',
      'user.deactivated',
      'user.activated',
    ]);
    expect(logs.every((log) => log.actorId === superAdminId)).toBe(true);
    expect(logs[1]?.metadata).toEqual({ role: 'ADMIN', changed: ['name'] });
    const everything = JSON.stringify(await t.prisma.activityLog.findMany());
    expect(everything).not.toContain(TEMP_PASSWORD);
    expect(everything).not.toContain('Second-Temp-9911');
  });
});
