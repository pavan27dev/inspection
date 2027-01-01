import { Inject, Injectable } from '@nestjs/common';
import type { ListNotificationsQuery, NotificationItem, NotificationList, NotificationType } from '@hi/contracts';
import { AppException } from '../../common/app.exception.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../infra/prisma/prisma.service.js';
import { MessagingService } from '../messaging/messaging.service.js';

export interface NotificationEntry {
  userId: string;
  type: NotificationType;
  title: string;
  body: string;
  entityType?: string;
  entityId?: string;
}

/**
 * In-app notifications. Each one is also queued as an email and an SMS for the channels
 * that are connected and switched on; the message worker sends those afterwards.
 */
@Injectable()
export class NotificationsService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(MessagingService) private readonly messaging: MessagingService,
  ) {}

  /** Writes notifications inside the caller's transaction so they exist only if the change does. */
  async create(tx: Prisma.TransactionClient, entries: NotificationEntry[]): Promise<void> {
    if (entries.length === 0) return;
    await tx.notification.createMany({
      data: entries.map((entry) => ({
        userId: entry.userId,
        type: entry.type,
        title: entry.title,
        body: entry.body,
        entityType: entry.entityType ?? null,
        entityId: entry.entityId ?? null,
      })),
    });
    await this.messaging.queueForNotifications(tx, entries);
  }

  /**
   * Writes a notification that must exist only once, whoever tries and however often:
   * `dedupeKey` names the occasion. Returns false when it was already there.
   */
  async createOnce(tx: Prisma.TransactionClient, entry: NotificationEntry, dedupeKey: string): Promise<boolean> {
    const inserted = await tx.$queryRaw<Array<{ id: string }>>`
      INSERT INTO notifications (user_id, type, title, body, entity_type, entity_id, dedupe_key)
      VALUES (${entry.userId}::uuid, ${entry.type}, ${entry.title}, ${entry.body}, ${entry.entityType ?? null}, ${entry.entityId ?? null}, ${dedupeKey})
      ON CONFLICT (dedupe_key) DO NOTHING
      RETURNING id
    `;
    if (inserted.length === 0) return false;
    await this.messaging.queueForNotifications(tx, [entry]);
    return true;
  }

  async list(userId: string, query: ListNotificationsQuery): Promise<NotificationList> {
    const [rows, unreadCount] = await Promise.all([
      this.prisma.notification.findMany({
        where: { userId, ...(query.unread ? { readAt: null } : {}) },
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        take: query.limit,
      }),
      this.prisma.notification.count({ where: { userId, readAt: null } }),
    ]);
    return {
      data: rows.map(
        (row): NotificationItem => ({
          id: row.id,
          type: row.type as NotificationType,
          title: row.title,
          body: row.body,
          entityType: row.entityType,
          entityId: row.entityId,
          readAt: row.readAt?.toISOString() ?? null,
          createdAt: row.createdAt.toISOString(),
        }),
      ),
      unreadCount,
    };
  }

  /** Marks one of the caller's own notifications as read. */
  async markRead(userId: string, id: string): Promise<void> {
    const result = await this.prisma.notification.updateMany({
      where: { id, userId, readAt: null },
      data: { readAt: new Date() },
    });
    if (result.count === 0) {
      const exists = await this.prisma.notification.count({ where: { id, userId } });
      if (exists === 0) throw AppException.notFound('Notification not found');
    }
  }

  async markAllRead(userId: string): Promise<void> {
    await this.prisma.notification.updateMany({ where: { userId, readAt: null }, data: { readAt: new Date() } });
  }
}
