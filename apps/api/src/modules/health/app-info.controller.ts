import { Controller, Get, Inject } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AppInfo } from '@hi/contracts';
import { AppConfig } from '../../config/app-config.js';
import { AiService } from '../ai/ai.service.js';

/** Settings the screens need to show dates and phone numbers the way the business does. */
@ApiTags('App')
@ApiBearerAuth()
@Controller('app-info')
export class AppInfoController {
  constructor(
    @Inject(AppConfig) private readonly config: AppConfig,
    @Inject(AiService) private readonly ai: AiService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Business timezone, default phone country code, and whether AI suggestions are switched on' })
  get(): AppInfo {
    return {
      timezone: this.config.timezone,
      defaultPhoneCountryCode: this.config.defaultPhoneCountryCode,
      aiSuggestions: this.ai.enabled,
    };
  }
}
