import { Inject, Injectable } from '@nestjs/common';
import type { ChannelState, MessageStatus, ReportDelivery, ReportDeliveryList, RoleKey, SendReportRequest } from '@hi/contracts';
import { inspectionScope } from '../../common/access/scope.js';
import { AppException } from '../../common/app.exception.js';
import type { RequestUser } from '../../common/request.types.js';
import { AppConfig } from '../../config/app-config.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../infra/prisma/prisma.service.js';
import { ActivityLogService } from '../audit/activity-log.service.js';
import type { NotificationEntry } from '../notifications/notifications.service.js';
import { SettingsService } from '../settings/settings.service.js';
import { MailProvider } from './mail.provider.js';
import { linkFor, notificationEmailText, reportEmailText, smsText, textToHtml } from './message-text.js';
import { SmsProvider } from './sms.provider.js';

const NOT_CONNECTED = 'Email is not set up yet. Ask your administrator to connect an email service in the server settings.';
/** A customer is only ever sent a report the office has approved. */
const APPROVED: readonly string[] = ['COMPLETED', 'REINSPECTION_REQUIRED'];

const placeSelect = {
  unit: { select: { unitNumber: true, project: { select: { name: true } }, floor: { select: { tower: { select: { name: true } } } } } },
  booking: {
    select: { unitNumber: true, projectName: true, locality: true, city: true, customer: { select: { name: true, email: true } } },
  },
} satisfies Prisma.InspectionSelect;

type PlaceRecord = Prisma.InspectionGetPayload<{ select: typeof placeSelect }>;

/** The home an inspection is about, in one line. */
export function placeOf(record: PlaceRecord): string {
  if (record.unit) return `${record.unit.project.name}, ${record.unit.floor.tower.name}, unit ${record.unit.unitNumber}`;
  const booking = record.booking;
  if (!booking) return 'your home';
  return [booking.unitNumber, booking.projectName, booking.locality, booking.city].filter(Boolean).join(', ');
}

