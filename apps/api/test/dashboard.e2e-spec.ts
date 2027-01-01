import type { ApiErrorBody, SuperAdminDashboard } from '@hi/contracts';
import { DashboardService } from '../src/modules/dashboard/dashboard.service.js';
import { API, createTestApp, login, resetDatabase, type TestApp } from './helpers/app.js';
import {
  createBooking,
  createInspection,
  createProject,
  createRoles,
  createUser,
  TEST_PASSWORD,
} from './helpers/fixtures.js';

/**
 * The clock used for every range assertion: Wednesday 16 December 2026, 12:00 in India.
 *   today      = 16 Dec           (15 Dec 18:30 UTC to 16 Dec 18:30 UTC)
 *   this week  = Mon 14 to Sun 20 (13 Dec 18:30 UTC to 20 Dec 18:30 UTC)
 *   this month = December         (30 Nov 18:30 UTC to 31 Dec 18:30 UTC)
 */
const NOW = new Date('2026-12-16T06:30:00.000Z');
const utc = (value: string) => new Date(`${value}Z`);

describe('Super Admin dashboard', () => {
  let t: TestApp;
  let service: DashboardService;
  let superAdminToken: string;

  beforeAll(async () => {
    t = await createTestApp();
    service = t.app.get(DashboardService);
    await resetDatabase(t.prisma);

    const roles = await createRoles(t.prisma);
    await createUser(t.prisma, roles.SUPER_ADMIN, { name: 'Anita Desai', email: 'anita@example.com' });
    await createUser(t.prisma, roles.ADMIN, { name: 'Vikram Shah', email: 'vikram@example.com' });
    await createUser(t.prisma, roles.ADMIN, { name: 'Invited Admin', email: 'invited@example.com', status: 'INVITED' });
    await createUser(t.prisma, roles.ADMIN, { name: 'Old Admin', email: 'old@example.com', status: 'DEACTIVATED' });
    const ravi = await createUser(t.prisma, roles.ENGINEER, { name: 'Ravi Kumar', email: 'ravi@example.com' });
    const meera = await createUser(t.prisma, roles.ENGINEER, { name: 'Meera Nair', email: 'meera@example.com' });
    await createUser(t.prisma, roles.ENGINEER, { name: 'Kiran Rao', email: 'kiran@example.com', status: 'DEACTIVATED' });

    const lakeview = await createProject(t.prisma, {
      code: 'LAKEVIEW',
      name: 'Lakeview Towers',
      city: 'Bengaluru',
      type: 'APARTMENT',
      createdAt: utc('2026-12-10T05:00:00'),
      towers: { 'Tower A': [2, 2], 'Tower B': [2] }, // 6 units
    });
    const palm = await createProject(t.prisma, {
      code: 'PALM',
      name: 'Palm Villas',
      city: 'Hyderabad',
      type: 'VILLA',
      createdAt: utc('2026-09-01T05:00:00'),
      towers: { Villas: [2] }, // 2 units
    });
    const unit = (key: string) => {
      const id = lakeview.units.get(key) ?? palm.units.get(key);
      if (!id) throw new Error(`No unit ${key}`);
      return id;
    };

    // --- B2B ---------------------------------------------------------------
    const completedToday = await createInspection(t.prisma, {
      code: 'LV-A-101',
      status: 'COMPLETED',
      unitId: unit('Tower A/101'),
      scheduledAt: utc('2026-12-16T04:30:00'), // today, 10:00 IST
      completedAt: utc('2026-12-16T06:00:00'),
      overallRating: 4.2,
      engineerId: ravi.id,
    });
    await createInspection(t.prisma, {
      code: 'LV-A-102',
      status: 'IN_PROGRESS',
      unitId: unit('Tower A/102'),
      scheduledAt: utc('2026-12-15T05:00:00'), // Tuesday, this week
      engineerId: ravi.id,
    });
    const reassigned = await createInspection(t.prisma, {
      code: 'LV-A-201',
      status: 'ASSIGNED',
      unitId: unit('Tower A/201'),
      scheduledAt: utc('2026-12-18T05:00:00'), // Friday, this week
      engineerId: meera.id,
    });
    // It was Ravi's before it was Meera's. The ended assignment must not count for Ravi.
    await t.prisma.inspectionAssignment.create({
      data: {
        inspectionId: reassigned.id,
        engineerId: ravi.id,
        assignedAt: utc('2026-12-11T05:00:00'),
        unassignedAt: utc('2026-12-12T05:00:00'),
      },
    });
    await createInspection(t.prisma, {
      code: 'LV-B-101',
      status: 'NOT_ASSIGNED',
      unitId: unit('Tower B/101'),
      scheduledAt: null, // not scheduled: placed by its creation date
      createdAt: utc('2026-12-02T05:00:00'),
    });
    const completedLastMonth = await createInspection(t.prisma, {
      code: 'PV-101',
      status: 'COMPLETED',
      unitId: unit('Villas/101'),
      scheduledAt: utc('2026-11-20T05:00:00'),
      completedAt: utc('2026-11-20T09:00:00'),
      overallRating: 3.5,
      engineerId: meera.id,
    });
    await createInspection(t.prisma, {
      code: 'PV-102',
      status: 'CANCELLED',
      unitId: unit('Villas/102'),
      scheduledAt: utc('2026-12-01T10:00:00'),
    });

    // --- B2C ---------------------------------------------------------------
    const booking = async (code: string, customerName: string, date: string) =>
      (
        await createBooking(t.prisma, {
          code,
          customerName,
          phone: `+9190000000${code.slice(-2)}`,
          city: 'Bengaluru',
          locality: 'Indiranagar',
          inspectionDate: new Date(date),
        })
      ).id;

    await createInspection(t.prisma, {
      code: 'B2C01',
      status: 'SUBMITTED',
      bookingId: await booking('B2C01', 'Sunita Rao', '2026-12-16'),
      scheduledAt: utc('2026-12-16T09:00:00'), // today
      engineerId: meera.id,
    });
    await createInspection(t.prisma, {
      code: 'B2C02',
      status: 'COMPLETED',
      bookingId: await booking('B2C02', 'Arjun Mehta', '2026-12-07'),
      scheduledAt: utc('2026-12-07T05:00:00'), // last week, this month
      completedAt: utc('2026-12-07T08:00:00'),
      overallRating: 4.8,
      engineerId: ravi.id,
    });
    await createInspection(t.prisma, {
      code: 'B2C03',
      status: 'REINSPECTION_REQUIRED',
      bookingId: await booking('B2C03', 'Fatima Khan', '2026-10-10'),
      scheduledAt: utc('2026-10-10T05:00:00'),
    });
    await createInspection(t.prisma, {
      code: 'B2C04',
      status: 'UNDER_REVIEW',
      bookingId: await booking('B2C04', 'Joseph Thomas', '2026-12-13'),
      scheduledAt: utc('2026-12-13T18:29:59'), // Sunday 23:59:59 IST: the last second of LAST week
      engineerId: ravi.id,
    });
    await createInspection(t.prisma, {
      code: 'B2C05',
      status: 'ASSIGNED',
      bookingId: await booking('B2C05', 'Priya Iyer', '2026-12-14'),
      scheduledAt: utc('2026-12-13T18:30:00'), // Monday 00:00:00 IST: the first instant of THIS week
      engineerId: meera.id,
    });

    // --- Reports -----------------------------------------------------------
    await t.prisma.inspectionReport.create({
      data: {
        inspectionId: completedToday.id,
        versionNo: 1,
        status: 'READY',
        generatedAt: utc('2026-12-16T06:15:00'),
        createdAt: utc('2026-12-16T06:10:00'),
      },
    });
    await t.prisma.inspectionReport.create({
      data: {
        inspectionId: completedLastMonth.id,
        versionNo: 1,
        status: 'READY',
        generatedAt: utc('2026-11-21T05:00:00'),
        createdAt: utc('2026-11-21T04:55:00'),
      },
    });

    superAdminToken = (await login(t, 'anita@example.com', TEST_PASSWORD)).body.accessToken;
  });

  afterAll(async () => {
    await t.close();
  });

  describe('all time', () => {
    let dashboard: SuperAdminDashboard;
    beforeAll(async () => {
      dashboard = await service.getSuperAdminDashboard({ range: 'all' }, NOW);
    });

    it('counts projects and active people', () => {
      expect(dashboard.totals.b2bProjects).toBe(2);
      expect(dashboard.totals.adminUsers).toBe(2); // active + invited, not deactivated
      expect(dashboard.totals.engineers).toBe(2);
    });

    it('counts inspections by bucket, and the buckets add up to the total', () => {
      expect(dashboard.totals).toMatchObject({
        inspections: 11,
        b2cInspections: 5,
        completedInspections: 3,
        pendingInspections: 3,
        inProgressInspections: 3,
      });
      expect(dashboard.bySource.B2B).toEqual({
        total: 6,
        pending: 2,
        inProgress: 1,
        completed: 2,
        reinspection: 0,
        cancelled: 1,
      });
      expect(dashboard.bySource.B2C).toEqual({
        total: 5,
        pending: 1,
        inProgress: 2,
        completed: 1,
        reinspection: 1,
        cancelled: 0,
      });
      for (const counts of Object.values(dashboard.bySource)) {
        const { total, ...buckets } = counts;
        expect(Object.values(buckets).reduce((sum, value) => sum + value, 0)).toBe(total);
      }
    });

    it('lists every status, including those with no inspections', () => {
      expect(Object.fromEntries(dashboard.statusSummary.map((row) => [row.status, row.count]))).toEqual({
        NOT_ASSIGNED: 1,
        ASSIGNED: 2,
        IN_PROGRESS: 1,
        SUBMITTED: 1,
        UNDER_REVIEW: 1,
        COMPLETED: 3,
        REINSPECTION_REQUIRED: 1,
        CANCELLED: 1,
      });
    });

    it('measures engineers on their current assignments only', () => {
      expect(dashboard.engineerPerformance).toEqual([
        { engineerId: expect.any(String), name: 'Ravi Kumar', assigned: 4, inProgress: 2, completed: 2, averageRating: 4.5 },
        { engineerId: expect.any(String), name: 'Meera Nair', assigned: 4, inProgress: 1, completed: 1, averageRating: 3.5 },
      ]);
    });

    it('measures projects, leaving cancelled inspections out of the workload', () => {
      expect(dashboard.projectPerformance).toEqual([
        {
          projectId: expect.any(String),
          name: 'Lakeview Towers',
          city: 'Bengaluru',
          totalUnits: 6,
          inspections: 4,
          completed: 1,
          completionPercent: 25,
          averageRating: 4.2,
        },
        {
          projectId: expect.any(String),
          name: 'Palm Villas',
          city: 'Hyderabad',
          totalUnits: 2,
          inspections: 1,
          completed: 1,
          completionPercent: 100,
          averageRating: 3.5,
        },
      ]);
    });

    it('returns twelve months of trend ending with the current month', () => {
      expect(dashboard.monthlyTrend).toHaveLength(12);
      expect(dashboard.monthlyTrend[0]?.month).toBe('2026-01');
      expect(dashboard.monthlyTrend.slice(-3)).toEqual([
        { month: '2026-10', b2b: 0, b2c: 1, completed: 0 },
        { month: '2026-11', b2b: 1, b2c: 0, completed: 1 },
        { month: '2026-12', b2b: 5, b2c: 4, completed: 2 },
      ]);
      expect(dashboard.monthlyTrend.slice(0, 9).every((point) => point.b2b + point.b2c === 0)).toBe(true);
    });

    it('orders the pending list soonest first with unscheduled inspections last', () => {
      expect(dashboard.pendingInspections.map((row) => row.code)).toEqual(['B2C05', 'LV-A-201', 'LV-B-101']);
    });

    it('orders the completed list newest first and describes each row', () => {
      expect(dashboard.completedInspections.map((row) => row.code)).toEqual(['LV-A-101', 'B2C02', 'PV-101']);
      expect(dashboard.completedInspections[0]).toMatchObject({
        source: 'B2B',
        title: 'Lakeview Towers',
        subtitle: 'Tower A, unit 101',
        engineerName: 'Ravi Kumar',
        status: 'COMPLETED',
        overallRating: 4.2,
        scheduledAt: '2026-12-16T04:30:00.000Z',
      });
      expect(dashboard.completedInspections[1]).toMatchObject({
        source: 'B2C',
        title: 'Arjun Mehta',
        subtitle: 'Indiranagar, Bengaluru',
        engineerName: 'Ravi Kumar',
      });
    });

    it('shows the current engineer after a reassignment and none when unassigned', () => {
      const byCode = Object.fromEntries(dashboard.pendingInspections.map((row) => [row.code, row.engineerName]));
      expect(byCode['LV-A-201']).toBe('Meera Nair');
      expect(byCode['LV-B-101']).toBeNull();
    });

    it('lists reports newest first', () => {
      expect(dashboard.recentReports.map((report) => [report.inspectionCode, report.status, report.title])).toEqual([
        ['LV-A-101', 'READY', 'Lakeview Towers'],
        ['PV-101', 'READY', 'Palm Villas'],
      ]);
    });

    it('falls back to the last 30 days for new projects', () => {
      expect(dashboard.newProjectsPeriod).toBe('last30Days');
      expect(dashboard.newProjectsCount).toBe(1);
      expect(dashboard.newProjects).toEqual([
        expect.objectContaining({ name: 'Lakeview Towers', city: 'Bengaluru', type: 'APARTMENT', towers: 2, units: 6 }),
      ]);
    });
  });

  describe('date filters', () => {
    it('today: only inspections dated today in the business timezone', async () => {
      const dashboard = await service.getSuperAdminDashboard({ range: 'today' }, NOW);
      expect(dashboard.range).toEqual({
        key: 'today',
        from: '2026-12-15T18:30:00.000Z',
        to: '2026-12-16T18:30:00.000Z',
        timezone: 'Asia/Kolkata',
      });
      expect(dashboard.totals).toMatchObject({
        inspections: 2,
        b2cInspections: 1,
        completedInspections: 1,
        inProgressInspections: 1,
        pendingInspections: 0,
      });
      expect(dashboard.recentReports.map((report) => report.inspectionCode)).toEqual(['LV-A-101']);
      // Totals of long-lived things do not shrink with the filter.
      expect(dashboard.totals.b2bProjects).toBe(2);
      expect(dashboard.totals.engineers).toBe(2);
    });

    it('this week: Monday 00:00 is in, Sunday 23:59:59 is out', async () => {
      const dashboard = await service.getSuperAdminDashboard({ range: 'week' }, NOW);
      expect(dashboard.totals).toMatchObject({
        inspections: 5,
        b2cInspections: 2,
        completedInspections: 1,
        inProgressInspections: 2,
        pendingInspections: 2,
      });
      const codes = dashboard.recentInspections.map((row) => row.code);
      expect(codes).toContain('B2C05');
      expect(codes).not.toContain('B2C04');
    });

    it('this month: unscheduled inspections are placed by creation date', async () => {
      const dashboard = await service.getSuperAdminDashboard({ range: 'month' }, NOW);
      expect(dashboard.totals).toMatchObject({
        inspections: 9,
        b2cInspections: 4,
        completedInspections: 2,
        inProgressInspections: 3,
        pendingInspections: 3,
      });
      expect(dashboard.bySource.B2B.cancelled).toBe(1);
      expect(dashboard.pendingInspections.map((row) => row.code)).toContain('LV-B-101');
      expect(dashboard.newProjectsPeriod).toBe('range');
      expect(dashboard.newProjectsCount).toBe(1);
    });

    it('custom range: both ends inclusive, performance limited to the range', async () => {
      const dashboard = await service.getSuperAdminDashboard(
        { range: 'custom', from: '2026-11-01', to: '2026-11-30' },
        NOW,
      );
      expect(dashboard.totals.inspections).toBe(1);
      expect(dashboard.completedInspections.map((row) => row.code)).toEqual(['PV-101']);
      expect(dashboard.newProjectsCount).toBe(0);
      expect(dashboard.recentReports.map((report) => report.inspectionCode)).toEqual(['PV-101']);

      const meera = dashboard.engineerPerformance.find((row) => row.name === 'Meera Nair');
      const ravi = dashboard.engineerPerformance.find((row) => row.name === 'Ravi Kumar');
      expect(meera).toMatchObject({ assigned: 1, completed: 1, averageRating: 3.5 });
      // Engineers with nothing in the range are still listed, with zeros.
      expect(ravi).toMatchObject({ assigned: 0, completed: 0, averageRating: null });

      const lakeview = dashboard.projectPerformance.find((row) => row.name === 'Lakeview Towers');
      expect(lakeview).toMatchObject({ totalUnits: 6, inspections: 0, completed: 0, completionPercent: 0 });
      // The trend chart always covers twelve months.
      expect(dashboard.monthlyTrend).toHaveLength(12);
    });

    it('a single-day custom range matches "today"', async () => {
      const dashboard = await service.getSuperAdminDashboard({ range: 'custom', from: '2026-12-16', to: '2026-12-16' }, NOW);
      expect(dashboard.totals.inspections).toBe(2);
    });
  });

  describe('GET /super-admin/dashboard', () => {
    const get = (query = '') => t.http().get(`${API}/super-admin/dashboard${query}`);

    it('returns the dashboard to a Super Admin', async () => {
      const response = await get().set('Authorization', `Bearer ${superAdminToken}`).expect(200);
      const body = response.body as SuperAdminDashboard;
      expect(body.range.key).toBe('all');
      expect(body.totals.inspections).toBe(11);
      expect(body.monthlyTrend).toHaveLength(12);
    });

    it('applies a custom range from the query string', async () => {
      const response = await get('?range=custom&from=2026-11-01&to=2026-11-30')
        .set('Authorization', `Bearer ${superAdminToken}`)
        .expect(200);
      expect((response.body as SuperAdminDashboard).totals.inspections).toBe(1);
    });

    it('requires sign-in', async () => {
      const response = await get().expect(401);
      expect((response.body as ApiErrorBody).code).toBe('UNAUTHENTICATED');
    });

    it.each([
      ['an Admin', 'vikram@example.com'],
      ['an Engineer', 'ravi@example.com'],
    ])('is forbidden to %s', async (_label, email) => {
      const { body } = await login(t, email, TEST_PASSWORD);
      const response = await get().set('Authorization', `Bearer ${body.accessToken}`).expect(403);
      expect((response.body as ApiErrorBody).code).toBe('FORBIDDEN');
      expect(JSON.stringify(response.body)).not.toContain('totals');
    });

    it.each([
      ['a custom range with no dates', '?range=custom', 'from'],
      ['an end date before the start date', '?range=custom&from=2026-12-10&to=2026-12-01', 'to'],
      ['a date that does not exist', '?range=custom&from=2026-02-30&to=2026-03-01', 'from'],
      ['a malformed date', '?range=custom&from=10-12-2026&to=2026-12-31', 'from'],
      ['an unknown range', '?range=yesterday', 'range'],
    ])('rejects %s', async (_label, query, field) => {
      const response = await get(query).set('Authorization', `Bearer ${superAdminToken}`).expect(422);
      const body = response.body as ApiErrorBody;
      expect(body.code).toBe('VALIDATION_FAILED');
      expect(body.details?.map((detail) => detail.path)).toContain(field);
    });
  });

  describe('empty database', () => {
    it('returns zeros and empty lists instead of failing', async () => {
      await t.prisma.$executeRawUnsafe(
        'TRUNCATE TABLE inspection_reports, inspection_assignments, inspections, b2c_bookings, b2c_customers, units, floors, towers, projects CASCADE',
      );
      await t.prisma.user.deleteMany({ where: { role: { key: { in: ['ADMIN', 'ENGINEER'] } } } });

      const dashboard = await service.getSuperAdminDashboard({ range: 'all' }, NOW);
      expect(dashboard.totals).toEqual({
        b2bProjects: 0,
        adminUsers: 0,
        engineers: 0,
        b2cInspections: 0,
        inspections: 0,
        completedInspections: 0,
        pendingInspections: 0,
        inProgressInspections: 0,
      });
      expect(dashboard.recentInspections).toEqual([]);
      expect(dashboard.engineerPerformance).toEqual([]);
      expect(dashboard.projectPerformance).toEqual([]);
      expect(dashboard.recentReports).toEqual([]);
      expect(dashboard.monthlyTrend).toHaveLength(12);
      expect(dashboard.statusSummary.every((row) => row.count === 0)).toBe(true);
    });
  });
});
