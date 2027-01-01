import type {
  ApiErrorBody,
  AssignableEngineer,
  AssignResult,
  InspectionDetail,
  InspectionListItem,
  NotificationList,
  Paginated,
  ProjectDetail,
} from '@hi/contracts';
import { API, authHeader, createTestApp, resetDatabase, type TestApp } from './helpers/app.js';
import { createRoles, createUser, TEST_PASSWORD } from './helpers/fixtures.js';

describe('Assigning inspections', () => {
  let t: TestApp;
  let roles: Awaited<ReturnType<typeof createRoles>>;
  let owner: { Authorization: string };
  let admin: { Authorization: string };
  let ids: { admin: string; arjun: string; kavya: string; rohan: string };
  let project: ProjectDetail;
  let rows: InspectionListItem[];

  const assign = (as: { Authorization: string }, body: Record<string, unknown>) =>
    t.http().post(`${API}/inspections/assign`).set(as).send(body);
  const detail = async (id: string, as = owner) =>
    (await t.http().get(`${API}/inspections/${id}`).set(as).expect(200)).body as InspectionDetail;

  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(async () => {
    await t.close();
  });

  beforeEach(async () => {
    await resetDatabase(t.prisma);
    roles = await createRoles(t.prisma);
    await createUser(t.prisma, roles.SUPER_ADMIN, { name: 'Anita Desai', email: 'anita@example.com' });
    const [adminUser, arjun, kavya, rohan] = await Promise.all([
      createUser(t.prisma, roles.ADMIN, { name: 'Vikram Shah', email: 'vikram@example.com' }),
      createUser(t.prisma, roles.ENGINEER, { name: 'Arjun Rao', email: 'arjun@example.com', phone: '+919811111111' }),
      createUser(t.prisma, roles.ENGINEER, { name: 'Kavya Menon', email: 'kavya@example.com' }),
      createUser(t.prisma, roles.ENGINEER, { name: 'Rohan Das', email: 'rohan@example.com' }),
    ]);
    ids = { admin: adminUser.id, arjun: arjun.id, kavya: kavya.id, rohan: rohan.id };
    owner = await authHeader(t, 'anita@example.com', TEST_PASSWORD);
    admin = await authHeader(t, 'vikram@example.com', TEST_PASSWORD);

    project = (
      await t
        .http()
        .post(`${API}/b2b/projects`)
        .set(owner)
        .send({
          name: 'Green Meadows',
          type: 'APARTMENT',
          address: '14 Lake View Road, Whitefield',
          pinCode: '560066',
          city: 'Bengaluru',
          state: 'Karnataka',
          towers: [{ name: 'Tower A', floors: 2, unitsPerFloor: 2 }],
          adminIds: [ids.admin],
          engineerIds: [ids.arjun, ids.kavya],
        })
        .expect(201)
    ).body as ProjectDetail;
    rows = (
      (await t.http().get(`${API}/inspections`).query({ projectId: project.id }).set(owner).expect(200))
        .body as Paginated<InspectionListItem>
    ).data;
  });

  it('assigns several units at once, with a date, and records who did it', async () => {
    const response = await assign(admin, {
      inspectionIds: [rows[0]!.id, rows[1]!.id, rows[2]!.id],
      engineerId: ids.arjun,
      date: '2099-05-10',
      time: '09:00',
    }).expect(200);
    const result = response.body as AssignResult;
    expect(result.assigned).toBe(3);
    expect(result.inspections.every((row) => row.status === 'ASSIGNED' && row.engineer?.name === 'Arjun Rao')).toBe(true);
    expect(result.inspections[0]!.scheduledAt).toBe('2099-05-10T03:30:00.000Z');

    const one = await detail(rows[0]!.id);
    expect(one.engineerContact).toEqual({ phone: '+919811111111', email: 'arjun@example.com' });
    expect(one.assignments).toHaveLength(1);
    expect(one.assignments[0]).toMatchObject({ engineerName: 'Arjun Rao', assignedByName: 'Vikram Shah', unassignedAt: null });
    expect(one.property).toMatchObject({ name: 'Green Meadows', unitNumber: '101', city: 'Bengaluru' });

    const engineer = await authHeader(t, 'arjun@example.com', TEST_PASSWORD);
    const inbox = (await t.http().get(`${API}/notifications`).query({ unread: 'true' }).set(engineer).expect(200)).body as NotificationList;
    expect(inbox.data.find((item) => item.type === 'INSPECTION_ASSIGNED')).toMatchObject({ title: '3 inspections assigned' });
  });

  it('reassigns, keeps the history and tells both engineers', async () => {
    await assign(owner, { inspectionIds: [rows[0]!.id], engineerId: ids.arjun }).expect(200);
    const second = (await assign(owner, { inspectionIds: [rows[0]!.id], engineerId: ids.kavya }).expect(200)).body as AssignResult;
    expect(second.assigned).toBe(1);

    const one = await detail(rows[0]!.id);
    expect(one.engineer?.name).toBe('Kavya Menon');
    expect(one.assignments.map((entry) => [entry.engineerName, entry.unassignedAt === null])).toEqual([
      ['Kavya Menon', true],
      ['Arjun Rao', false],
    ]);
    expect(await t.prisma.inspectionAssignment.count({ where: { inspectionId: rows[0]!.id, unassignedAt: null } })).toBe(1);
    expect(await t.prisma.notification.count({ where: { userId: ids.arjun, type: 'INSPECTION_UNASSIGNED' } })).toBe(1);

    // Assigning the same engineer again changes nothing and sends nothing.
    const again = (await assign(owner, { inspectionIds: [rows[0]!.id], engineerId: ids.kavya }).expect(200)).body as AssignResult;
    expect(again.assigned).toBe(0);
    expect(await t.prisma.notification.count({ where: { userId: ids.kavya, type: 'INSPECTION_ASSIGNED' } })).toBe(1);
  });

  it('leaves exactly one active engineer when two people assign at the same moment', async () => {
    const results = await Promise.all([
      assign(owner, { inspectionIds: [rows[0]!.id, rows[1]!.id], engineerId: ids.arjun }),
      assign(admin, { inspectionIds: [rows[1]!.id, rows[0]!.id], engineerId: ids.kavya }),
    ]);
    expect(results.map((response) => response.status)).toEqual([200, 200]);
    for (const row of [rows[0]!, rows[1]!]) {
      expect(await t.prisma.inspectionAssignment.count({ where: { inspectionId: row.id, unassignedAt: null } })).toBe(1);
    }
    const [a, b] = await Promise.all([detail(rows[0]!.id), detail(rows[1]!.id)]);
    expect(a.engineer?.id).toBe(b.engineer?.id);
  });

  it('refuses an engineer who is not on the project team, is deactivated, or is not an engineer', async () => {
    const offTeam = await assign(owner, { inspectionIds: [rows[0]!.id], engineerId: ids.rohan }).expect(422);
    expect((offTeam.body as ApiErrorBody).details![0]).toEqual({
      path: 'engineerId',
      message: 'Rohan Das is not on the team for Green Meadows. Add them to the project first.',
    });
    await assign(owner, { inspectionIds: [rows[0]!.id], engineerId: ids.admin }).expect(422);
    await t.prisma.user.update({ where: { id: ids.kavya }, data: { status: 'DEACTIVATED' } });
    await assign(owner, { inspectionIds: [rows[0]!.id], engineerId: ids.kavya }).expect(422);
    expect(await t.prisma.inspectionAssignment.count()).toBe(0);
  });

  it('assigns all or nothing', async () => {
    await t.prisma.inspection.update({ where: { id: rows[1]!.id }, data: { status: 'IN_PROGRESS' } });
    const started = await assign(owner, { inspectionIds: [rows[0]!.id, rows[1]!.id], engineerId: ids.arjun }).expect(409);
    expect((started.body as ApiErrorBody).message).toContain(rows[1]!.code);

    await assign(owner, { inspectionIds: [rows[0]!.id, '7b0f5d7e-2f0f-4c0a-9d5a-3f0e6f3d2a11'], engineerId: ids.arjun }).expect(404);
    expect((await detail(rows[0]!.id)).status).toBe('NOT_ASSIGNED');
  });

  it('validates the request', async () => {
    await assign(owner, { inspectionIds: [], engineerId: ids.arjun }).expect(422);
    await assign(owner, { inspectionIds: [rows[0]!.id], engineerId: 'nope' }).expect(422);
    await assign(owner, { inspectionIds: [rows[0]!.id], engineerId: ids.arjun, date: '2099-05-10' }).expect(422);
    await assign(owner, { inspectionIds: [rows[0]!.id], engineerId: ids.arjun, time: '09:00' }).expect(422);
    const past = await assign(owner, { inspectionIds: [rows[0]!.id], engineerId: ids.arjun, date: '2020-01-01', time: '09:00' }).expect(422);
    expect((past.body as ApiErrorBody).details![0]!.path).toBe('date');
  });

  it('offers the project team for a project and every active engineer otherwise', async () => {
    await assign(owner, { inspectionIds: [rows[0]!.id, rows[1]!.id], engineerId: ids.arjun }).expect(200);
    const team = (await t.http().get(`${API}/inspections/assignable-engineers`).query({ projectId: project.id }).set(admin).expect(200))
      .body as AssignableEngineer[];
    expect(team).toEqual([
      { id: ids.arjun, name: 'Arjun Rao', phone: '+919811111111', openInspections: 2 },
      { id: ids.kavya, name: 'Kavya Menon', phone: null, openInspections: 0 },
    ]);
    const everyone = (await t.http().get(`${API}/inspections/assignable-engineers`).set(admin).expect(200)).body as AssignableEngineer[];
    expect(everyone.map((engineer) => engineer.name)).toEqual(['Arjun Rao', 'Kavya Menon', 'Rohan Das']);

    const outsider = await createUser(t.prisma, roles.ADMIN, { name: 'Meera Iyer', email: 'meera@example.com' });
    expect(outsider.id).toBeTruthy();
    const other = await authHeader(t, 'meera@example.com', TEST_PASSWORD);
    await t.http().get(`${API}/inspections/assignable-engineers`).query({ projectId: project.id }).set(other).expect(404);
  });

  describe('what an Engineer can reach', () => {
    it('shows an Engineer only the inspections assigned to them right now', async () => {
      await assign(owner, { inspectionIds: [rows[0]!.id, rows[1]!.id], engineerId: ids.arjun }).expect(200);
      await assign(owner, { inspectionIds: [rows[2]!.id], engineerId: ids.kavya }).expect(200);
      const arjun = await authHeader(t, 'arjun@example.com', TEST_PASSWORD);

      const mine = (await t.http().get(`${API}/inspections`).set(arjun).expect(200)).body as Paginated<InspectionListItem>;
      expect(mine.data.map((row) => row.id).sort()).toEqual([rows[0]!.id, rows[1]!.id].sort());

      const own = await detail(rows[0]!.id, arjun);
      expect(own.permissions).toEqual({ assign: false, cancel: false, restore: false, edit: false, requestReinspection: false });
      expect(own.assignments).toEqual([]);

      // Another engineer's inspection, and an unassigned one, do not exist for this engineer.
      await t.http().get(`${API}/inspections/${rows[2]!.id}`).set(arjun).expect(404);
      await t.http().get(`${API}/inspections/${rows[3]!.id}`).set(arjun).expect(404);
      // Filters cannot widen the scope.
      const widened = (await t.http().get(`${API}/inspections`).query({ engineerId: ids.kavya }).set(arjun).expect(200))
        .body as Paginated<InspectionListItem>;
      expect(widened.meta.total).toBe(0);

      // Once reassigned, it is gone for the previous engineer.
      await assign(owner, { inspectionIds: [rows[0]!.id], engineerId: ids.kavya }).expect(200);
      await t.http().get(`${API}/inspections/${rows[0]!.id}`).set(arjun).expect(404);
    });

    it('does not let an Engineer assign, cancel or restore', async () => {
      await assign(owner, { inspectionIds: [rows[0]!.id], engineerId: ids.arjun }).expect(200);
      const arjun = await authHeader(t, 'arjun@example.com', TEST_PASSWORD);
      await assign(arjun, { inspectionIds: [rows[0]!.id], engineerId: ids.arjun }).expect(403);
      await t.http().post(`${API}/inspections/${rows[0]!.id}/cancel`).set(arjun).expect(403);
      await t.http().post(`${API}/inspections/${rows[0]!.id}/restore`).set(arjun).expect(403);
      await t.http().get(`${API}/inspections/assignable-engineers`).set(arjun).expect(403);
    });

    it('keeps notifications private to their owner', async () => {
      await assign(owner, { inspectionIds: [rows[0]!.id], engineerId: ids.arjun }).expect(200);
      const note = await t.prisma.notification.findFirstOrThrow({ where: { userId: ids.arjun, type: 'INSPECTION_ASSIGNED' } });
      const kavya = await authHeader(t, 'kavya@example.com', TEST_PASSWORD);
      await t.http().post(`${API}/notifications/${note.id}/read`).set(kavya).expect(404);
      await t.http().post(`${API}/notifications/read-all`).set(kavya).expect(204);
      expect((await t.prisma.notification.findUniqueOrThrow({ where: { id: note.id } })).readAt).toBeNull();
    });
  });

  it('cancels a unit inspection, frees the engineer, and will not cancel a completed one', async () => {
    await assign(owner, { inspectionIds: [rows[0]!.id], engineerId: ids.arjun }).expect(200);
    const cancelled = (await t.http().post(`${API}/inspections/${rows[0]!.id}/cancel`).set(admin).expect(200)).body as InspectionDetail;
    expect(cancelled).toMatchObject({ status: 'CANCELLED', engineer: null });
    // Cancelling twice is harmless.
    await t.http().post(`${API}/inspections/${rows[0]!.id}/cancel`).set(admin).expect(200);
    expect(await t.prisma.notification.count({ where: { userId: ids.arjun, type: 'INSPECTION_CANCELLED' } })).toBe(1);

    await t.prisma.inspection.update({ where: { id: rows[1]!.id }, data: { status: 'COMPLETED' } });
    await t.http().post(`${API}/inspections/${rows[1]!.id}/cancel`).set(admin).expect(409);
  });

  it('filters the project table by tower, floor, status and engineer, and pages it', async () => {
    await assign(owner, { inspectionIds: [rows[0]!.id], engineerId: ids.arjun }).expect(200);
    const list = async (query: Record<string, unknown>) =>
      ((await t.http().get(`${API}/inspections`).query({ projectId: project.id, ...query }).set(owner).expect(200)).body as Paginated<InspectionListItem>);

    expect((await list({ status: 'ASSIGNED' })).data.map((row) => row.b2b!.unitNumber)).toEqual(['101']);
    expect((await list({ status: 'NOT_ASSIGNED' })).meta.total).toBe(3);
    expect((await list({ engineerId: ids.arjun })).meta.total).toBe(1);
    expect((await list({ towerId: rows[0]!.b2b!.towerId })).meta.total).toBe(4);
    expect((await list({ q: '202' })).data.map((row) => row.b2b!.unitNumber)).toEqual(['202']);
    const page2 = await list({ limit: 3, page: 2 });
    expect(page2.meta).toEqual({ page: 2, limit: 3, total: 4, totalPages: 2 });
    expect(page2.data.map((row) => row.b2b!.unitNumber)).toEqual(['202']);
  });
});
