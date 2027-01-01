import { Body, Controller, Delete, Get, Header, Headers, HttpCode, Inject, Param, Post, Put, Req, StreamableFile } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  renameSpaceSchema,
  returnInspectionSchema,
  saveAnswersSchema,
  spaceInputSchema,
  startInspectionSchema,
  type ChecklistInfo,
  type ChecklistProgress,
  type PhotoView,
  type ReinspectionComparison,
  type ReturnInspectionRequest,
  type SaveAnswersRequest,
  type SaveAnswersResult,
  type SpaceDetail,
  type SpaceInput,
  type StartInspectionRequest,
} from '@hi/contracts';
import type { z } from 'zod';
import { CurrentUser, Roles } from '../../common/decorators/auth.decorators.js';
import { UuidParamPipe } from '../../common/pipes/uuid-param.pipe.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import type { AppRequest, RequestUser } from '../../common/request.types.js';
import { ChecklistService } from '../checklist/checklist.service.js';
import { InspectionWorkService } from './inspection-work.service.js';

const id = () => new UuidParamPipe();

/**
 * Carrying out and reviewing an inspection. Reading follows the usual scope. Only the
 * engineer the inspection is assigned to may start it, answer and submit; only a
 * Super Admin or the managing Admin may approve it or send it back.
 */
@ApiTags('Inspection checklist')
@ApiBearerAuth()
@Controller()
export class InspectionWorkController {
  constructor(
    @Inject(InspectionWorkService) private readonly work: InspectionWorkService,
    @Inject(ChecklistService) private readonly checklists: ChecklistService,
  ) {}

  @Get('checklists/current')
  @ApiOperation({ summary: 'The checklist in use: its templates and the default spaces' })
  current(): Promise<ChecklistInfo> {
    return this.checklists.info();
  }

  @Get('inspections/:id/checklist')
  @ApiOperation({ summary: 'Spaces, progress and ratings of one inspection' })
  progress(@Param('id', id()) inspectionId: string, @CurrentUser() user: RequestUser): Promise<ChecklistProgress> {
    return this.work.progress(user, inspectionId);
  }

  @Get('inspections/:id/comparison')
  @ApiOperation({ summary: 'A re-inspection beside the inspection it follows: what was fixed, what is still open, what is new' })
  comparison(@Param('id', id()) inspectionId: string, @CurrentUser() user: RequestUser): Promise<ReinspectionComparison> {
    return this.work.comparison(user, inspectionId);
  }

  @Post('inspections/:id/start')
  @HttpCode(200)
  @Roles('ENGINEER')
  @ApiOperation({ summary: 'Start an assigned inspection and create its spaces' })
  start(
    @Param('id', id()) inspectionId: string,
    @Body(new ZodValidationPipe(startInspectionSchema)) body: StartInspectionRequest,
    @CurrentUser() user: RequestUser,
    @Req() request: AppRequest,
  ): Promise<ChecklistProgress> {
    return this.work.start(user, inspectionId, body, request.ip ?? null);
  }

  @Post('inspections/:id/spaces')
  @Roles('ENGINEER')
  @ApiOperation({ summary: 'Add a space, for example another bedroom or a balcony' })
  addSpace(
    @Param('id', id()) inspectionId: string,
    @Body(new ZodValidationPipe(spaceInputSchema)) body: SpaceInput,
    @CurrentUser() user: RequestUser,
  ): Promise<ChecklistProgress> {
    return this.work.addSpace(user, inspectionId, body);
  }

  @Post('inspections/:id/submit')
  @HttpCode(200)
  @Roles('ENGINEER')
  @ApiOperation({ summary: 'Submit for review once every question is answered' })
  submit(@Param('id', id()) inspectionId: string, @CurrentUser() user: RequestUser, @Req() request: AppRequest): Promise<ChecklistProgress> {
    return this.work.submit(user, inspectionId, request.ip ?? null);
  }

