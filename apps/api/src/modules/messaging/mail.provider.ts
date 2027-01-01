import nodemailer, { type Transporter } from 'nodemailer';
import type { AppConfig } from '../../config/app-config.js';

export interface MailAttachment {
  filename: string;
  content: Buffer;
  contentType: string;
}

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
  attachments?: MailAttachment[];
}

/**
 * Whatever sends the emails. The rest of the API only knows this class, so the service behind
 * it can change (another SMTP host today, a provider's own API later) without touching callers.
 */
export abstract class MailProvider {
  /** In plain words, why nothing can be sent. Null when the service is ready. */
  abstract readonly unavailableReason: string | null;
  /** The address messages come from. */
  abstract readonly sender: string | null;
  abstract send(message: MailMessage): Promise<void>;
  async close(): Promise<void> {}
}

/** Used until an email service is set up: nothing is sent and the screens say so. */
export class NoMailProvider extends MailProvider {
  readonly unavailableReason = 'No email service is connected yet.';
  readonly sender = null;
  send(): Promise<void> {
    return Promise.reject(new Error(this.unavailableReason));
  }
}

/** Sends through any SMTP server: Gmail, Zoho, Outlook, Amazon SES, SendGrid and others all offer one. */
export class SmtpMailProvider extends MailProvider {
  readonly unavailableReason = null;
  readonly sender: string;
  private readonly transporter: Transporter;

  constructor(mail: NonNullable<AppConfig['mail']>) {
    super();
    this.sender = mail.from;
    this.transporter = nodemailer.createTransport({
      host: mail.host,
      port: mail.port,
      secure: mail.secure,
      auth: mail.user ? { user: mail.user, pass: mail.password ?? '' } : undefined,
      connectionTimeout: 15_000,
      greetingTimeout: 15_000,
      socketTimeout: 60_000,
    });
  }

  async send(message: MailMessage): Promise<void> {
    await this.transporter.sendMail({
      from: this.sender,
      to: message.to,
      subject: message.subject,
      text: message.text,
      html: message.html,
      attachments: message.attachments,
    });
  }

  override async close(): Promise<void> {
    this.transporter.close();
  }
}

export function createMailProvider(config: AppConfig): MailProvider {
  return config.mail ? new SmtpMailProvider(config.mail) : new NoMailProvider();
}
