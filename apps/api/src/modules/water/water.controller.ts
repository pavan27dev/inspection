import { Body, Controller, Delete, Get, Header, Inject, Injectable, Param, Put, Req, StreamableFile, type PipeTransform } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { WATER_PARAMETERS, waterValueSchema, type WaterParameter, type WaterQuality, type WaterValueRequest } from '@hi/contracts';
import { AppException } from '../../common/app.exception.js';
import { CurrentUser, Roles } from '../../common/decorators/auth.decorators.js';
import { UuidParamPipe } from '../../common/pipes/uuid-param.pipe.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import type { AppRequest, RequestUser } from '../../common/request.types.js';
import { WaterService } from './water.service.js';

/** `ph`, `tds`, `hardness` or `chlorine` in the address. Anything else is not a page that exists. */
@Injectable()
class WaterParameterPipe implements PipeTransform<string, WaterParameter> {
  transform(value: string): WaterParameter {
    const parameter = value.toUpperCase() as WaterParameter;
    if (!WATER_PARAMETERS.includes(parameter)) throw AppException.notFound('Reading not found');
    return parameter;
  }
}

const id = () => new UuidParamPipe();
const parameter = () => new WaterParameterPipe();

/**
 * Water quality readings. Anyone who may see the inspection may read them; only the
 * assigned engineer may record them, while the inspection is in progress.
 */
@ApiTags('Water quality')
@ApiBearerAuth()
@Controller('inspections/:id/water')
export class WaterController {
  constructor(@Inject(WaterService) private readonly water: WaterService) {}

  @Get()
  @ApiOperation({ summary: 'The four readings of an inspection: value and picture for each' })
  get(@Param('id', id()) inspectionId: string, @CurrentUser() user: RequestUser): Promise<WaterQuality> {
    return this.water.get(user, inspectionId);
  }

  @Put(':parameter')
  @Roles('ENGINEER')
  @ApiOperation({ summary: 'Record or clear the value of one reading' })
  setValue(
    @Param('id', id()) inspectionId: string,
    @Param('parameter', parameter()) which: WaterParameter,
    @Body(new ZodValidationPipe(waterValueSchema)) body: WaterValueRequest,
    @CurrentUser() user: RequestUser,
  ): Promise<WaterQuality> {
    return this.water.setValue(user, inspectionId, which, body.value);
  }

  @Get(':parameter/image')
  @Header('Cache-Control', 'private, no-cache')
  @ApiOperation({ summary: 'The picture of one reading' })
  async image(
    @Param('id', id()) inspectionId: string,
    @Param('parameter', parameter()) which: WaterParameter,
    @CurrentUser() user: RequestUser,
  ): Promise<StreamableFile> {
    const file = await this.water.image(user, inspectionId, which);
    return new StreamableFile(file.body, { type: file.contentType, length: file.body.length });
  }

  @Put(':parameter/image')
  @Roles('ENGINEER')
  @ApiOperation({ summary: 'Upload or replace the picture of one reading. The request body is the image itself.' })
  setImage(
    @Param('id', id()) inspectionId: string,
    @Param('parameter', parameter()) which: WaterParameter,
    @CurrentUser() user: RequestUser,
    @Req() request: AppRequest,
  ): Promise<WaterQuality> {
    return this.water.setImage(user, inspectionId, which, request.body);
  }

  @Delete(':parameter/image')
  @Roles('ENGINEER')
  @ApiOperation({ summary: 'Remove the picture of one reading' })
  removeImage(
    @Param('id', id()) inspectionId: string,
    @Param('parameter', parameter()) which: WaterParameter,
    @CurrentUser() user: RequestUser,
  ): Promise<WaterQuality> {
    return this.water.removeImage(user, inspectionId, which);
  }
}
