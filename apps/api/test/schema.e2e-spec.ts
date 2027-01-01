import { Prisma } from '../src/generated/prisma/client.js';
import { createTestApp, resetDatabase, type TestApp } from './helpers/app.js';
import { createBooking, createInspection, createProject, createRoles, createUser } from './helpers/fixtures.js';

/**
 * Guards against schema.prisma and the SQL migrations drifting apart:
 * every model is read through the client against a database built only from the migration files.
 */
describe('Database schema', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await createTestApp();
    await resetDatabase(t.prisma);
  });

  afterAll(async () => {
    await t.close();
  });

  it('has a table and matching columns for every model', async () => {
    const models = Object.values(Prisma.ModelName);
    expect(models.length).toBe(30);

    for (const model of models) {
      const delegateName = model.charAt(0).toLowerCase() + model.slice(1);
      const delegate = (t.prisma as unknown as Record<string, { findFirst: () => Promise<unknown> }>)[delegateName];
      if (!delegate) throw new Error(`No client delegate for model ${model}`);
      // The checklist is reference data that other test files load and leave in place.
      const row = await delegate.findFirst();
      if (!model.startsWith('Checklist')) expect(row, `model ${model}`).toBeNull();
    }
  });

  describe('rules enforced by the database', () => {
    let engineerId: string;
    let unitId: string;
    let bookingId: string;

    beforeAll(async () => {
      const roles = await createRoles(t.prisma);
      engineerId = (await createUser(t.prisma, roles.ENGINEER, { name: 'Ravi Kumar', email: 'ravi@example.com' })).id;
      const { units } = await createProject(t.prisma, {
        code: 'LAKEVIEW',
        name: 'Lakeview Towers',
        city: 'Bengaluru',
        type: 'APARTMENT',
        createdAt: new Date(),
        towers: { 'Tower A': [1] },
      });
      unitId = units.get('Tower A/101') as string;
      bookingId = (
        await createBooking(t.prisma, {
          code: 'B2C01',
          customerName: 'Sunita Rao',
          phone: '+919000000001',
          city: 'Bengaluru',
          inspectionDate: new Date('2026-12-16'),
        })
      ).id;
    });

    it('rejects an inspection linked to both a unit and a booking, or to neither', async () => {
      await expect(
        t.prisma.inspection.create({ data: { code: 'BOTH', source: 'B2B', unitId, bookingId } }),
      ).rejects.toThrow();
      await expect(t.prisma.inspection.create({ data: { code: 'NEITHER', source: 'B2C' } })).rejects.toThrow();
      await expect(
        t.prisma.inspection.create({ data: { code: 'MISMATCH', source: 'B2C', unitId } }),
      ).rejects.toThrow();
    });

    it('rejects a rating outside 0 to 5', async () => {
      await expect(
        t.prisma.inspection.create({ data: { code: 'RATING', source: 'B2B', unitId, overallRating: 5.5 } }),
      ).rejects.toThrow();
    });

    it('allows one active engineer per inspection, and a new one after the first is released', async () => {
      const inspection = await createInspection(t.prisma, {
        code: 'LV-A-101',
        status: 'ASSIGNED',
        unitId,
        engineerId,
      });

      await expect(
        t.prisma.inspectionAssignment.create({ data: { inspectionId: inspection.id, engineerId } }),
      ).rejects.toThrow();

      await t.prisma.inspectionAssignment.updateMany({
        where: { inspectionId: inspection.id, unassignedAt: null },
        data: { unassignedAt: new Date() },
      });
      await expect(
        t.prisma.inspectionAssignment.create({ data: { inspectionId: inspection.id, engineerId } }),
      ).resolves.toMatchObject({ unassignedAt: null });
    });

    it('rejects duplicate emails, phone numbers and booking codes', async () => {
      const roles = await t.prisma.role.findMany();
      const roleId = roles[0]?.id as string;
      await expect(createUser(t.prisma, roleId, { name: 'Copy', email: 'RAVI@example.com' })).rejects.toThrow();

      await createUser(t.prisma, roleId, { name: 'Phone One', email: 'one@example.com', phone: '+919111111111' });
      await expect(
        createUser(t.prisma, roleId, { name: 'Phone Two', email: 'two@example.com', phone: '+919111111111' }),
      ).rejects.toThrow();

      await expect(
        createBooking(t.prisma, {
          code: 'B2C01',
          customerName: 'Another Person',
          phone: '+919000000002',
          city: 'Mysuru',
          inspectionDate: new Date('2026-12-17'),
        }),
      ).rejects.toThrow();
    });

    it('issues booking numbers from a sequence that never repeats', async () => {
      const rows = await t.prisma.$queryRaw<Array<{ code: string }>>`
        SELECT 'B2C' || lpad(nextval('b2c_booking_code_seq')::text, 2, '0') AS code FROM generate_series(1, 3)
      `;
      const codes = rows.map((row) => row.code);
      expect(new Set(codes).size).toBe(3);
      expect(codes.every((code) => /^B2C\d{2,}$/.test(code))).toBe(true);
    });
  });

  describe('timestamps', () => {
    it('stores the real instant whatever timezone the database server defaults to', async () => {
      const [{ server }] = await t.prisma.$queryRaw<[{ server: string }]>`SELECT current_setting('TimeZone') AS server`;
      expect(server).toBe('UTC');

      const before = Date.now();
      const entry = await t.prisma.activityLog.create({ data: { action: 'test.timestamp', entityType: 'test' } });
      const [row] = await t.prisma.$queryRaw<[{ written: number; stamped: number }]>`
        SELECT
          (extract(epoch FROM created_at) * 1000)::float8 AS written,
          (extract(epoch FROM clock_timestamp()) * 1000)::float8 AS stamped
        FROM activity_logs WHERE id = ${entry.id}::uuid
      `;
      // What the application wrote and what the database clock says agree to within a few seconds.
      expect(Math.abs(row.written - before)).toBeLessThan(5_000);
      expect(Math.abs(row.stamped - row.written)).toBeLessThan(5_000);
      expect(Math.abs(entry.createdAt.getTime() - before)).toBeLessThan(5_000);
    });
  });
});
