export interface SmsMessage {
  /** E.164, for example +919876543210. */
  to: string;
  text: string;
}

/**
 * Whatever sends the SMS messages. No service is connected yet, so the only implementation is
 * the one that sends nothing. To connect one (MSG91, Twilio, Fast2SMS ...), add a class that
 * extends this, return it from createSmsProvider, and add its name to SMS_PROVIDER in the
 * configuration. Nothing else in the API changes: messages are already queued per channel.
 */
export abstract class SmsProvider {
  abstract readonly unavailableReason: string | null;
  abstract readonly sender: string | null;
  abstract send(message: SmsMessage): Promise<void>;
}

export class NoSmsProvider extends SmsProvider {
  readonly unavailableReason = 'No SMS service is connected yet.';
  readonly sender = null;
  send(): Promise<void> {
    return Promise.reject(new Error(this.unavailableReason));
  }
}

export function createSmsProvider(): SmsProvider {
  return new NoSmsProvider();
}