/** Queues emails and SMS messages. The worker sends them; nothing here waits for an outside service. */
@Injectable()
export class MessagingService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AppConfig) private readonly config: AppConfig,
    @Inject(SettingsService) private readonly settings: SettingsService,
    @Inject(MailProvider) private readonly mail: MailProvider,
    @Inject(SmsProvider) private readonly sms: SmsProvider,
    @Inject(ActivityLogService) private readonly activity: ActivityLogService,
  ) {}

  emailState(): ChannelState {
    return { connected: this.mail.unavailableReason === null, reason: this.mail.unavailableReason, sender: this.mail.sender };
  }

  smsState(): ChannelState {
    return { connected: this.sms.unavailableReason === null, reason: this.sms.unavailableReason, sender: this.sms.sender };
  }

  /**
   * Queues a copy of each in-app notification by email and SMS, for the channels that are
   * connected and switched on. Written in the caller's transaction, like the notifications
   * themselves, so a message exists only if the change it reports does.
   */
  async queueForNotifications(tx: Prisma.TransactionClient, entries: NotificationEntry[]): Promise<void> {
    const mailReady = this.mail.unavailableReason === null;
    const smsReady = this.sms.unavailableReason === null;
    if (entries.length === 0 || (!mailReady && !smsReady)) return;
    const settings = await this.settings.get();
    const byEmail = mailReady && settings.emailNotifications;
    const bySms = smsReady && settings.smsNotifications;
    if (!byEmail && !bySms) return;

    const users = await tx.user.findMany({
      where: { id: { in: [...new Set(entries.map((entry) => entry.userId))] }, status: { not: 'DEACTIVATED' } },
      select: { id: true, name: true, email: true, phone: true, role: { select: { key: true } } },
    });
    const byId = new Map(users.map((user) => [user.id, user]));
    const rows: Prisma.OutboundMessageCreateManyInput[] = [];
    for (const entry of entries) {
      const user = byId.get(entry.userId);
      if (!user) continue;
      const inspectionId = entry.entityType === 'inspection' ? (entry.entityId ?? null) : null;
      if (byEmail) {
        const link = linkFor(this.config.webPublicUrl, user.role.key as RoleKey, entry.entityType, entry.entityId);
        rows.push({
          channel: 'EMAIL',
          kind: 'NOTIFICATION',
          toAddress: user.email,
          subject: entry.title,
          body: notificationEmailText(user.name, entry.body, link, settings),
          inspectionId,
        });
      }
      if (bySms && user.phone) {
        rows.push({ channel: 'SMS', kind: 'NOTIFICATION', toAddress: user.phone, body: smsText(entry.title, entry.body, settings), inspectionId });
      }
    }
    if (rows.length > 0) await tx.outboundMessage.createMany({ data: rows });
  }

  /** Emails the newest report of an approved inspection, as an attachment. */
  async sendReport(user: RequestUser, inspectionId: string, input: SendReportRequest, ip: string | null): Promise<ReportDeliveryList> {
    if (this.mail.unavailableReason !== null) throw AppException.unavailable(NOT_CONNECTED);
    const inspection = await this.prisma.inspection.findFirst({
      where: { AND: [{ id: inspectionId }, inspectionScope(user)] },
      select: { id: true, code: true, status: true, ...placeSelect },
    });
    if (!inspection) throw AppException.notFound('Inspection not found');
    if (!APPROVED.includes(inspection.status)) {
      throw AppException.conflict('Approve the inspection first. Only the report of an approved inspection can be sent.');
    }
    const report = await this.prisma.inspectionReport.findFirst({
      where: { inspectionId, status: 'READY' },
      orderBy: { versionNo: 'desc' },
      select: { id: true, versionNo: true, pdfSizeBytes: true },
    });
    if (!report) throw AppException.conflict('There is no finished report to send yet. Create the report first.');
    // What the report itself says: one printed before the approval reads "Not yet reviewed" and must not go to a customer.
    const [printed] = await this.prisma.$queryRaw<Array<{ approvedAt: string | null }>>`
      SELECT score_snapshot -> 'inspection' ->> 'completedAt' AS "approvedAt" FROM inspection_reports WHERE id = ${report.id}::uuid
    `;
    if (!printed?.approvedAt) {
      throw AppException.conflict('The newest report was created before the inspection was approved. Create a new version, then send it.');
    }
    if ((report.pdfSizeBytes ?? 0) > this.config.mailMaxAttachmentBytes) {
      const megabytes = Math.ceil((report.pdfSizeBytes ?? 0) / 1_048_576);
      throw AppException.conflict(
        `The report is ${megabytes} MB, which is larger than email allows (${Math.round(this.config.mailMaxAttachmentBytes / 1_048_576)} MB). Download it and share it another way.`,
      );
    }

    const settings = await this.settings.get();
    const customer = inspection.booking?.customer;
    const recipientName = customer?.email && customer.email.toLowerCase() === input.to.toLowerCase() ? customer.name : null;
    const place = placeOf(inspection);
    await this.prisma.outboundMessage.create({
      data: {
        channel: 'EMAIL',
        kind: 'REPORT',
        toAddress: input.to,
        subject: `Home inspection report: ${place}`,
        body: reportEmailText(recipientName, place, input.message, settings),
        reportId: report.id,
        inspectionId,
        createdById: user.id,
      },
    });
    await this.activity.record({
      actorId: user.id,
      action: 'report.emailed',
      entityType: 'inspection',
      entityId: inspectionId,
      metadata: { to: input.to, versionNo: report.versionNo },
      ip,
    });
    return this.deliveries(user, inspectionId);
  }

  /** Who the inspection's reports were emailed to, newest first. */
  async deliveries(user: RequestUser, inspectionId: string): Promise<ReportDeliveryList> {
    const inspection = await this.prisma.inspection.findFirst({
      where: { AND: [{ id: inspectionId }, inspectionScope(user)] },
      select: { booking: { select: { customer: { select: { email: true } } } } },
    });
    if (!inspection) throw AppException.notFound('Inspection not found');
    const rows = await this.prisma.outboundMessage.findMany({
      where: { inspectionId, kind: 'REPORT' },
      orderBy: { createdAt: 'desc' },
      take: 20,
      select: {
        id: true,
        toAddress: true,
        status: true,
        createdAt: true,
        sentAt: true,
        report: { select: { versionNo: true } },
        createdBy: { select: { name: true } },
      },
    });
    return {
      emailConnected: this.mail.unavailableReason === null,
      suggestedTo: inspection.booking?.customer.email ?? null,
      deliveries: rows.map(
        (row): ReportDelivery => ({
          id: row.id,
          to: row.toAddress,
          versionNo: row.report?.versionNo ?? null,
          status: row.status as MessageStatus,
          sentBy: row.createdBy?.name ?? null,
          requestedAt: row.createdAt.toISOString(),
          sentAt: row.sentAt?.toISOString() ?? null,
          error: row.status === 'FAILED' ? 'The email could not be sent. Check the address and try again.' : null,
        }),
      ),
    };
  }

  /** Sends one email straight away, so the person setting the service up sees at once whether it works. */
  async sendTest(user: RequestUser, to: string): Promise<void> {
    if (this.mail.unavailableReason !== null) throw AppException.unavailable(NOT_CONNECTED);
    const settings = await this.settings.get();
    const text = `Hello ${user.name},\n\nThis is a test message from ${settings.companyName}. If you are reading it, email is working.`;
    try {
      await this.mail.send({ to, subject: `Test email from ${settings.companyName}`, text, html: textToHtml(text) });
    } catch (error) {
      throw AppException.unavailable(`The email service did not accept the message: ${(error as Error).message.slice(0, 200)}`);
    }
    await this.prisma.outboundMessage.create({
      data: { channel: 'EMAIL', kind: 'TEST', toAddress: to, subject: 'Test email', body: text, status: 'SENT', attempts: 1, sentAt: new Date(), createdById: user.id },
    });
  }
}