  @Post('inspections/:id/approve')
  @HttpCode(200)
  @Roles('SUPER_ADMIN', 'ADMIN')
  @ApiOperation({ summary: 'Accept a submitted inspection and mark it completed' })
  approve(@Param('id', id()) inspectionId: string, @CurrentUser() user: RequestUser, @Req() request: AppRequest): Promise<ChecklistProgress> {
    return this.work.approve(user, inspectionId, request.ip ?? null);
  }

  @Post('inspections/:id/return')
  @HttpCode(200)
  @Roles('SUPER_ADMIN', 'ADMIN')
  @ApiOperation({ summary: 'Send a submitted inspection back to the engineer with a note' })
  returnForCorrection(
    @Param('id', id()) inspectionId: string,
    @Body(new ZodValidationPipe(returnInspectionSchema)) body: ReturnInspectionRequest,
    @CurrentUser() user: RequestUser,
    @Req() request: AppRequest,
  ): Promise<ChecklistProgress> {
    return this.work.returnForCorrection(user, inspectionId, body.note, request.ip ?? null);
  }

  @Get('inspection-spaces/:id')
  @ApiOperation({ summary: 'One space: its questions, grouped by parameter, with the answers' })
  space(@Param('id', id()) spaceId: string, @CurrentUser() user: RequestUser): Promise<SpaceDetail> {
    return this.work.spaceDetail(user, spaceId);
  }

  @Put('inspection-spaces/:id')
  @Roles('ENGINEER')
  @ApiOperation({ summary: 'Rename a space' })
  renameSpace(
    @Param('id', id()) spaceId: string,
    @Body(new ZodValidationPipe(renameSpaceSchema)) body: z.infer<typeof renameSpaceSchema>,
    @CurrentUser() user: RequestUser,
  ): Promise<ChecklistProgress> {
    return this.work.renameSpace(user, spaceId, body.name);
  }

  @Delete('inspection-spaces/:id')
  @Roles('ENGINEER')
  @ApiOperation({ summary: 'Remove a space and its answers' })
  removeSpace(@Param('id', id()) spaceId: string, @CurrentUser() user: RequestUser, @Req() request: AppRequest): Promise<ChecklistProgress> {
    return this.work.removeSpace(user, spaceId, request.ip ?? null);
  }

  @Put('inspection-spaces/:id/answers')
  @Roles('ENGINEER')
  @ApiOperation({ summary: 'Save, change or clear answers. Scores are calculated by the server.' })
  saveAnswers(
    @Param('id', id()) spaceId: string,
    @Body(new ZodValidationPipe(saveAnswersSchema)) body: SaveAnswersRequest,
    @CurrentUser() user: RequestUser,
  ): Promise<SaveAnswersResult> {
    return this.work.saveAnswers(user, spaceId, body);
  }

  @Post('inspection-spaces/:id/questions/:questionId/photos')
  @Roles('ENGINEER')
  @ApiOperation({ summary: 'Attach a photo to a question. The request body is the image itself (JPEG, PNG or WebP).' })
  addPhoto(
    @Param('id', id()) spaceId: string,
    @Param('questionId', id()) questionId: string,
    @Headers('x-client-id') clientId: string | undefined,
    @CurrentUser() user: RequestUser,
    @Req() request: AppRequest,
  ): Promise<PhotoView> {
    const key = clientId && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(clientId) ? clientId.toLowerCase() : null;
    return this.work.addPhoto(user, spaceId, questionId, request.body, key);
  }

  @Get('inspection-photos/:id')
  @Header('Cache-Control', 'private, max-age=3600')
  @ApiOperation({ summary: 'A photo, for anyone who may see its inspection' })
  async photo(@Param('id', id()) photoId: string, @CurrentUser() user: RequestUser): Promise<StreamableFile> {
    const file = await this.work.photoContent(user, photoId);
    return new StreamableFile(file.body, { type: file.contentType, length: file.body.length });
  }

  @Delete('inspection-photos/:id')
  @HttpCode(204)
  @Roles('ENGINEER')
  @ApiOperation({ summary: 'Remove a photo while the inspection is in progress' })
  async removePhoto(@Param('id', id()) photoId: string, @CurrentUser() user: RequestUser): Promise<void> {
    await this.work.removePhoto(user, photoId);
  }
}
