import type {
  ApiErrorBody,
  B2cDashboard,
  BookingDetail,
  InspectionDetail,
  InspectionListItem,
  Paginated,
} from '@hi/contracts';
import { BookingsService } from '../src/modules/bookings/bookings.service.js';
import { API, authHeader, createTestApp, resetDatabase, type TestApp } from './helpers/app.js';
import { createRoles, createUser, TEST_PASSWORD } from './helpers/fixtures.js';

/** A date far enough ahead that it is never "in the past" when the suite runs. */
const DATE = '2099-03-15';

describe('B2C bookings', () => {
  let t: TestApp;
  let roles: Awaited<ReturnType<typeof createRoles>>;
  let owner: { Authorization: string };
  let adminA: { Authorization: string };
  let adminB: { Authorization: string };
  let ids: { adminA: string; adminB: string; engineer: string };

  const bookingBody = (overrides: Record<string, unknown> = {}) => ({
    customerName: 'Priya Nair',
    customerPhone: '98450 12345',
    customerEmail: 'Priya@Example.com',
    address: '12 Main Road, Indiranagar',
    unitNumber: 'B-204',
    projectName: 'Lake Residency',
    locality: 'Indiranagar',
    landmark: 'Opposite the metro station',
    state: 'Karnataka',
    city: 'Bengaluru',
    pinCode: '560038',
    propertyType: 'BHK_2',
    sizeSqft: 1150,
    inspectionDate: DATE,
    inspectionTime: '10:30',
    ...overrides,
  });

  const book = async (as: { Authorization: string }, overrides: Record<string, unknown> = {}) =>
    (await t.http().post(`${API}/b2c/bookings`).set(as).send(bookingBody(overrides)).expect(201)).body as InspectionDetail;
  const b2cList = async (as: { Authorization: string }, query: Record<string, unknown> = {}) =>
    (await t.http().get(`${API}/inspections`).query({ source: 'B2C', ...query }).set(as).expect(200))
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
    const [a, b, engineer] = await Promise.all([
      createUser(t.prisma, roles.ADMIN, { name: 'Vikram Shah', email: 'vikram@example.com' }),
      createUser(t.prisma, roles.ADMIN, { name: 'Meera Iyer', email: 'meera@example.com' }),
      createUser(t.prisma, roles.ENGINEER, { name: 'Arjun Rao', email: 'arjun@example.com' }),
    ]);
    ids = { adminA: a.id, adminB: b.id, engineer: engineer.id };
    owner = await authHeader(t, 'anita@example.com', TEST_PASSWORD);
    adminA = await authHeader(t, 'vikram@example.com', TEST_PASSWORD);
    adminB = await authHeader(t, 'meera@example.com', TEST_PASSWORD);
  });

  it('books under B2C01, B2C02 ... with the inspection scheduled in the business timezone', async () => {
    const first = await book(owner);
    expect(first).toMatchObject({
      code: 'B2C01',
      source: 'B2C',
      status: 'NOT_ASSIGNED',
      // 10:30 in Asia/Kolkata.
      scheduledAt: '2099-03-15T05:00:00.000Z',
      engineer: null,
      b2c: {
        customerName: 'Priya Nair',
        customerPhone: '+919845012345',
        customerEmail: 'priya@example.com',
        propertyType: 'BHK_2',
        sizeSqft: 1150,
        unitNumber: 'B-204',
      },
      property: { name: 'Lake Residency', type: '2 BHK', city: 'Bengaluru', pinCode: '560038' },
      permissions: { assign: true, cancel: true, restore: false, edit: true },
    });

    const second = await book(owner, { customerPhone: '9845099999', customerName: 'Rahul Verma' });
    expect(second.code).toBe('B2C02');
    expect((await b2cList(owner)).data.map((row) => row.code)).toEqual(['B2C02', 'B2C01']);
  });

  it('refuses the same customer, address and date twice, however the address is typed', async () => {
    await book(owner);
    const response = await t
      .http()
      .post(`${API}/b2c/bookings`)
      .set(owner)
      .send(bookingBody({ customerPhone: '+91 98450-12345', address: '12, main road  INDIRANAGAR', unitNumber: 'b204' }))
      .expect(409);
    expect((response.body as ApiErrorBody).message).toMatch(/already has booking B2C01/);
    expect(await t.prisma.b2cBooking.count()).toBe(1);

    // A different day, a different flat, or a cancelled earlier booking is not a duplicate.
    await book(owner, { inspectionDate: '2099-03-16' });
    await book(owner, { unitNumber: 'B-205' });
    // One customer record for the three bookings.
    expect(await t.prisma.b2cCustomer.count()).toBe(1);
  });

  it('lets only one of two identical simultaneous requests through', async () => {
    const results = await Promise.all(
      [0, 1, 2, 3].map(() => t.http().post(`${API}/b2c/bookings`).set(owner).send(bookingBody())),
    );
    expect(results.map((response) => response.status).sort()).toEqual([201, 409, 409, 409]);
    expect(await t.prisma.b2cBooking.count()).toBe(1);
    expect(await t.prisma.b2cCustomer.count()).toBe(1);
  });

  it('gives simultaneous bookings for different customers different codes', async () => {
    const results = await Promise.all(
      [1, 2, 3, 4, 5].map((n) =>
        t.http().post(`${API}/b2c/bookings`).set(owner).send(bookingBody({ customerPhone: `984500000${n}` })),
      ),
    );
    const codes = results.map((response) => (response.body as InspectionDetail).code).sort();
    expect(codes).toEqual(['B2C01', 'B2C02', 'B2C03', 'B2C04', 'B2C05']);
  });

  it('validates every field and the date', async () => {
    const response = await t
      .http()
      .post(`${API}/b2c/bookings`)
      .set(owner)
      .send(bookingBody({ customerName: '', customerEmail: 'nope', pinCode: '12', propertyType: 'CASTLE', sizeSqft: 5, inspectionTime: '25:00' }))
      .expect(422);
    expect((response.body as ApiErrorBody).details!.map((detail) => detail.path).sort()).toEqual(
      ['customerEmail', 'customerName', 'inspectionTime', 'pinCode', 'propertyType', 'sizeSqft'].sort(),
    );

    const past = await t.http().post(`${API}/b2c/bookings`).set(owner).send(bookingBody({ inspectionDate: '2020-01-01' })).expect(422);
    expect((past.body as ApiErrorBody).details![0]).toEqual({ path: 'inspectionDate', message: 'Choose today or a later date' });
    await t.http().post(`${API}/b2c/bookings`).set(owner).send(bookingBody({ inspectionDate: '2099-02-30' })).expect(422);
    const phone = await t.http().post(`${API}/b2c/bookings`).set(owner).send(bookingBody({ customerPhone: '1234 567' })).expect(422);
    expect((phone.body as ApiErrorBody).details![0]!.path).toBe('customerPhone');
    expect(await t.prisma.b2cBooking.count()).toBe(0);
  });

  it('accepts today in the business timezone even when UTC is still on yesterday', async () => {
    // 19:00 UTC on the 14th is 00:30 on the 15th in Kolkata.
    const now = new Date('2030-06-14T19:00:00Z');
    const service = t.app.get(BookingsService);
    const actor = { id: (await t.prisma.user.findFirstOrThrow({ where: { email: 'anita@example.com' } })).id, role: 'SUPER_ADMIN' } as never;
    await expect(service.create(actor, { ...bookingBody({ inspectionDate: '2030-06-15', customerEmail: undefined }) } as never, null, now)).resolves.toMatchObject({ code: 'B2C01' });
    await expect(service.create(actor, { ...bookingBody({ inspectionDate: '2030-06-14', customerEmail: undefined }) } as never, null, now)).rejects.toMatchObject({ status: 422 });
  });

  describe('who sees a booking', () => {
    it('keeps an Admin’s bookings to that Admin and the Super Admin', async () => {
      const mine = await book(adminA);
      const theirs = await book(adminB, { customerPhone: '9845011111', customerName: 'Sana Khan' });
      const unowned = await book(owner, { customerPhone: '9845022222', customerName: 'Dev Patel' });
      const handed = await book(owner, { customerPhone: '9845033333', customerName: 'Lata Rao', assignedAdminId: ids.adminA });

      expect(mine.assignedAdmin).toEqual({ id: ids.adminA, name: 'Vikram Shah' });
      expect((await b2cList(adminA)).data.map((row) => row.code).sort()).toEqual([mine.code, handed.code].sort());
      expect((await b2cList(owner)).meta.total).toBe(4);

      for (const hidden of [theirs, unowned]) {
        await t.http().get(`${API}/inspections/${hidden.id}`).set(adminA).expect(404);
        await t.http().get(`${API}/b2c/bookings/${hidden.b2c!.bookingId}`).set(adminA).expect(404);
        await t.http().put(`${API}/b2c/bookings/${hidden.b2c!.bookingId}`).set(adminA).send({ city: 'Mysuru' }).expect(404);
        await t.http().post(`${API}/inspections/${hidden.id}/cancel`).set(adminA).expect(404);
        await t.http().post(`${API}/inspections/assign`).set(adminA).send({ inspectionIds: [hidden.id], engineerId: ids.engineer }).expect(404);
      }

      const dashboard = (await t.http().get(`${API}/b2c/dashboard`).set(adminA).expect(200)).body as B2cDashboard;
      expect(dashboard).toMatchObject({ total: 2, pending: 2, engineers: 0 });
      // The handed-over booking produced a notification; the Admin's own booking did not.
      expect(await t.prisma.notification.count({ where: { userId: ids.adminA, type: 'BOOKING_ASSIGNED' } })).toBe(1);
    });

    it('ignores an Admin trying to book on behalf of another Admin', async () => {
      const created = await book(adminA, { assignedAdminId: ids.adminB });
      expect(created.assignedAdmin?.id).toBe(ids.adminA);
      await t.http().post(`${API}/b2c/bookings`).set(owner).send(bookingBody({ customerPhone: '9845044444', assignedAdminId: ids.engineer })).expect(422);
    });

    it('is closed to Engineers', async () => {
      const engineer = await authHeader(t, 'arjun@example.com', TEST_PASSWORD);
      await t.http().post(`${API}/b2c/bookings`).set(engineer).send(bookingBody()).expect(403);
      await t.http().get(`${API}/b2c/dashboard`).set(engineer).expect(403);
    });
  });

  describe('editing', () => {
    it('changes details, moves the inspection with the date and tells the engineer', async () => {
      const created = await book(owner);
      await t.http().post(`${API}/inspections/assign`).set(owner).send({ inspectionIds: [created.id], engineerId: ids.engineer }).expect(200);

      const before = (await t.http().get(`${API}/b2c/bookings/${created.b2c!.bookingId}`).set(owner).expect(200)).body as BookingDetail;
      expect(before).toMatchObject({ bookingCode: 'B2C01', editable: true, inspectionDate: DATE, inspectionTime: '10:30', customerPhone: '+919845012345' });

      const updated = (
        await t
          .http()
          .put(`${API}/b2c/bookings/${before.id}`)
          .set(owner)
          .send({ customerName: 'Priya N.', landmark: '', inspectionDate: '2099-03-20', inspectionTime: '15:00', assignedAdminId: ids.adminB })
          .expect(200)
      ).body as BookingDetail;
      expect(updated).toMatchObject({ customerName: 'Priya N.', inspectionDate: '2099-03-20', inspectionTime: '15:00', assignedAdminId: ids.adminB, unitNumber: 'B-204' });
      expect(updated.landmark).toBeUndefined();

      const inspection = (await t.http().get(`${API}/inspections/${created.id}`).set(owner).expect(200)).body as InspectionDetail;
      expect(inspection.scheduledAt).toBe('2099-03-20T09:30:00.000Z');
      expect(inspection.status).toBe('ASSIGNED');
      expect(await t.prisma.notification.count({ where: { userId: ids.engineer, type: 'INSPECTION_RESCHEDULED' } })).toBe(1);
    });

    it('moves a booking to another customer record when the phone changes', async () => {
      const created = await book(owner);
      await t.http().put(`${API}/b2c/bookings/${created.b2c!.bookingId}`).set(owner).send({ customerPhone: '9000000001' }).expect(200);
      const detail = (await t.http().get(`${API}/inspections/${created.id}`).set(owner).expect(200)).body as InspectionDetail;
      expect(detail.b2c).toMatchObject({ customerPhone: '+919000000001', customerName: 'Priya Nair' });
    });

    it('refuses an edit that would duplicate another booking, and one after work has started', async () => {
      const first = await book(owner);
      const second = await book(owner, { inspectionDate: '2099-03-16' });
      await t.http().put(`${API}/b2c/bookings/${second.b2c!.bookingId}`).set(owner).send({ inspectionDate: DATE }).expect(409);
      // Saving a booking unchanged is not a duplicate of itself.
      await t.http().put(`${API}/b2c/bookings/${first.b2c!.bookingId}`).set(owner).send({ inspectionDate: DATE, inspectionTime: '10:30' }).expect(200);

      await t.prisma.inspection.update({ where: { id: first.id }, data: { status: 'IN_PROGRESS' } });
      const response = await t.http().put(`${API}/b2c/bookings/${first.b2c!.bookingId}`).set(owner).send({ city: 'Mysuru' }).expect(409);
      expect((response.body as ApiErrorBody).message).toMatch(/can no longer be edited/);
    });

    it('lets the Admin who owns a booking edit it but not hand it to someone else', async () => {
      const created = await book(adminA);
      const updated = (
        await t.http().put(`${API}/b2c/bookings/${created.b2c!.bookingId}`).set(adminA).send({ city: 'Mysuru', assignedAdminId: ids.adminB }).expect(200)
      ).body as BookingDetail;
      expect(updated).toMatchObject({ city: 'Mysuru', assignedAdminId: ids.adminA });
    });
  });

  it('cancels and restores a booking with its inspection', async () => {
    const created = await book(owner);
    await t.http().post(`${API}/inspections/assign`).set(owner).send({ inspectionIds: [created.id], engineerId: ids.engineer }).expect(200);

    const cancelled = (await t.http().post(`${API}/inspections/${created.id}/cancel`).set(owner).expect(200)).body as InspectionDetail;
    expect(cancelled).toMatchObject({ status: 'CANCELLED', engineer: null, permissions: { assign: false, cancel: false, restore: true, edit: false } });
    expect(cancelled.cancelledAt).not.toBeNull();
    expect((await t.prisma.b2cBooking.findFirstOrThrow()).status).toBe('CANCELLED');
    expect(await t.prisma.notification.count({ where: { userId: ids.engineer, type: 'INSPECTION_CANCELLED' } })).toBe(1);

    // With the first one cancelled, the customer can book the same slot again.
    await book(owner);

    const dashboard = (await t.http().get(`${API}/b2c/dashboard`).set(owner).expect(200)).body as B2cDashboard;
    expect(dashboard).toMatchObject({ total: 2, pending: 1, cancelled: 1, engineers: 0 });

    const restored = (await t.http().post(`${API}/inspections/${created.id}/restore`).set(owner).expect(200)).body as InspectionDetail;
    expect(restored).toMatchObject({ status: 'NOT_ASSIGNED', cancelledAt: null });
    await t.http().post(`${API}/inspections/${created.id}/restore`).set(owner).expect(409);
  });

  it('searches by code, customer and phone, and filters by status and date', async () => {
    const first = await book(owner);
    await book(owner, { customerName: 'Rahul Verma', customerPhone: '9000011111', inspectionDate: '2099-04-01', locality: 'Koramangala' });
    await t.http().post(`${API}/inspections/assign`).set(owner).send({ inspectionIds: [first.id], engineerId: ids.engineer }).expect(200);

    expect((await b2cList(owner, { q: 'b2c02' })).data.map((row) => row.code)).toEqual(['B2C02']);
    expect((await b2cList(owner, { q: 'priya' })).data.map((row) => row.code)).toEqual(['B2C01']);
    expect((await b2cList(owner, { q: '90000 11' })).data.map((row) => row.code)).toEqual(['B2C02']);
    expect((await b2cList(owner, { q: 'koramangala' })).data.map((row) => row.code)).toEqual(['B2C02']);
    expect((await b2cList(owner, { status: 'ASSIGNED' })).data.map((row) => row.code)).toEqual(['B2C01']);
    expect((await b2cList(owner, { engineerId: ids.engineer })).data.map((row) => row.code)).toEqual(['B2C01']);
    expect((await b2cList(owner, { from: '2099-04-01', to: '2099-04-01' })).data.map((row) => row.code)).toEqual(['B2C02']);
    expect((await b2cList(owner, { from: '2099-03-15', to: '2099-03-31' })).data.map((row) => row.code)).toEqual(['B2C01']);
    await t.http().get(`${API}/inspections`).query({ status: 'DONE' }).set(owner).expect(422);
  });
});
