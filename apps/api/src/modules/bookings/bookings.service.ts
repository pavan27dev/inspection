import { Inject, Injectable } from '@nestjs/common';
import {
  ASSIGNABLE_STATUSES,
  STATUS_TO_BUCKET,
  type B2cDashboard,
  type B2cPropertyType,
  type BookingDetail,
  type CreateBookingRequest,
  type InspectionDetail,
  type UpdateBookingRequest,
} from '@hi/contracts';
import { bookingScope, inspectionScope } from '../../common/access/scope.js';
import { AppException } from '../../common/app.exception.js';
import type { RequestUser } from '../../common/request.types.js';
import { todayIsoIn, zonedTimeToInstant } from '../../common/utils/date-range.js';
import { normalizePhone } from '../../common/utils/login-identifier.js';
import { AppConfig } from '../../config/app-config.js';
import { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../infra/prisma/prisma.service.js';
import { ActivityLogService } from '../audit/activity-log.service.js';
import { FilesService, UPLOAD_TYPES } from '../files/files.service.js';
import { InspectionsService } from '../inspections/inspections.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';

const bookingSelect = {
  id: true,
  bookingCode: true,
  address: true,
  unitNumber: true,
  projectName: true,
  locality: true,
  landmark: true,
  city: true,
  state: true,
  pinCode: true,
  propertyType: true,
  sizeSqft: true,
  inspectionDate: true,
  inspectionTime: true,
  status: true,
  assignedAdminId: true,
  floorPlanFileId: true,
  floorPlanFile: { select: { contentType: true, sizeBytes: true, createdAt: true } },
  customer: { select: { id: true, name: true, phone: true, email: true } },
  inspections: {
    orderBy: { sequenceNo: 'asc' },
    take: 1,
    select: {
      id: true,
      status: true,
      assignments: { where: { unassignedAt: null }, take: 1, select: { engineerId: true } },
    },
  },
} satisfies Prisma.B2cBookingSelect;

type BookingRecord = Prisma.B2cBookingGetPayload<{ select: typeof bookingSelect }>;

const isoDate = (date: Date) => date.toISOString().slice(0, 10);
const dateOnly = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
/** Addresses are compared without regard to case, punctuation or spacing. */
const normalizeAddress = (value: string | null | undefined) => (value ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '');
const isEditable = (status: string | undefined) =>
  status !== undefined && (ASSIGNABLE_STATUSES as readonly string[]).includes(status);

@Injectable()
export class BookingsService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(InspectionsService) private readonly inspections: InspectionsService,
    @Inject(NotificationsService) private readonly notifications: NotificationsService,
    @Inject(ActivityLogService) private readonly activity: ActivityLogService,
    @Inject(AppConfig) private readonly config: AppConfig,
    @Inject(FilesService) private readonly files: FilesService,
  ) {}

  /** Uploads or replaces the booking's floor plan: an image or a PDF. */
  async setFloorPlan(user: RequestUser, id: string, body: unknown, ip: string | null): Promise<BookingDetail> {
    const file = this.files.check(body, UPLOAD_TYPES);
    const booking = await this.findOrThrow(this.prisma, user, id);
    const stored = await this.files.store(file, 'floor-plans', user.id);
    await this.prisma.b2cBooking.update({ where: { id }, data: { floorPlanFileId: stored.id } });
    if (booking.floorPlanFileId) await this.files.remove(booking.floorPlanFileId);
    await this.activity.record({ actorId: user.id, action: 'booking.floor_plan_changed', entityType: 'booking', entityId: id, ip });
    return this.get(user, id);
  }

  async removeFloorPlan(user: RequestUser, id: string, ip: string | null): Promise<BookingDetail> {
    const booking = await this.findOrThrow(this.prisma, user, id);
    if (booking.floorPlanFileId) {
      await this.prisma.b2cBooking.update({ where: { id }, data: { floorPlanFileId: null } });
      await this.files.remove(booking.floorPlanFileId);
      await this.activity.record({ actorId: user.id, action: 'booking.floor_plan_removed', entityType: 'booking', entityId: id, ip });
    }
    return this.get(user, id);
  }

  /** Readable by whoever may see the booking, including the engineer its inspection is assigned to. */
  async floorPlan(user: RequestUser, id: string): Promise<{ body: Buffer; contentType: string }> {
    const booking = await this.findOrThrow(this.prisma, user, id);
    if (!booking.floorPlanFileId) throw AppException.notFound('This booking has no floor plan');
    return this.files.read(booking.floorPlanFileId);
  }

  async dashboard(user: RequestUser): Promise<B2cDashboard> {
    const where: Prisma.InspectionWhereInput = { AND: [{ source: 'B2C' }, inspectionScope(user)] };
    const [byStatus, engineers] = await Promise.all([
      this.prisma.inspection.groupBy({ by: ['status'], where, _count: { _all: true } }),
      this.prisma.inspectionAssignment.findMany({
        where: { unassignedAt: null, inspection: { AND: [where, { status: { not: 'CANCELLED' } }] } },
        distinct: ['engineerId'],
        select: { engineerId: true },
      }),
    ]);

    const result: B2cDashboard = {
      total: 0,
      pending: 0,
      inProgress: 0,
      completed: 0,
      reinspection: 0,
      cancelled: 0,
      engineers: engineers.length,
    };
    for (const row of byStatus) {
      result.total += row._count._all;
      result[STATUS_TO_BUCKET[row.status]] += row._count._all;
    }
    return result;
  }

  /**
   * Creates a booking and its inspection under the next B2C code. The same customer
   * cannot hold two active bookings for the same address on the same day.
   */
  async create(user: RequestUser, input: CreateBookingRequest, ip: string | null, now = new Date()): Promise<InspectionDetail> {
    const phone = this.requirePhone(input.customerPhone);
    const scheduledAt = this.requireSchedule(input.inspectionDate, input.inspectionTime, now);
    const assignedAdminId = await this.resolveAdmin(user, input.assignedAdminId);

    const created = await this.prisma.$transaction(async (tx) => {
      // One booking at a time per customer, so two identical requests cannot both pass the duplicate check.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`b2c-booking:${phone}`}))`;
      await this.assertNotDuplicate(tx, phone, input.inspectionDate, input.address, input.unitNumber);

      const customer = await this.upsertCustomer(tx, phone, input.customerName, input.customerEmail);
      const [{ code }] = await tx.$queryRaw<[{ code: string }]>`
        SELECT 'B2C' || lpad(nextval('b2c_booking_code_seq')::text, 2, '0') AS code
      `;
      const booking = await tx.b2cBooking.create({
        data: {
          bookingCode: code,
          customerId: customer.id,
          address: input.address,
          unitNumber: input.unitNumber ?? null,
          projectName: input.projectName ?? null,
          locality: input.locality ?? null,
          landmark: input.landmark ?? null,
          city: input.city,
          state: input.state,
          pinCode: input.pinCode,
          propertyType: input.propertyType,
          sizeSqft: input.sizeSqft,
          inspectionDate: dateOnly(input.inspectionDate),
          inspectionTime: input.inspectionTime,
          assignedAdminId,
          createdById: user.id,
        },
        select: { id: true },
      });
      const inspection = await tx.inspection.create({
        data: { code, source: 'B2C', bookingId: booking.id, scheduledAt, createdById: user.id },
        select: { id: true },
      });

      if (assignedAdminId && assignedAdminId !== user.id) {
        await this.notifications.create(tx, [
          {
            userId: assignedAdminId,
            type: 'BOOKING_ASSIGNED',
            title: 'New B2C booking',
            body: `${code} for ${input.customerName} in ${input.city} is yours to manage.`,
            entityType: 'inspection',
            entityId: inspection.id,
          },
        ]);
      }
      return { bookingId: booking.id, inspectionId: inspection.id, code };
    });

    await this.activity.record({
      actorId: user.id,
      action: 'booking.created',
      entityType: 'booking',
      entityId: created.bookingId,
      metadata: { code: created.code },
      ip,
    });
    return this.inspections.get(user, created.inspectionId);
  }

  async get(user: RequestUser, id: string): Promise<BookingDetail> {
    return toBookingDetail(await this.findOrThrow(this.prisma, user, id));
  }

  /** Edits a booking until the engineer starts. Changing the date or time moves the inspection with it. */
  async update(
    user: RequestUser,
    id: string,
    input: UpdateBookingRequest,
    ip: string | null,
    now = new Date(),
  ): Promise<BookingDetail> {
    const updated = await this.prisma.$transaction(async (tx) => {
      const existing = await this.findOrThrow(tx, user, id);
      const inspection = existing.inspections[0];
      if (!inspection || !isEditable(inspection.status)) {
        throw AppException.conflict('This booking can no longer be edited: the inspection has started or is closed.');
      }

      const phone = input.customerPhone === undefined ? existing.customer.phone : this.requirePhone(input.customerPhone);
      const date = input.inspectionDate ?? isoDate(existing.inspectionDate);
      const time = input.inspectionTime ?? existing.inspectionTime;
      const scheduleChanged = date !== isoDate(existing.inspectionDate) || time !== existing.inspectionTime;
      const address = input.address ?? existing.address;
      const unitNumber = 'unitNumber' in input ? input.unitNumber : (existing.unitNumber ?? undefined);

      let scheduledAt: Date | undefined;
      if (scheduleChanged) {
        if (!time) throw AppException.validation([{ path: 'inspectionTime', message: 'Choose a time' }]);
        // Only a date that is being changed has to be today or later; an old booking can still have its address fixed.
        scheduledAt = this.requireSchedule(date, time, now, date !== isoDate(existing.inspectionDate));
      }

      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`b2c-booking:${phone}`}))`;
      await this.assertNotDuplicate(tx, phone, date, address, unitNumber, id);

      const customer =
        phone === existing.customer.phone
          ? await tx.b2cCustomer.update({
              where: { id: existing.customer.id },
              data: {
                name: input.customerName,
                email: 'customerEmail' in input ? (input.customerEmail ?? null) : undefined,
              },
              select: { id: true },
            })
          : await this.upsertCustomer(
              tx,
              phone,
              input.customerName ?? existing.customer.name,
              'customerEmail' in input ? input.customerEmail : (existing.customer.email ?? undefined),
            );

      let assignedAdminId: string | null | undefined;
      if (user.role === 'SUPER_ADMIN' && input.assignedAdminId !== undefined) {
        assignedAdminId = await this.resolveAdmin(user, input.assignedAdminId);
      }

      const optional = <K extends 'unitNumber' | 'projectName' | 'locality' | 'landmark'>(key: K) =>
        key in input ? (input[key] ?? null) : undefined;

      await tx.b2cBooking.update({
        where: { id },
        data: {
          customerId: customer.id,
          address: input.address,
          unitNumber: optional('unitNumber'),
          projectName: optional('projectName'),
          locality: optional('locality'),
          landmark: optional('landmark'),
          city: input.city,
          state: input.state,
          pinCode: input.pinCode,
          propertyType: input.propertyType,
          sizeSqft: input.sizeSqft,
          inspectionDate: scheduleChanged ? dateOnly(date) : undefined,
          inspectionTime: scheduleChanged ? time : undefined,
          assignedAdminId,
        },
      });

      if (scheduledAt) {
        await tx.inspection.update({ where: { id: inspection.id }, data: { scheduledAt } });
        const engineerId = inspection.assignments[0]?.engineerId;
        if (engineerId) {
          await this.notifications.create(tx, [
            {
              userId: engineerId,
              type: 'INSPECTION_RESCHEDULED',
              title: 'Inspection rescheduled',
              body: `${existing.bookingCode} is now on ${date} at ${time}.`,
              entityType: 'inspection',
              entityId: inspection.id,
            },
          ]);
        }
      }
      if (assignedAdminId && assignedAdminId !== existing.assignedAdminId && assignedAdminId !== user.id) {
        await this.notifications.create(tx, [
          {
            userId: assignedAdminId,
            type: 'BOOKING_ASSIGNED',
            title: 'B2C booking assigned to you',
            body: `${existing.bookingCode} is yours to manage.`,
            entityType: 'inspection',
            entityId: inspection.id,
          },
        ]);
      }

      return tx.b2cBooking.findUniqueOrThrow({ where: { id }, select: bookingSelect });
    });

    await this.activity.record({
      actorId: user.id,
      action: 'booking.updated',
      entityType: 'booking',
      entityId: id,
      metadata: { changed: Object.keys(input) },
      ip,
    });
    return toBookingDetail(updated);
  }

  private async findOrThrow(
    client: Prisma.TransactionClient | PrismaService,
    user: RequestUser,
    id: string,
  ): Promise<BookingRecord> {
    const booking = await client.b2cBooking.findFirst({
      where: { AND: [{ id }, bookingScope(user)] },
      select: bookingSelect,
    });
    if (!booking) throw AppException.notFound('Booking not found');
    return booking;
  }

  /** A customer is identified by mobile number. A returning customer keeps one record. */
  private async upsertCustomer(
    tx: Prisma.TransactionClient,
    phone: string,
    name: string,
    email: string | undefined,
  ): Promise<{ id: string }> {
    const existing = await tx.b2cCustomer.findFirst({ where: { phone }, orderBy: { createdAt: 'asc' }, select: { id: true } });
    if (existing) {
      return tx.b2cCustomer.update({
        where: { id: existing.id },
        data: { name, ...(email ? { email } : {}) },
        select: { id: true },
      });
    }
    return tx.b2cCustomer.create({ data: { name, phone, email: email ?? null }, select: { id: true } });
  }

  private async assertNotDuplicate(
    tx: Prisma.TransactionClient,
    phone: string,
    date: string,
    address: string,
    unitNumber: string | undefined,
    exceptId?: string,
  ): Promise<void> {
    const sameDay = await tx.b2cBooking.findMany({
      where: {
        status: 'ACTIVE',
        inspectionDate: dateOnly(date),
        customer: { phone },
        ...(exceptId ? { id: { not: exceptId } } : {}),
      },
      select: { bookingCode: true, address: true, unitNumber: true },
    });
    const clash = sameDay.find(
      (booking) =>
        normalizeAddress(booking.address) === normalizeAddress(address) &&
        normalizeAddress(booking.unitNumber) === normalizeAddress(unitNumber),
    );
    if (clash) {
      throw AppException.conflict(
        `This customer already has booking ${clash.bookingCode} for the same address on that date.`,
        [{ path: 'inspectionDate', message: `Already booked as ${clash.bookingCode}` }],
      );
    }
  }

  /** An Admin's bookings are always their own. A Super Admin may hand one to any active Admin, or to nobody. */
  private async resolveAdmin(user: RequestUser, requested: string | null | undefined): Promise<string | null> {
    if (user.role === 'ADMIN') return user.id;
    if (!requested) return null;
    const admin = await this.prisma.user.count({ where: { id: requested, role: { key: 'ADMIN' }, status: 'ACTIVE' } });
    if (admin === 0) {
      throw AppException.validation([{ path: 'assignedAdminId', message: 'Choose an active Admin' }]);
    }
    return requested;
  }

  private requirePhone(raw: string): string {
    const phone = normalizePhone(raw, this.config.defaultPhoneCountryCode);
    if (!phone) throw AppException.validation([{ path: 'customerPhone', message: 'Enter a valid phone number' }]);
    return phone;
  }

  private requireSchedule(date: string, time: string, now: Date, mustBeUpcoming = true): Date {
    let instant: Date;
    try {
      instant = zonedTimeToInstant(date, time, this.config.timezone);
    } catch (error) {
      if (error instanceof RangeError) {
        throw AppException.validation([{ path: 'inspectionDate', message: error.message }]);
      }
      throw error;
    }
    if (mustBeUpcoming && date < todayIsoIn(now, this.config.timezone)) {
      throw AppException.validation([{ path: 'inspectionDate', message: 'Choose today or a later date' }]);
    }
    return instant;
  }
}

function toBookingDetail(booking: BookingRecord): BookingDetail {
  const inspection = booking.inspections[0];
  if (!inspection) throw new Error(`Booking ${booking.bookingCode} has no inspection`);
  return {
    id: booking.id,
    bookingCode: booking.bookingCode,
    inspectionId: inspection.id,
    status: booking.status,
    assignedAdminId: booking.assignedAdminId,
    editable: isEditable(inspection.status),
    floorPlan: booking.floorPlanFile
      ? {
          contentType: booking.floorPlanFile.contentType,
          sizeBytes: booking.floorPlanFile.sizeBytes,
          uploadedAt: booking.floorPlanFile.createdAt.toISOString(),
        }
      : null,
    customerName: booking.customer.name,
    customerPhone: booking.customer.phone,
    customerEmail: booking.customer.email ?? undefined,
    address: booking.address,
    unitNumber: booking.unitNumber ?? undefined,
    projectName: booking.projectName ?? undefined,
    locality: booking.locality ?? undefined,
    landmark: booking.landmark ?? undefined,
    state: booking.state,
    city: booking.city,
    pinCode: booking.pinCode,
    propertyType: booking.propertyType as B2cPropertyType,
    // Size became required with the booking form; rows created before it may have none.
    sizeSqft: booking.sizeSqft ?? 0,
    inspectionDate: isoDate(booking.inspectionDate),
    inspectionTime: booking.inspectionTime ?? '',
  };
}
