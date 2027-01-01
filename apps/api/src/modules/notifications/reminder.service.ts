import { Inject, Injectable, Logger, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common';
import { addDays, calendarDateIn, startOfDayIn } from '../../common/utils/date-range.js';
import { AppConfig } from '../../config/app-config.js';
import { PrismaService } from '../../infra/prisma/prisma.service.js';
import { placeOf } from '../messaging/messaging.service.js';
import { SettingsService } from '../settings/settings.service.js';
import { NotificationsService } from './notifications.service.js';

const CHECK_EVERY_MS = 60_000;

/**
 * Reminds each engineer, on the morning of the day, of the inspections they have that day.
 * The time comes from Settings. A reminder is written once per inspection and day, so several
 * copies of the API, or a restart, never send it twice; and if the API was down at the set
 * time, the reminders go out when it is back, as long as it is still the same day.
 */
@Injectable()
export class ReminderService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger('ReminderService');
  private timer: NodeJS.Timeout | null = null;

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AppConfig) private readonly config: AppConfig,
    @Inject(SettingsService) private readonly settings: SettingsService,
    @Inject(NotificationsService) private readonly notifications: NotificationsService,
  ) {}

  onApplicationBootstrap(): void {
    if (!this.config.reminderWorker || this.config.nodeEnv === 'test') return;
    const tick = () => void this.run().catch((error: unknown) => this.logger.error(`Reminders failed: ${(error as Error).message}`));
    this.timer = setInterval(tick, CHECK_EVERY_MS);
    this.timer.unref();
    tick();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /** Sends today's reminders that are due and not sent yet. Returns how many were written. */
  async run(now = new Date()): Promise<number> {
    const settings = await this.settings.get();
    if (!settings.remindersEnabled) return 0;
    const timezone = this.config.timezone;
    const today = calendarDateIn(now, timezone);
    const dayStart = startOfDayIn(today, timezone);
    const dayEnd = startOfDayIn(addDays(today, 1), timezone);
    const [hours, minutes] = settings.reminderTime.split(':').map(Number) as [number, number];
    const due = new Date(dayStart.getTime() + (hours * 60 + minutes) * 60_000);
    if (now < due) return 0;

    // Not started yet, planned for today, and given to the engineer before the reminder time:
    // someone assigned later in the day has just been told by the assignment itself.
    const inspections = await this.prisma.inspection.findMany({
      where: {
        status: 'ASSIGNED',
        scheduledAt: { gte: dayStart, lt: dayEnd },
        assignments: { some: { unassignedAt: null, assignedAt: { lt: due } } },
      },
      select: {
        id: true,
        code: true,
        kind: true,
        scheduledAt: true,
        assignments: { where: { unassignedAt: null }, take: 1, select: { engineerId: true } },
        unit: { select: { unitNumber: true, project: { select: { name: true } }, floor: { select: { tower: { select: { name: true } } } } } },
        booking: { select: { unitNumber: true, projectName: true, locality: true, city: true, customer: { select: { name: true, email: true } } } },
      },
    });
    const dayKey = `${today.year}-${String(today.month).padStart(2, '0')}-${String(today.day).padStart(2, '0')}`;
    const time = new Intl.DateTimeFormat('en-IN', { timeZone: timezone, hour: 'numeric', minute: '2-digit', hour12: true });
    let written = 0;
    for (const inspection of inspections) {
      const engineerId = inspection.assignments[0]?.engineerId;
      if (!engineerId || !inspection.scheduledAt) continue;
      const created = await this.prisma.$transaction((tx) =>
        this.notifications.createOnce(
          tx,
          {
            userId: engineerId,
            type: 'INSPECTION_REMINDER',
            title: inspection.kind === 'REINSPECTION' ? 'Re-inspection today' : 'Inspection today',
            body: `${inspection.code} is planned for today at ${time.format(inspection.scheduledAt as Date)}: ${placeOf(inspection)}.`,
            entityType: 'inspection',
            entityId: inspection.id,
          },
          `reminder:${inspection.id}:${dayKey}`,
        ),
      );
      if (created) written += 1;
    }
    if (written > 0) this.logger.log(`Sent ${written} inspection ${written === 1 ? 'reminder' : 'reminders'} for ${dayKey}`);
    return written;
  }
}
