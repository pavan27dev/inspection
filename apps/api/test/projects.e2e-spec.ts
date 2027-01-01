import type {
  ApiErrorBody,
  InspectionListItem,
  NotificationList,
  Paginated,
  ProjectDetail,
  ProjectListItem,
  ProjectStructure,
  ProjectSummary,
  SuperAdminDashboard,
  UnitNode,
} from '@hi/contracts';
import { API, authHeader, createTestApp, resetDatabase, type TestApp } from './helpers/app.js';
import { createRoles, createUser, TEST_PASSWORD } from './helpers/fixtures.js';

describe('B2B projects', () => {
  let t: TestApp;
  let roles: Awaited<ReturnType<typeof createRoles>>;
  let owner: { Authorization: string };
  let ids: { adminA: string; adminB: string; engineer1: string; engineer2: string };

  const projectBody = (overrides: Record<string, unknown> = {}) => ({
    name: 'Green Meadows',
    type: 'APARTMENT',
    location: 'Whitefield',
    address: '14 Lake View Road, Whitefield',
    pinCode: '560066',
    city: 'Bengaluru',
    state: 'Karnataka',
    country: 'India',
    towers: [
      { name: 'Tower A', floors: 2, unitsPerFloor: 3 },
      { name: 'Tower B', floors: 1, unitsPerFloor: 2 },
    ],
    adminIds: [ids.adminA],
    engineerIds: [ids.engineer1],
    ...overrides,
  });

  async function createProject(overrides: Record<string, unknown> = {}): Promise<ProjectDetail> {
    const response = await t.http().post(`${API}/b2b/projects`).set(owner).send(projectBody(overrides)).expect(201);
    return response.body as ProjectDetail;
  }
  const structureOf = async (projectId: string, as = owner) =>
    (await t.http().get(`${API}/b2b/projects/${projectId}/structure`).set(as).expect(200)).body as ProjectStructure;
  const inspectionsOf = async (projectId: string, as = owner) =>
    (await t.http().get(`${API}/inspections`).query({ projectId, limit: 100 }).set(as).expect(200))
      .body as Paginated<InspectionListItem>;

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
    const [adminA, adminB, engineer1, engineer2] = await Promise.all([
      createUser(t.prisma, roles.ADMIN, { name: 'Vikram Shah', email: 'vikram@example.com' }),
      createUser(t.prisma, roles.ADMIN, { name: 'Meera Iyer', email: 'meera@example.com' }),
      createUser(t.prisma, roles.ENGINEER, { name: 'Arjun Rao', email: 'arjun@example.com' }),
      createUser(t.prisma, roles.ENGINEER, { name: 'Kavya Menon', email: 'kavya@example.com' }),
    ]);
    ids = { adminA: adminA.id, adminB: adminB.id, engineer1: engineer1.id, engineer2: engineer2.id };
    owner = await authHeader(t, 'anita@example.com', TEST_PASSWORD);
  });

  describe('onboarding', () => {
    it('creates the project, its team, every unit and one unassigned inspection per unit', async () => {
      const project = await createProject();

      expect(project).toMatchObject({
        code: 'PRJ-0001',
        name: 'Green Meadows',
        status: 'ACTIVE',
        towers: 2,
        units: 8,
        permissions: { manageProject: true, manageEngineers: true, assignInspections: true },
      });
      expect(project.admins.map((admin) => admin.name)).toEqual(['Vikram Shah']);
      expect(project.engineers.map((engineer) => engineer.name)).toEqual(['Arjun Rao']);

      const structure = await structureOf(project.id);
      expect(structure.towers.map((tower) => tower.name)).toEqual(['Tower A', 'Tower B']);
      const towerA = structure.towers[0]!;
      expect(towerA.floors.map((floor) => floor.units.map((unit) => unit.unitNumber))).toEqual([
        ['101', '102', '103'],
        ['201', '202', '203'],
      ]);
      expect(towerA.floors[0]!.units.every((unit) => unit.inspectionStatus === 'NOT_ASSIGNED')).toBe(true);

      const inspections = await inspectionsOf(project.id);
      expect(inspections.meta.total).toBe(8);
      expect(new Set(inspections.data.map((row) => row.code)).size).toBe(8);
      expect(inspections.data.every((row) => /^B2B-\d{6}$/.test(row.code) && row.status === 'NOT_ASSIGNED')).toBe(true);
      // Building order: tower, floor, unit.
      expect(inspections.data.slice(0, 4).map((row) => `${row.b2b!.towerName} ${row.b2b!.unitNumber}`)).toEqual([
        'Tower A 101',
        'Tower A 102',
        'Tower A 103',
        'Tower A 201',
      ]);
    });

    it('numbers projects in order and shows them on the Super Admin dashboard', async () => {
      await createProject();
      const second = await createProject({ name: 'Palm Grove', towers: [], adminIds: [], engineerIds: [] });
      expect(second.code).toBe('PRJ-0002');

      const dashboard = (await t.http().get(`${API}/super-admin/dashboard`).set(owner).expect(200))
        .body as SuperAdminDashboard;
      expect(dashboard.totals.b2bProjects).toBe(2);
      expect(dashboard.bySource.B2B).toMatchObject({ total: 8, pending: 8 });
    });

    it('tells the people who were added', async () => {
      await createProject();
      const engineer = await authHeader(t, 'arjun@example.com', TEST_PASSWORD);
      const list = (await t.http().get(`${API}/notifications`).set(engineer).expect(200)).body as NotificationList;
      expect(list.unreadCount).toBe(1);
      expect(list.data[0]).toMatchObject({ type: 'PROJECT_ASSIGNED', body: 'You have been added to Green Meadows.' });

      await t.http().post(`${API}/notifications/${list.data[0]!.id}/read`).set(engineer).expect(204);
      const after = (await t.http().get(`${API}/notifications`).set(engineer).expect(200)).body as NotificationList;
      expect(after.unreadCount).toBe(0);
    });

    it('rejects bad input field by field and creates nothing', async () => {
      const response = await t
        .http()
        .post(`${API}/b2b/projects`)
        .set(owner)
        .send(
          projectBody({
            name: ' ',
            pinCode: '5600',
            towers: [
              { name: 'Tower A', floors: 0, unitsPerFloor: 3 },
              { name: 'tower a', floors: 1, unitsPerFloor: 1 },
            ],
          }),
        )
        .expect(422);
      const paths = (response.body as ApiErrorBody).details!.map((detail) => detail.path);
      expect(paths).toEqual(expect.arrayContaining(['name', 'pinCode', 'towers.0.floors', 'towers.1.name']));
      expect(await t.prisma.project.count()).toBe(0);
    });

    it('refuses a team member of the wrong role or a deactivated one, and rolls everything back', async () => {
      await t.http().post(`${API}/b2b/projects`).set(owner).send(projectBody({ adminIds: [ids.engineer1] })).expect(422);

      await t.prisma.user.update({ where: { id: ids.engineer1 }, data: { status: 'DEACTIVATED' } });
      const response = await t.http().post(`${API}/b2b/projects`).set(owner).send(projectBody()).expect(422);
      expect((response.body as ApiErrorBody).details![0]!.path).toBe('engineerIds');
      expect(await t.prisma.project.count()).toBe(0);
      expect(await t.prisma.unit.count()).toBe(0);
    });

    it('refuses more units than the limit in one request', async () => {
      const response = await t
        .http()
        .post(`${API}/b2b/projects`)
        .set(owner)
        .send(projectBody({ towers: [{ name: 'Tower A', floors: 100, unitsPerFloor: 50 }, { name: 'Tower B', floors: 1, unitsPerFloor: 1 }] }))
        .expect(422);
      expect((response.body as ApiErrorBody).details![0]!.message).toMatch(/5000 units/);
    });
  });

  describe('who can see and change a project', () => {
    it('lets an assigned Admin read the project and nobody else’s', async () => {
      const mine = await createProject();
      const other = await createProject({ name: 'Palm Grove', adminIds: [ids.adminB], engineerIds: [] });
      const admin = await authHeader(t, 'vikram@example.com', TEST_PASSWORD);

      const list = (await t.http().get(`${API}/b2b/projects`).set(admin).expect(200)).body as Paginated<ProjectListItem>;
      expect(list.data.map((project) => project.name)).toEqual(['Green Meadows']);
      expect(list.data[0]).toMatchObject({ towers: 2, units: 8, inspections: 8, pendingInspections: 8 });

      const detail = (await t.http().get(`${API}/b2b/projects/${mine.id}`).set(admin).expect(200)).body as ProjectDetail;
      expect(detail.permissions).toEqual({ manageProject: false, manageEngineers: false, assignInspections: true });

      for (const path of ['', '/summary', '/structure']) {
        await t.http().get(`${API}/b2b/projects/${other.id}${path}`).set(admin).expect(404);
      }
      const inspections = await inspectionsOf(other.id, admin);
      expect(inspections.meta.total).toBe(0);
    });

    it('keeps project changes for Super Admins', async () => {
      const project = await createProject();
      const structure = await structureOf(project.id);
      const admin = await authHeader(t, 'vikram@example.com', TEST_PASSWORD);

      await t.http().post(`${API}/b2b/projects`).set(admin).send(projectBody({ name: 'Mine' })).expect(403);
      await t.http().put(`${API}/b2b/projects/${project.id}`).set(admin).send({ name: 'Renamed' }).expect(403);
      await t.http().delete(`${API}/b2b/projects/${project.id}`).set(admin).expect(403);
      await t.http().put(`${API}/b2b/projects/${project.id}/admins`).set(admin).send({ admins: [] }).expect(403);
      await t.http().post(`${API}/b2b/projects/${project.id}/towers`).set(admin).send({ name: 'C', floors: 1, unitsPerFloor: 1 }).expect(403);
      await t.http().delete(`${API}/b2b/towers/${structure.towers[0]!.id}`).set(admin).expect(403);
      await t.http().get(`${API}/lookups/admins`).set(admin).expect(403);
    });

    it('keeps projects away from Engineers', async () => {
      const project = await createProject();
      const engineer = await authHeader(t, 'arjun@example.com', TEST_PASSWORD);
      await t.http().get(`${API}/b2b/projects`).set(engineer).expect(403);
      await t.http().get(`${API}/b2b/projects/${project.id}`).set(engineer).expect(403);
      await t.http().get(`${API}/lookups/engineers`).set(engineer).expect(403);
      // Nothing is assigned to this engineer yet, so their inspection list is empty.
      expect((await inspectionsOf(project.id, engineer)).meta.total).toBe(0);
    });

    it('lets an Admin edit the engineer team only when the Super Admin allows it', async () => {
      const project = await createProject();
      const admin = await authHeader(t, 'vikram@example.com', TEST_PASSWORD);
      const body = { engineerIds: [ids.engineer1, ids.engineer2] };

      await t.http().put(`${API}/b2b/projects/${project.id}/engineers`).set(admin).send(body).expect(403);

      await t
        .http()
        .put(`${API}/b2b/projects/${project.id}/admins`)
        .set(owner)
        .send({ admins: [{ userId: ids.adminA, canManageEngineers: true }] })
        .expect(200);
      const updated = (await t.http().put(`${API}/b2b/projects/${project.id}/engineers`).set(admin).send(body).expect(200))
        .body as ProjectDetail;
      expect(updated.engineers.map((engineer) => engineer.name)).toEqual(['Arjun Rao', 'Kavya Menon']);
      expect(updated.permissions.manageEngineers).toBe(true);

      // Another Admin, not on this project, cannot even see it.
      const outsider = await authHeader(t, 'meera@example.com', TEST_PASSWORD);
      await t.http().put(`${API}/b2b/projects/${project.id}/engineers`).set(outsider).send(body).expect(404);
    });
  });

  describe('editing', () => {
    it('updates details, clears an optional field and archives', async () => {
      const project = await createProject();
      const updated = (
        await t
          .http()
          .put(`${API}/b2b/projects/${project.id}`)
          .set(owner)
          .send({ name: 'Green Meadows Phase 2', location: '', status: 'ARCHIVED' })
          .expect(200)
      ).body as ProjectDetail;
      expect(updated).toMatchObject({ name: 'Green Meadows Phase 2', status: 'ARCHIVED', city: 'Bengaluru' });
      expect(updated.location).toBeUndefined();

      await t.http().put(`${API}/b2b/projects/${project.id}`).set(owner).send({}).expect(422);
      await t.http().put(`${API}/b2b/projects/${project.id}`).set(owner).send({ pinCode: 'abc' }).expect(422);
    });

    it('replaces Admins and notifies only the new ones', async () => {
      const project = await createProject();
      const updated = (
        await t
          .http()
          .put(`${API}/b2b/projects/${project.id}/admins`)
          .set(owner)
          .send({ admins: [{ userId: ids.adminB, canManageEngineers: true }] })
          .expect(200)
      ).body as ProjectDetail;
      expect(updated.admins).toHaveLength(1);
      expect(updated.admins[0]).toMatchObject({ name: 'Meera Iyer', canManageEngineers: true });

      // The removed Admin loses access at once.
      const removed = await authHeader(t, 'vikram@example.com', TEST_PASSWORD);
      await t.http().get(`${API}/b2b/projects/${project.id}`).set(removed).expect(404);
      expect(await t.prisma.notification.count({ where: { userId: ids.adminB, type: 'PROJECT_ASSIGNED' } })).toBe(1);
    });

    it('will not remove an engineer who still has open inspections on the project', async () => {
      const project = await createProject();
      const [first] = (await inspectionsOf(project.id)).data;
      await t
        .http()
        .post(`${API}/inspections/assign`)
        .set(owner)
        .send({ inspectionIds: [first!.id], engineerId: ids.engineer1 })
        .expect(200);

      const response = await t
        .http()
        .put(`${API}/b2b/projects/${project.id}/engineers`)
        .set(owner)
        .send({ engineerIds: [ids.engineer2] })
        .expect(409);
      expect((response.body as ApiErrorBody).message).toMatch(/Arjun Rao \(1\)/);

      // After the work moves to someone else, the removal goes through.
      await t.http().put(`${API}/b2b/projects/${project.id}/engineers`).set(owner).send({ engineerIds: [ids.engineer1, ids.engineer2] }).expect(200);
      await t.http().post(`${API}/inspections/assign`).set(owner).send({ inspectionIds: [first!.id], engineerId: ids.engineer2 }).expect(200);
      await t.http().put(`${API}/b2b/projects/${project.id}/engineers`).set(owner).send({ engineerIds: [ids.engineer2] }).expect(200);
    });
  });

  describe('towers, floors and units', () => {
    it('adds a tower, a floor and a unit, each with its inspections', async () => {
      const project = await createProject();

      let structure = (
        await t.http().post(`${API}/b2b/projects/${project.id}/towers`).set(owner).send({ name: 'Tower C', floors: 1, unitsPerFloor: 2 }).expect(201)
      ).body as ProjectStructure;
      expect(structure.towers.map((tower) => tower.name)).toEqual(['Tower A', 'Tower B', 'Tower C']);

      const towerC = structure.towers[2]!;
      structure = (await t.http().post(`${API}/b2b/towers/${towerC.id}/floors`).set(owner).send({ units: 2 }).expect(201))
        .body as ProjectStructure;
      expect(structure.towers[2]!.floors.map((floor) => floor.floorNumber)).toEqual([1, 2]);

      const floor2 = structure.towers[2]!.floors[1]!;
      structure = (await t.http().post(`${API}/b2b/floors/${floor2.id}/units`).set(owner).send({}).expect(201)).body as ProjectStructure;
      expect(structure.towers[2]!.floors[1]!.units.map((unit) => unit.unitNumber)).toEqual(['201', '202', '203']);

      await t.http().post(`${API}/b2b/floors/${floor2.id}/units`).set(owner).send({ unitNumber: 'PH-1' }).expect(201);
      await t.http().post(`${API}/b2b/floors/${floor2.id}/units`).set(owner).send({ unitNumber: 'ph-1' }).expect(409);

      // 8 original units + 2 + 2 + 1 + 1, each with exactly one inspection.
      expect(await t.prisma.unit.count()).toBe(14);
      expect((await inspectionsOf(project.id)).meta.total).toBe(14);
      await t.http().post(`${API}/b2b/projects/${project.id}/towers`).set(owner).send({ name: 'tower c', floors: 1, unitsPerFloor: 1 }).expect(409);
    });

    it('edits a unit and refuses a number already used on the floor', async () => {
      const project = await createProject();
      const [first, second] = (await structureOf(project.id)).towers[0]!.floors[0]!.units;

      const updated = (
        await t
          .http()
          .put(`${API}/b2b/units/${first!.id}`)
          .set(owner)
          .send({ unitNumber: 'A-101', unitType: '3 BHK', bedrooms: 3, bathrooms: 2, sizeSqft: 1450 })
          .expect(200)
      ).body as UnitNode;
      expect(updated).toMatchObject({ unitNumber: 'A-101', unitType: '3 BHK', bedrooms: 3, bathrooms: 2, sizeSqft: 1450 });

      await t.http().put(`${API}/b2b/units/${second!.id}`).set(owner).send({ unitNumber: 'a-101' }).expect(409);
      await t.http().put(`${API}/b2b/units/${second!.id}`).set(owner).send({ sizeSqft: 10 }).expect(422);
      const tower = (await t.http().put(`${API}/b2b/towers/${(await structureOf(project.id)).towers[1]!.id}`).set(owner).send({ name: 'Tower A' }).expect(409)).body as ApiErrorBody;
      expect(tower.details![0]!.path).toBe('name');
    });

    it('deletes structure only while its inspections are untouched', async () => {
      const project = await createProject();
      const structure = await structureOf(project.id);
      const towerA = structure.towers[0]!;
      const unit101 = towerA.floors[0]!.units[0]!;
      const inspection = (await inspectionsOf(project.id)).data.find((row) => row.b2b!.unitId === unit101.id)!;
      await t.http().post(`${API}/inspections/assign`).set(owner).send({ inspectionIds: [inspection.id], engineerId: ids.engineer1 }).expect(200);

      await t.http().delete(`${API}/b2b/units/${unit101.id}`).set(owner).expect(409);
      await t.http().delete(`${API}/b2b/floors/${towerA.floors[0]!.id}`).set(owner).expect(409);
      await t.http().delete(`${API}/b2b/towers/${towerA.id}`).set(owner).expect(409);
      const blocked = await t.http().delete(`${API}/b2b/projects/${project.id}`).set(owner).expect(409);
      expect((blocked.body as ApiErrorBody).message).toMatch(/Archive it instead/);

      // Untouched parts go, together with their inspections.
      await t.http().delete(`${API}/b2b/units/${towerA.floors[1]!.units[0]!.id}`).set(owner).expect(200);
      await t.http().delete(`${API}/b2b/floors/${towerA.floors[1]!.id}`).set(owner).expect(200);
      const after = (await t.http().delete(`${API}/b2b/towers/${structure.towers[1]!.id}`).set(owner).expect(200)).body as ProjectStructure;
      expect(after.towers.map((tower) => tower.name)).toEqual(['Tower A']);
      expect(await t.prisma.unit.count()).toBe(3);
      expect(await t.prisma.inspection.count()).toBe(3);
    });

    it('deletes a project with no history and leaves nothing behind', async () => {
      const project = await createProject();
      await t.http().delete(`${API}/b2b/projects/${project.id}`).set(owner).expect(204);
      await t.http().get(`${API}/b2b/projects/${project.id}`).set(owner).expect(404);
      expect(await t.prisma.inspection.count()).toBe(0);
      expect(await t.prisma.unit.count()).toBe(0);
      expect(await t.prisma.projectAdmin.count()).toBe(0);
    });
  });

  it('summarises a project from its inspections', async () => {
    const project = await createProject();
    const rows = (await inspectionsOf(project.id)).data;
    await t.http().post(`${API}/inspections/assign`).set(owner).send({ inspectionIds: rows.slice(0, 3).map((row) => row.id), engineerId: ids.engineer1 }).expect(200);
    await t.prisma.inspection.update({ where: { id: rows[0]!.id }, data: { status: 'COMPLETED', overallRating: 4.2, completedAt: new Date() } });
    await t.prisma.inspection.update({ where: { id: rows[1]!.id }, data: { status: 'IN_PROGRESS' } });
    await t.http().post(`${API}/inspections/${rows[7]!.id}/cancel`).set(owner).expect(200);

    const summary = (await t.http().get(`${API}/b2b/projects/${project.id}/summary`).set(owner).expect(200)).body as ProjectSummary;
    expect(summary).toMatchObject({
      towers: 2,
      units: 8,
      inspections: { total: 8, pending: 5, inProgress: 1, completed: 1, reinspection: 0, cancelled: 1 },
      reinspections: 0,
      reportsGenerated: 0,
      reportsPending: 0,
      averageRating: 4.2,
    });
    expect(summary.engineerPerformance).toEqual([
      { engineerId: ids.engineer1, name: 'Arjun Rao', assigned: 3, inProgress: 1, completed: 1, averageRating: 4.2 },
    ]);
  });

  it('answers unknown and malformed ids with 404', async () => {
    await t.http().get(`${API}/b2b/projects/not-a-uuid`).set(owner).expect(404);
    await t.http().get(`${API}/b2b/projects/7b0f5d7e-2f0f-4c0a-9d5a-3f0e6f3d2a11`).set(owner).expect(404);
    await t.http().delete(`${API}/b2b/units/7b0f5d7e-2f0f-4c0a-9d5a-3f0e6f3d2a11`).set(owner).expect(404);
    await t.http().get(`${API}/b2b/projects`).expect(401);
  });
});
