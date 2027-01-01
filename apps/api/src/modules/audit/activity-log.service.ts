import { Inject, Injectable, Logger } from '@nestjs/common';
import type { ActivityItem, ListActivityQuery, Paginated, RoleKey } from '@hi/contracts';
import { addDays, startOfDayIn } from '../../common/utils/date-range.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../infra/prisma/prisma.service.js';
import { activityDetails, activitySummary } from './activity-labels.js';

export interface ActivityEntry {
  actorId?: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  projectId?: string | null;
  metadata?: Prisma.InputJsonValue;
  ip?: string | null;
}

@Injectable()
export class ActivityLogService {
  private readonly logger = new Logger(ActivityLogService.name);

  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  /** Writes an activity entry. A failed write is logged and never breaks the user's request. */
  async record(entry: ActivityEntry): Promise<void> {
    try {
      await this.prisma.activityLog.create({
        data: {
          actorId: entry.actorId ?? null,
          action: entry.action,
          entityType: entry.entityType,
          entityId: entry.entityId ?? null,
          projectId: entry.projectId ?? null,
          metadata: entry.metadata,
          ip: entry.ip ?? null,
        },
      });
    } catch (error) {
      this.logger.error(`Could not record activity "${entry.action}"`, error instanceof Error ? error.stack : undefined);
    }
  }

  /** The activity log for the Super Admin's screen, newest first. */
  async list(query: ListActivityQuery, timezone: string): Promise<Paginated<ActivityItem>> {
    const day = (iso: string, offsetDays = 0) => {
      const [year, month, date] = iso.split('-').map(Number) as [number, number, number];
      return startOfDayIn(addDays({ year, month, day: date }, offsetDays), timezone);
    };
    const where: Prisma.ActivityLogWhereInput = {
      ...(query.area ? { action: { startsWith: `${query.area}.` } } : {}),
      ...(query.q
        ? { actor: { OR: [{ name: { contains: query.q, mode: 'insensitive' } }, { email: { contains: query.q, mode: 'insensitive' } }] } }
        : {}),
      ...(query.from || query.to
        ? { createdAt: { ...(query.from ? { gte: day(query.from) } : {}), ...(query.to ? { lt: day(query.to, 1) } : {}) } }
        : {}),
    };
    const [total, rows] = await Promise.all([
      this.prisma.activityLog.count({ where }),
      this.prisma.activityLog.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
        select: {
          id: true,
          createdAt: true,
          action: true,
          entityType: true,
          entityId: true,
          ip: true,
          metadata: true,
          actor: { select: { id: true, name: true, role: { select: { key: true } } } },
        },
      }),
    ]);
    return {
      data: rows.map(
        (row): ActivityItem => ({
          id: row.id,
          at: row.createdAt.toISOString(),
          action: row.action,
          summary: activitySummary(row.action),
          actor: row.actor ? { id: row.actor.id, name: row.actor.name, role: row.actor.role.key as RoleKey } : null,
          entityType: row.entityType,
          entityId: row.entityId,
          ip: row.ip,
          details: activityDetails(row.metadata),
        }),
      ),
      meta: { page: query.page, limit: query.limit, total, totalPages: Math.max(1, Math.ceil(total / query.limit)) },
    };
  }
}
