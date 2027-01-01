import { Global, Module } from '@nestjs/common';
import { AppConfig } from '../../config/app-config.js';
import { createMailProvider, MailProvider } from './mail.provider.js';
import { MessageWorker } from './message-worker.js';
import { MessagingService } from './messaging.service.js';
import { createSmsProvider, SmsProvider } from './sms.provider.js';

@Global()
@Module({
  providers: [
    { provide: MailProvider, inject: [AppConfig], useFactory: (config: AppConfig) => createMailProvider(config) },
    { provide: SmsProvider, useFactory: () => createSmsProvider() },
    MessagingService,
    MessageWorker,
  ],
  exports: [MailProvider, SmsProvider, MessagingService, MessageWorker],
})
export class MessagingModule {}
