import { Module } from '@nestjs/common';
import { AppConfig } from '../../config/app-config.js';
import { InspectionWorkModule } from '../inspection-work/inspection-work.module.js';
import { AiController } from './ai.controller.js';
import { AiService } from './ai.service.js';
import { AnthropicVisionProvider, VisionProvider } from './vision.provider.js';

@Module({
  imports: [InspectionWorkModule],
  controllers: [AiController],
  providers: [
    AiService,
    {
      provide: VisionProvider,
      inject: [AppConfig],
      // No provider configured: suggestions are switched off and the screens do not offer them.
      useFactory: (config: AppConfig): VisionProvider | null => (config.ai ? new AnthropicVisionProvider(config.ai) : null),
    },
  ],
  exports: [AiService],
})
export class AiModule {}
