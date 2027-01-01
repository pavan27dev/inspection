import { Inject, Injectable } from '@nestjs/common';
import { appSettingsSchema, type AppSettings } from '@hi/contracts';
import type { RequestUser } from '../../common/request.types.js';
import { AppConfig } from '../../config/app-config.js';
import { PrismaService } from '../../infra/prisma/prisma.service.js';
import { ActivityLogService } from '../audit/activity-log.service.js';

const KEY = 'general';

/**
 * The settings a Super Admin changes from the Settings screen. They live in the database so a
 * change takes effect at once on every copy of the API. Passwords and keys of outside services
 * are never kept here: those stay in the server's environment.
 */
@Injectable()
export class SettingsService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AppConfig) private readonly config: AppConfig,
    @Inject(ActivityLogService) private readonly activity: ActivityLogService,
  ) {}

  /** What applies until someone saves the Settings screen for the first time. */
  defaults(): AppSettings {
    return {
      companyName: this.config.reports.companyName,
      contactEmail: null,
      contactPhone: null,
      website: null,
      reminderTime: '08:00',
      remindersEnabled: true,
      emailNotifications: true,
      smsNotifications: true,
    };
  }

  async get(): Promise<AppSettings> {
    return (await this.read()).settings;
  }

  async read(): Promise<{ settings: AppSettings; updatedAt: Date | null; updatedBy: string | null }> {
    const row = await this.prisma.appSetting.findUnique({
      where: { key: KEY },
      select: { value: true, updatedAt: true, updatedBy: { select: { name: true } } },
    });
    if (!row) return { settings: this.defaults(), updatedAt: null, updatedBy: null };
    // A setting added in a later release is missing from an older row: it takes its default.
    const parsed = appSettingsSchema.safeParse({ ...this.defaults(), ...(row.value as object) });
    return {
      settings: parsed.success ? parsed.data : this.defaults(),
      updatedAt: row.updatedAt,
      updatedBy: row.updatedBy?.name ?? null,
    };
  }

  async save(user: RequestUser, settings: AppSettings, ip: string | null): Promise<void> {
    const before = await this.get();
    await this.prisma.appSetting.upsert({
      where: { key: KEY },
      create: { key: KEY, value: settings, updatedById: user.id },
      update: { value: settings, updatedById: user.id },
    });
    const changed = (Object.keys(settings) as Array<keyof AppSettings>).filter((key) => before[key] !== settings[key]);
    await this.activity.record({
      actorId: user.id,
      action: 'settings.updated',
      entityType: 'settings',
      entityId: KEY,
      metadata: { changed },
      ip,
    });
  }
}
