import { Body, Controller, Delete, Get, Header, HttpCode, Inject, Param, Post, Put, Req, StreamableFile } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { spaceDetailsSchema, type SpaceDetails, type SpaceDetailsRequest } from '@hi/contracts';
import { CurrentUser, Roles } from '../../common/decorators/auth.decorators.js';
import { UuidParamPipe } from '../../common/pipes/uuid-param.pipe.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import type { AppRequest, RequestUser } from '../../common/request.types.js';
import { SpaceDetailsService } from './space-details.service.js';

const id = () => new UuidParamPipe();

/**
 * A space's general pictures, area, dimensions, materials and brands. Anyone who may see the
 * inspection may read them; only the assigned engineer may record them, while it is in progress.
 */
@ApiTags('Space details')
@ApiBearerAuth()
@Controller()
export class SpaceDetailsController {
  constructor(@Inject(SpaceDetailsService) private readonly details: SpaceDetailsService) {}

  @Get('inspection-spaces/:id/details')
  @ApiOperation({ summary: 'General pictures, area, dimensions, materials and brands of a space' })
  get(@Param('id', id()) spaceId: string, @CurrentUser() user: RequestUser): Promise<SpaceDetails> {
    return this.details.get(user, spaceId);
  }

  @Put('inspection-spaces/:id/details')
  @Roles('ENGINEER')
  @ApiOperation({ summary: 'Save the area rows, dimensions, materials and brands of a space' })
  save(
    @Param('id', id()) spaceId: string,
    @Body(new ZodValidationPipe(spaceDetailsSchema)) body: SpaceDetailsRequest,
    @CurrentUser() user: RequestUser,
  ): Promise<SpaceDetails> {
    return this.details.save(user, spaceId, body);
  }

  @Post('inspection-spaces/:id/pictures')
  @HttpCode(200)
  @Roles('ENGINEER')
  @ApiOperation({ summary: 'Add a general picture of the space (up to four). The request body is the image itself.' })
  addPicture(@Param('id', id()) spaceId: string, @CurrentUser() user: RequestUser, @Req() request: AppRequest): Promise<SpaceDetails> {
    return this.details.addPicture(user, spaceId, request.body);
  }

  @Get('space-pictures/:id')
  @Header('Cache-Control', 'private, max-age=3600')
  @ApiOperation({ summary: 'A general picture of a space' })
  async picture(@Param('id', id()) pictureId: string, @CurrentUser() user: RequestUser): Promise<StreamableFile> {
    const file = await this.details.pictureContent(user, pictureId);
    return new StreamableFile(file.body, { type: file.contentType, length: file.body.length });
  }

  @Delete('space-pictures/:id')
  @Roles('ENGINEER')
  @ApiOperation({ summary: 'Remove a general picture' })
  removePicture(@Param('id', id()) pictureId: string, @CurrentUser() user: RequestUser): Promise<SpaceDetails> {
    return this.details.removePicture(user, pictureId);
  }
}
