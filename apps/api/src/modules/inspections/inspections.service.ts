import { Inject, Injectable } from '@nestjs/common';
import {
  ASSIGNABLE_STATUSES,
  type AssignableEngineer,
  type AssignableEngineersQuery,
  type AssignInspectionsRequest,
  type AssignResult,
  type InspectionDetail,
  type InspectionListItem,
  type ListInspectionsQuery,
  type Paginated,
} from '@hi/contracts';
import { inspectionScope, projectScope } from '../../common/access/scope.js';
import { AppException } from '../../common/app.exception.js';
import type { RequestUser } from '../../common/request.types.js';
import { addDays, parseIsoDate, startOfDayIn, todayIsoIn, zonedTimeToInstant } from '../../common/utils/date-range.js';
import { AppConfig } from '../../config/app-config.js';
import { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../infra/prisma/prisma.service.js';
import { ActivityLogService } from '../audit/activity-log.service.js';
import { NotificationsService, type NotificationEntry } from '../notifications/notifications.service.js';
import {
  inspectionDetailSelect,
  inspectionListSelect,
  toInspectionDetail,
  toInspectionListItem,
} from './inspection-view.js';

const isAssignable = (status: string) => (ASSIGNABLE_STATUSES as readonly string[]).includes(status);

/** "Green Meadows, Tower A, unit 101" or "Priya Nair, Indiranagar". */
function describe(item: InspectionListItem): string {
  if (item.b2b) return `${item.b2b.projectName}, ${item.b2b.towerName}, unit ${item.b2b.unitNumber}`;
  if (item.b2c) return [item.b2c.customerName, item.b2c.locality ?? item.b2c.city].join(', ');
  return item.code;
}

@Injectable()
export class InspectionsService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(NotificationsService) private readonly notifications: NotificationsService,
    @Inject(ActivityLogService) private readonly activity: ActivityLogService,
    @Inject(AppConfig) private readonly config: AppConfig,
  ) {}

  async list(user: RequestUser, query: ListInspectionsQuery): Promise<Paginated<InspectionListItem>> {
    const filters: Prisma.InspectionWhereInput[] = [inspectionScope(user)];
    if (query.source) filters.push({ source: query.source });
    if (query.status) filters.push({ status: query.status });
    if (query.kind) filters.push({ kind: query.kind });
    if (query.engineerId) {
      filters.push({ assignments: { some: { engineerId: query.engineerId, unassignedAt: null } } });
    }
    if (query.projectId) filters.push({ unit: { projectId: query.projectId } });
    if (query.towerId) filters.push({ unit: { floor: { towerId: query.towerId } } });
    if (query.floorId) filters.push({ unit: { floorId: query.floorId } });
    if (query.from || query.to) filters.push({ scheduledAt: this.dateWindow(query.from, query.to) });
    if (query.q) {
      const contains = { contains: query.q, mode: 'insensitive' as const };
      const digits = query.q.replace(/\D/g, '');
      filters.push({
        OR: [
          { code: contains },
          { unit: { unitNumber: contains } },
          { unit: { project: { name: contains } } },
          { booking: { customer: { name: contains } } },
          { booking: { locality: contains } },
          ...(digits.length >= 3 ? [{ booking: { customer: { phone: { contains: digits } } } }] : []),
        ],
      });
    }
    const where: Prisma.InspectionWhereInput = { AND: filters };

    // Inside one project the natural order is the building; everywhere else, newest first.
    const orderBy: Prisma.InspectionOrderByWithRelationInput[] = query.projectId
      ? [
          { unit: { floor: { tower: { sortOrder: 'asc' } } } },
          { unit: { floor: { tower: { name: 'asc' } } } },
          { unit: { floor: { floorNumber: 'asc' } } },
          { unit: { unitNumber: 'asc' } },
          { sequenceNo: 'asc' },
        ]
      : [{ createdAt: 'desc' }, { code: 'desc' }];

    const [total, rows] = await Promise.all([
      this.prisma.inspection.count({ where }),
      this.prisma.inspection.findMany({
        where,
        orderBy,
        skip: (query.page - 1) * query.limit,
        take: query.limit,
        select: inspectionListSelect,
      }),
    ]);

    return {
      data: rows.map(toInspectionListItem),
      meta: { page: query.page, limit: query.limit, total, totalPages: Math.max(1, Math.ceil(total / query.limit)) },
    };
  }

  async get(user: RequestUser, id: string): Promise<InspectionDetail> {
    const [record, history] = await Promise.all([
      this.prisma.inspection.findFirst({
        where: { AND: [{ id }, inspectionScope(user)] },
        select: inspectionDetailSelect,
      }),
      this.prisma.inspectionAssignment.findMany({
        where: { inspectionId: id },
        orderBy: { assignedAt: 'desc' },
        select: {
          assignedAt: true,
          unassignedAt: true,
          engineer: { select: { name: true } },
          assignedBy: { select: { name: true } },
        },
      }),
    ]);
    if (!record) throw AppException.notFound('Inspection not found');

    return toInspectionDetail(
      record,
      // An engineer sees their own assignment, not who held the inspection before.
      user.role === 'ENGINEER'
        ? []
        : history.map((entry) => ({
            engineerName: entry.engineer.name,
            assignedByName: entry.assignedBy?.name ?? null,
            assignedAt: entry.assignedAt.toISOString(),
            unassignedAt: entry.unassignedAt?.toISOString() ?? null,
          })),
      user,
    );
  }

  /** Engineers who can take an inspection: the project's team for B2B, every active engineer for B2C. */
  async assignableEngineers(user: RequestUser, query: AssignableEngineersQuery): Promise<AssignableEngineer[]> {
    if (query.projectId) {
      const project = await this.prisma.project.count({ where: { AND: [{ id: query.projectId }, projectScope(user)] } });
      if (project === 0) throw AppException.notFound('Project not found');
    }
    const rows = await this.prisma.user.findMany({
      where: {
        role: { key: 'ENGINEER' },
        status: 'ACTIVE',
        ...(query.projectId ? { projectEngineers: { some: { projectId: query.projectId } } } : {}),
      },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      select: {
        id: true,
        name: true,
        phone: true,
        _count: {
          select: {
            assignments: {
              where: { unassignedAt: null, inspection: { status: { in: ['ASSIGNED', 'IN_PROGRESS'] } } },
            },
          },
        },
      },
    });
    return rows.map((row) => ({ id: row.id, name: row.name, phone: row.phone, openInspections: row._count.assignments }));
  }

  /**
   * Assigns one engineer to one or many inspections, replacing whoever held them.
   * All of them are assigned or none: one that is out of scope, already started,
   * or outside the engineer's projects stops the whole request.
   */
  async assign(user: RequestUser, input: AssignInspectionsRequest, ip: string | null, now = new Date()): Promise<AssignResult> {
    const engineer = await this.prisma.user.findFirst({
      where: { id: input.engineerId, role: { key: 'ENGINEER' }, status: 'ACTIVE' },
      select: { id: true, name: true },
    });
    if (!engineer) throw AppException.validation([{ path: 'engineerId', message: 'Choose an active engineer' }]);

    const schedule = this.resolveSchedule(input.date, input.time, now);
    const ids = input.inspectionIds;

    const changedIds = await this.prisma.$transaction(async (tx) => {
      // Lock the rows so two people assigning the same inspections cannot interleave.
      await tx.$queryRaw`
        SELECT id FROM inspections
        WHERE id IN (${Prisma.join(ids.map((id) => Prisma.sql`${id}::uuid`))})
        ORDER BY id
        FOR UPDATE
      `;
      const inspections = await tx.inspection.findMany({
        where: { AND: [{ id: { in: ids } }, inspectionScope(user)] },
        select: {
          ...inspectionListSelect,
          bookingId: true,
          unit: {
            select: {
              ...inspectionListSelect.unit.select,
              project: {
                select: {
                  ...inspectionListSelect.unit.select.project.select,
                  engineers: { where: { userId: engineer.id }, select: { userId: true } },
                },
              },
            },
          },
        },
      });
      if (inspections.length !== ids.length) throw AppException.notFound('Inspection not found');

      const closed = inspections.filter((inspection) => !isAssignable(inspection.status));
      if (closed.length > 0) {
        const codes = closed.slice(0, 5).map((inspection) => inspection.code).join(', ');
        throw AppException.conflict(
          `The engineer can no longer be changed on ${codes}${closed.length > 5 ? ` and ${closed.length - 5} more` : ''}: work has started or the inspection is closed.`,
        );
      }
      const offTeam = inspections.find((inspection) => inspection.unit && inspection.unit.project.engineers.length === 0);
      if (offTeam?.unit) {
        throw AppException.validation([
          {
            path: 'engineerId',
            message: `${engineer.name} is not on the team for ${offTeam.unit.project.name}. Add them to the project first.`,
          },
        ]);
      }

      const changing = inspections.filter((inspection) => inspection.assignments[0]?.engineer.id !== engineer.id);
      const changingIds = changing.map((inspection) => inspection.id);
      if (changingIds.length > 0) {
        await tx.inspectionAssignment.updateMany({
          where: { inspectionId: { in: changingIds }, unassignedAt: null },
          data: { unassignedAt: now },
        });
        await tx.inspectionAssignment.createMany({
          data: changingIds.map((inspectionId) => ({
            inspectionId,
            engineerId: engineer.id,
            assignedById: user.id,
            assignedAt: now,
          })),
        });
      }
      await tx.inspection.updateMany({
        where: { id: { in: ids } },
        data: { status: 'ASSIGNED', ...(schedule ? { scheduledAt: schedule.instant } : {}) },
      });
      if (schedule) {
        // The booking keeps the date of its first inspection; a re-inspection has its own date.
        const bookingIds = inspections.flatMap((inspection) =>
          inspection.bookingId && inspection.kind === 'INITIAL' ? [inspection.bookingId] : [],
        );
        if (bookingIds.length > 0) {
          await tx.b2cBooking.updateMany({
            where: { id: { in: bookingIds } },
            data: { inspectionDate: schedule.date, inspectionTime: schedule.time },
          });
        }
      }

      const items = changing.map(toInspectionListItem);
      const entries: NotificationEntry[] = [];
      if (items.length === 1) {
        const [only] = items as [InspectionListItem];
        entries.push({
          userId: engineer.id,
          type: only.kind === 'REINSPECTION' ? 'REINSPECTION_ASSIGNED' : 'INSPECTION_ASSIGNED',
          title: only.kind === 'REINSPECTION' ? 'Re-inspection assigned' : 'New inspection assigned',
          body: `${only.code}: ${describe(only)}.`,
          entityType: 'inspection',
          entityId: only.id,
        });
      } else if (items.length > 1) {
        const first = items[0] as InspectionListItem;
        entries.push({
          userId: engineer.id,
          type: 'INSPECTION_ASSIGNED',
          title: `${items.length} inspections assigned`,
          body: `${first.b2b ? first.b2b.projectName : 'B2C bookings'}: ${items
            .slice(0, 6)
            .map((item) => item.code)
            .join(', ')}${items.length > 6 ? ` and ${items.length - 6} more` : ''}.`,
          entityType: first.b2b ? 'project' : undefined,
          entityId: first.b2b ? first.b2b.projectId : undefined,
        });
      }
      for (const item of items) {
        if (!item.engineer) continue;
        entries.push({
          userId: item.engineer.id,
          type: 'INSPECTION_UNASSIGNED',
          title: 'Inspection reassigned',
          body: `${item.code} (${describe(item)}) has been given to another engineer.`,
          entityType: 'inspection',
          entityId: item.id,
        });
      }
      await this.notifications.create(tx, entries);
      return changingIds;
    });

    await this.activity.record({
      actorId: user.id,
      action: 'inspection.assigned',
      entityType: 'inspection',
      entityId: ids.length === 1 ? (ids[0] as string) : null,
      metadata: {
        engineerId: engineer.id,
        count: ids.length,
        changed: changedIds.length,
        inspectionIds: ids.slice(0, 50),
        ...(schedule ? { date: input.date, time: input.time } : {}),
      },
      ip,
    });

    const rows = await this.prisma.inspection.findMany({ where: { id: { in: ids } }, select: inspectionListSelect });
    return { assigned: changedIds.length, inspections: rows.map(toInspectionListItem) };
  }

  /** Cancels an inspection that has not been completed. The engineer, if any, is released and told. */
  async cancel(user: RequestUser, id: string, ip: string | null, now = new Date()): Promise<InspectionDetail> {
    const changed = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM inspections WHERE id = ${id}::uuid FOR UPDATE`;
      const record = await tx.inspection.findFirst({
        where: { AND: [{ id }, inspectionScope(user)] },
        select: { ...inspectionListSelect, bookingId: true, parentInspectionId: true },
      });
      if (!record) throw AppException.notFound('Inspection not found');
      if (record.status === 'CANCELLED') return false;
      if (record.status === 'COMPLETED' || record.status === 'REINSPECTION_REQUIRED') {
        throw AppException.conflict('A completed inspection cannot be cancelled');
      }

      await tx.inspection.update({ where: { id }, data: { status: 'CANCELLED', cancelledAt: now } });
      await tx.inspectionAssignment.updateMany({ where: { inspectionId: id, unassignedAt: null }, data: { unassignedAt: now } });
      if (record.kind === 'REINSPECTION') {
        // Cancelling a re-inspection withdraws the request: the inspection it follows is Completed again.
        // The booking, if any, stays as it is.
        if (record.parentInspectionId) {
          await tx.inspection.updateMany({
            where: { id: record.parentInspectionId, status: 'REINSPECTION_REQUIRED' },
            data: { status: 'COMPLETED' },
          });
        }
      } else if (record.bookingId) {
        await tx.b2cBooking.update({ where: { id: record.bookingId }, data: { status: 'CANCELLED' } });
      }
      const item = toInspectionListItem(record);
      if (item.engineer) {
        await this.notifications.create(tx, [
          {
            userId: item.engineer.id,
            type: 'INSPECTION_CANCELLED',
            title: 'Inspection cancelled',
            body: `${item.code} (${describe(item)}) has been cancelled.`,
            entityType: 'inspection',
            entityId: id,
          },
        ]);
      }
      return true;
    });

    if (changed) {
      await this.activity.record({ actorId: user.id, action: 'inspection.cancelled', entityType: 'inspection', entityId: id, ip });
    }
    return this.get(user, id);
  }

  /**
   * Asks for a completed inspection to be checked again. A new inspection is created for the
   * same home, linked to this one; this one is marked Re-inspection required until the new
   * one is completed or cancelled. Nothing else in this inspection changes.
   */
  async requestReinspection(user: RequestUser, id: string, note: string, ip: string | null): Promise<InspectionDetail> {
    const created = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM inspections WHERE id = ${id}::uuid FOR UPDATE`;
      const record = await tx.inspection.findFirst({
        where: { AND: [{ id }, inspectionScope(user)] },
        select: {
          id: true,
          code: true,
          source: true,
          status: true,
          unitId: true,
          bookingId: true,
          unit: { select: { project: { select: { admins: { select: { userId: true } } } } } },
          booking: { select: { assignedAdminId: true } },
          assignments: { where: { unassignedAt: null }, select: { engineerId: true } },
        },
      });
      if (!record) throw AppException.notFound('Inspection not found');
      if (record.status === 'REINSPECTION_REQUIRED') {
        throw AppException.conflict('A re-inspection has already been requested for this inspection.');
      }
      if (record.status !== 'COMPLETED') {
        throw AppException.conflict('A re-inspection can be requested once the inspection is completed.');
      }
      // Every inspection of the same home, to number the new one and to make sure this is the latest.
      const chain = await tx.inspection.findMany({
        where: record.unitId ? { unitId: record.unitId } : { bookingId: record.bookingId },
        select: { id: true, code: true, kind: true, sequenceNo: true, status: true },
        orderBy: { sequenceNo: 'asc' },
      });
      const later = chain.find((item) => item.sequenceNo > (chain.find((own) => own.id === id)?.sequenceNo ?? 0) && item.status !== 'CANCELLED');
      if (later) {
        throw AppException.conflict(`This home was inspected again as ${later.code}. Request the re-inspection there.`);
      }
      const first = chain.find((item) => item.kind === 'INITIAL') ?? chain[0];
      const sequenceNo = chain.reduce((max, item) => Math.max(max, item.sequenceNo), 0) + 1;
      const inspection = await tx.inspection.create({
        data: {
          code: `${first?.code ?? record.code}-R${sequenceNo - 1}`,
          source: record.source,
          kind: 'REINSPECTION',
          unitId: record.unitId,
          bookingId: record.bookingId,
          parentInspectionId: id,
          sequenceNo,
          requestNote: note,
          createdById: user.id,
        },
        select: { id: true, code: true },
      });
      await tx.inspection.update({ where: { id }, data: { status: 'REINSPECTION_REQUIRED' } });
      // The office people responsible for this home and the engineer who inspected it, except whoever asked.
      const interested = new Set<string>([
        ...(record.unit?.project.admins.map((admin) => admin.userId) ?? []),
        ...(record.booking?.assignedAdminId ? [record.booking.assignedAdminId] : []),
        ...record.assignments.map((assignment) => assignment.engineerId),
      ]);
      interested.delete(user.id);
      await this.notifications.create(
        tx,
        [...interested].map(
          (userId): NotificationEntry => ({
            userId,
            type: 'REINSPECTION_REQUIRED',
            title: 'Re-inspection required',
            body: `${record.code} needs a re-inspection (${inspection.code}): ${note}`.slice(0, 400),
            entityType: 'inspection',
            entityId: inspection.id,
          }),
        ),
      );
      return inspection;
    });

    await this.activity.record({
      actorId: user.id,
      action: 'inspection.reinspection_requested',
      entityType: 'inspection',
      entityId: id,
      metadata: { reinspectionId: created.id, code: created.code },
      ip,
    });
    return this.get(user, created.id);
  }

  /** Brings a cancelled inspection back as not assigned. */
  async restore(user: RequestUser, id: string, ip: string | null): Promise<InspectionDetail> {
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM inspections WHERE id = ${id}::uuid FOR UPDATE`;
      const record = await tx.inspection.findFirst({
        where: { AND: [{ id }, inspectionScope(user)] },
        select: { status: true, bookingId: true, kind: true },
      });
      if (!record) throw AppException.notFound('Inspection not found');
      if (record.status !== 'CANCELLED') throw AppException.conflict('Only a cancelled inspection can be restored');
      if (record.kind === 'REINSPECTION') {
        throw AppException.conflict('A cancelled re-inspection cannot be restored. Request a new re-inspection instead.');
      }

      await tx.inspection.update({ where: { id }, data: { status: 'NOT_ASSIGNED', cancelledAt: null } });
      if (record.bookingId) {
        await tx.b2cBooking.update({ where: { id: record.bookingId }, data: { status: 'ACTIVE' } });
      }
    });

    await this.activity.record({ actorId: user.id, action: 'inspection.restored', entityType: 'inspection', entityId: id, ip });
    return this.get(user, id);
  }

  /** Inspection dates are whole days in the business timezone, both ends included. */
  private dateWindow(from?: string, to?: string): Prisma.DateTimeNullableFilter {
    const timezone = this.config.timezone;
    try {
      const window: Prisma.DateTimeNullableFilter = {};
      if (from) window.gte = startOfDayIn(parseIsoDate(from), timezone);
      if (to) window.lt = startOfDayIn(addDays(parseIsoDate(to), 1), timezone);
      return window;
    } catch (error) {
      if (error instanceof RangeError) throw AppException.validation([{ path: 'from', message: error.message }]);
      throw error;
    }
  }

  /** Turns the optional date and time of an assignment into what gets stored. */
  private resolveSchedule(
    date: string | undefined,
    time: string | undefined,
    now: Date,
  ): { instant: Date; date: Date; time: string } | null {
    if (!date || !time) return null;
    let instant: Date;
    try {
      instant = zonedTimeToInstant(date, time, this.config.timezone);
    } catch (error) {
      if (error instanceof RangeError) throw AppException.validation([{ path: 'date', message: error.message }]);
      throw error;
    }
    if (date < todayIsoIn(now, this.config.timezone)) {
      throw AppException.validation([{ path: 'date', message: 'Choose today or a later date' }]);
    }
    return { instant, date: new Date(`${date}T00:00:00.000Z`), time };
  }
}
