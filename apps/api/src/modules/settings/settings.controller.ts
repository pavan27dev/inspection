import { Body, Controller, Get, HttpCode, Inject, Post, Put, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { appSettingsSchema, testEmailSchema, type AppSettings, type SettingsView, type TestEmailRequest } from '@hi/contracts';
import { CurrentUser, Roles } from '../../common/decorators/auth.decorators.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import type { AppRequest, RequestUser } from '../../common/request.types.js';
import { AppConfig } from '../../config/app-config.js';
import { MessagingService } from '../messaging/messaging.service.js';
import { SettingsService } from './settings.service.js';

@ApiTags('Settings')
@ApiBearerAuth()
@Roles('SUPER_ADMIN')
@Controller('settings')
export class SettingsController {
  constructor(
    @Inject(SettingsService) private readonly settings: SettingsService,
    @Inject(MessagingService) private readonly messaging: MessagingService,
    @Inject(AppConfig) private readonly config: AppConfig,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Application settings, and whether email and SMS are connected' })
  async get(): Promise<SettingsView> {
    const { settings, updatedAt, updatedBy } = await this.settings.read();
    return {
      settings,
      timezone: this.config.timezone,
      email: this.messaging.emailState(),
      sms: this.messaging.smsState(),
      updatedAt: updatedAt?.toISOString() ?? null,
      updatedBy,
    };
  }

  @Put()
  @ApiOperation({ summary: 'Save the application settings' })
  async save(
    @Body(new ZodValidationPipe(appSettingsSchema)) body: AppSettings,
    @CurrentUser() user: RequestUser,
    @Req() request: AppRequest,
  ): Promise<SettingsView> {
    await this.settings.save(user, body, request.ip ?? null);
    return this.get();
  }

  @Post('test-email')
  @HttpCode(204)
  @ApiOperation({ summary: 'Send one test email now, to check the email service' })
  async testEmail(@Body(new ZodValidationPipe(testEmailSchema)) body: TestEmailRequest, @CurrentUser() user: RequestUser): Promise<void> {
    await this.messaging.sendTest(user, body.to);
  }
}
