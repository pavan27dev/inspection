import { Body, Controller, HttpCode, Inject, Param, Post, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { aiDecisionSchema, type AiDecisionRequest, type AiDecisionResult, type AiSuggestionView } from '@hi/contracts';
import { CurrentUser, Roles } from '../../common/decorators/auth.decorators.js';
import { UuidParamPipe } from '../../common/pipes/uuid-param.pipe.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import type { AppRequest, RequestUser } from '../../common/request.types.js';
import { AiService } from './ai.service.js';

const id = () => new UuidParamPipe();
/** Each request costs money at the provider, so the pace is limited, like sign-in attempts, per address. */
const PER_MINUTE = Number(process.env.AI_REQUESTS_PER_MINUTE ?? 10);

/** AI suggestions. Only the engineer an inspection is assigned to can ask for one or decide on one. */
@ApiTags('AI suggestions')
@ApiBearerAuth()
@Roles('ENGINEER')
@Controller()
export class AiController {
  constructor(@Inject(AiService) private readonly ai: AiService) {}

  @Post('inspection-photos/:id/suggestion')
  @HttpCode(200)
  @Throttle({ default: { limit: PER_MINUTE, ttl: 60_000 } })
  @ApiOperation({ summary: 'Ask the AI what a photo shows for its question. Nothing is answered by this.' })
  suggest(@Param('id', id()) photoId: string, @CurrentUser() user: RequestUser): Promise<AiSuggestionView> {
    return this.ai.suggest(user, photoId);
  }

  @Post('ai-suggestions/:id/decision')
  @HttpCode(200)
  @ApiOperation({ summary: 'Accept, edit or reject a suggestion. Accepting or editing saves the answer.' })
  decide(
    @Param('id', id()) suggestionId: string,
    @Body(new ZodValidationPipe(aiDecisionSchema)) body: AiDecisionRequest,
    @CurrentUser() user: RequestUser,
    @Req() request: AppRequest,
  ): Promise<AiDecisionResult> {
    return this.ai.decide(user, suggestionId, body, request.ip ?? null);
  }
}
