import { Inject, Injectable, Logger, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common';
import { AppConfig } from '../../config/app-config.js';
import { PrismaService } from '../../infra/prisma/prisma.service.js';
import { StorageService } from '../../infra/storage/storage.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { MailProvider, type MailAttachment } from './mail.provider.js';
import { textToHtml } from './message-text.js';
import { SmsProvider } from './sms.provider.js';

/** A message is tried this many times before it is marked as failed. */
export const MAX_MESSAGE_ATTEMPTS = 3;
const POLL_MS = 5_000;
/** A message "being sent" for longer than this was interrupted and is picked up again. */
const STALE_AFTER_MS = 10 * 60_000;
/** The wait before the second and third try grows by this much each time. */
const RETRY_STEP_SECONDS = 60;

/**
 * Sends the queued emails and SMS messages. The outbound_messages table is the queue, worked
 * the same way as reports: rows are claimed one at a time with SKIP LOCKED, so several copies
 * of the API never send the same message twice. Set MESSAGE_WORKER=off on copies that should not send.
 */
@Injectable()
export class MessageWorker implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger('MessageWorker');
  private timer: NodeJS.Timeout | null = null;
  private draining: Promise<void> | null = null;
  private stopped = false;
  /** Tests shorten the wait between tries. */
  retryStepSeconds = RETRY_STEP_SECONDS;

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AppConfig) private readonly config: AppConfig,
    @Inject(StorageService) private readonly storage: StorageService,
    @Inject(MailProvider) private readonly mail: MailProvider,
    @Inject(SmsProvider) private readonly sms: SmsProvider,
    @Inject(NotificationsService) private readonly notifications: NotificationsService,
  ) {}

  private get channels(): string[] {
    return [
      ...(this.mail.unavailableReason === null ? ['EMAIL'] : []),
      ...(this.sms.unavailableReason === null ? ['SMS'] : []),
    ];
  }

  get enabled(): boolean {
    return this.config.messageWorker && this.channels.length > 0;
  }

  onApplicationBootstrap(): void {
    if (!this.enabled || this.config.nodeEnv === 'test') return;
    this.timer = setInterval(() => void this.drain(), POLL_MS);
    this.timer.unref();
  }

  async onModuleDestroy(): Promise<void> {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    await this.draining?.catch(() => undefined);
    await this.mail.close();
  }

  /** Works through everything that is due. Calls that arrive while it runs wait for the same pass. */
  drain(): Promise<void> {
    if (!this.enabled || this.stopped) return Promise.resolve();
    this.draining ??= this.run()
      .catch((error: unknown) => this.logger.error(`Message queue stopped: ${(error as Error).message}`))
      .finally(() => {
        this.draining = null;
      });
    return this.draining;
  }

  private async run(): Promise<void> {
    const before = new Date(Date.now() - STALE_AFTER_MS);
    await this.prisma.outboundMessage.updateMany({
      where: { status: 'SENDING', updatedAt: { lt: before }, attempts: { lt: MAX_MESSAGE_ATTEMPTS } },
      data: { status: 'QUEUED' },
    });
    await this.prisma.outboundMessage.updateMany({
      where: { status: 'SENDING', updatedAt: { lt: before }, attempts: { gte: MAX_MESSAGE_ATTEMPTS } },
      data: { status: 'FAILED', error: 'Interrupted while being sent' },
    });
    while (!this.stopped) {
      const id = await this.claim();
      if (!id) return;
      await this.send(id);
    }
  }

  /** Takes the oldest message that is due: a new one, or one whose wait after a failed try is over. */
  private async claim(): Promise<string | null> {
    const rows = await this.prisma.$queryRaw<Array<{ id: string }>>`
      UPDATE outbound_messages SET status = 'SENDING', attempts = attempts + 1, updated_at = CURRENT_TIMESTAMP
      WHERE id = (
        SELECT id FROM outbound_messages
        WHERE status = 'QUEUED'
          AND channel::text = ANY(${this.channels})
          AND (attempts = 0 OR updated_at <= CURRENT_TIMESTAMP - make_interval(secs => attempts * ${this.retryStepSeconds}))
        ORDER BY created_at
        FOR UPDATE SKIP LOCKED
        LIMIT 1
      )
      RETURNING id
    `;
    return rows[0]?.id ?? null;
  }

  private async send(id: string): Promise<void> {
    const message = await this.prisma.outboundMessage.findUnique({
      where: { id },
      select: {
        id: true,
        channel: true,
        kind: true,
        toAddress: true,
        subject: true,
        body: true,
        attempts: true,
        inspectionId: true,
        createdById: true,
        report: { select: { versionNo: true, pdfKey: true, inspection: { select: { code: true } } } },
      },
    });
    if (!message) return;
    try {
      if (message.channel === 'SMS') {
        await this.sms.send({ to: message.toAddress, text: message.body });
      } else {
        const attachments: MailAttachment[] = [];
        if (message.kind === 'REPORT') {
          if (!message.report?.pdfKey) throw new Error('The report file is no longer available');
          attachments.push({
            filename: `${message.report.inspection.code}-inspection-report-v${message.report.versionNo}.pdf`,
            content: await this.storage.get(message.report.pdfKey),
            contentType: 'application/pdf',
          });
        }
        await this.mail.send({
          to: message.toAddress,
          subject: message.subject ?? 'Notification',
          text: message.body,
          html: textToHtml(message.body),
          attachments,
        });
      }
      await this.prisma.outboundMessage.update({ where: { id }, data: { status: 'SENT', sentAt: new Date(), error: null } });
    } catch (error) {
      const reason = (error as Error).message.slice(0, 500);
      const final = message.attempts >= MAX_MESSAGE_ATTEMPTS;
      this.logger.warn(`${message.channel} to ${message.toAddress} failed (attempt ${message.attempts} of ${MAX_MESSAGE_ATTEMPTS}): ${reason}`);
      await this.prisma.$transaction(async (tx) => {
        await tx.outboundMessage.update({ where: { id }, data: { status: final ? 'FAILED' : 'QUEUED', error: reason } });
        // Whoever pressed Send is told when a report did not reach its reader.
        if (final && message.kind === 'REPORT' && message.createdById && message.inspectionId) {
          await this.notifications.create(tx, [
            {
              userId: message.createdById,
              type: 'REPORT_EMAIL_FAILED',
              title: 'Report email could not be sent',
              body: `The report for ${message.report?.inspection.code ?? 'an inspection'} did not reach ${message.toAddress}. Check the address and send it again.`,
              entityType: 'inspection',
              entityId: message.inspectionId,
            },
          ]);
        }
      });
    }
  }
}
