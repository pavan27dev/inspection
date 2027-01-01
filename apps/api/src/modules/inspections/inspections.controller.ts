import { Body, Controller, Get, Inject, HttpCode, Param, Post, Query, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  assignableEngineersQuerySchema,
  assignInspectionsSchema,
  listInspectionsQuerySchema,
  requestReinspectionSchema,
  type AssignableEngineer,
  type AssignableEngineersQuery,
  type AssignInspectionsRequest,
  type AssignResult,
  type InspectionDetail,
  type InspectionListItem,
  type ListInspectionsQuery,
  type Paginated,
  type RequestReinspectionRequest,
} from '@hi/contracts';
import { CurrentUser, Roles } from '../../common/decorators/auth.decorators.js';
import { UuidParamPipe } from '../../common/pipes/uuid-param.pipe.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import type { AppRequest, RequestUser } from '../../common/request.types.js';
import { InspectionsService } from './inspections.service.js';

/**
 * Inspections of both kinds. Every role may read, and each sees only its own:
 * a Super Admin everything, an Admin their projects and bookings, an Engineer
 * only the inspections currently assigned to them. Anything else is a 404.
 */
@ApiTags('Inspections')
@ApiBearerAuth()
@Controller('inspections')
export class InspectionsController {
  constructor(@Inject(InspectionsService) private readonly inspections: InspectionsService) {}

  @Get()
  @ApiOperation({ summary: 'Inspections the caller may see, with search and filters' })
  list(
    @Query(new ZodValidationPipe(listInspectionsQuerySchema)) query: ListInspectionsQuery,
    @CurrentUser() user: RequestUser,
  ): Promise<Paginated<InspectionListItem>> {
    return this.inspections.list(user, query);
  }

  @Get('assignable-engineers')
  @Roles('SUPER_ADMIN', 'ADMIN')
  @ApiOperation({ summary: 'Engineers who can be given an inspection, with their open workload' })
  assignableEngineers(
    @Query(new ZodValidationPipe(assignableEngineersQuerySchema)) query: AssignableEngineersQuery,
    @CurrentUser() user: RequestUser,
  ): Promise<AssignableEngineer[]> {
    return this.inspections.assignableEngineers(user, query);
  }

  @Post('assign')
  @HttpCode(200)
  @Roles('SUPER_ADMIN', 'ADMIN')
  @ApiOperation({ summary: 'Assign or change the engineer on one or many inspections' })
  assign(
    @Body(new ZodValidationPipe(assignInspectionsSchema)) body: AssignInspectionsRequest,
    @CurrentUser() user: RequestUser,
    @Req() request: AppRequest,
  ): Promise<AssignResult> {
    return this.inspections.assign(user, body, request.ip ?? null);
  }

  @Get(':id')
  @ApiOperation({ summary: 'One inspection with its property, engineer and assignment history' })
  get(@Param('id', new UuidParamPipe()) id: string, @CurrentUser() user: RequestUser): Promise<InspectionDetail> {
    return this.inspections.get(user, id);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @Roles('SUPER_ADMIN', 'ADMIN')
  @ApiOperation({ summary: 'Cancel an inspection that is not completed' })
  cancel(
    @Param('id', new UuidParamPipe()) id: string,
    @CurrentUser() user: RequestUser,
    @Req() request: AppRequest,
  ): Promise<InspectionDetail> {
    return this.inspections.cancel(user, id, request.ip ?? null);
  }

  @Post(':id/reinspection')
  @Roles('SUPER_ADMIN', 'ADMIN')
  @ApiOperation({ summary: 'Request a re-inspection of a completed inspection. Returns the new, linked inspection.' })
  requestReinspection(
    @Param('id', new UuidParamPipe()) id: string,
    @Body(new ZodValidationPipe(requestReinspectionSchema)) body: RequestReinspectionRequest,
    @CurrentUser() user: RequestUser,
    @Req() request: AppRequest,
  ): Promise<InspectionDetail> {
    return this.inspections.requestReinspection(user, id, body.note, request.ip ?? null);
  }

  @Post(':id/restore')
  @HttpCode(200)
  @Roles('SUPER_ADMIN', 'ADMIN')
  @ApiOperation({ summary: 'Bring a cancelled inspection back as not assigned' })
  restore(
    @Param('id', new UuidParamPipe()) id: string,
    @CurrentUser() user: RequestUser,
    @Req() request: AppRequest,
  ): Promise<InspectionDetail> {
    return this.inspections.restore(user, id, request.ip ?? null);
  }
}
