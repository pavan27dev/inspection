import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import { SPREADSHEET_TYPE, type ChecklistVersionList } from '@hi/contracts';
import { CurrentUser, Roles } from '../../common/decorators/auth.decorators.js';
import { UuidParamPipe } from '../../common/pipes/uuid-param.pipe.js';
import type { AppRequest, RequestUser } from '../../common/request.types.js';
import { ChecklistAdminService } from './checklist-admin.service.js';

@ApiTags('Settings: checklist')
@ApiBearerAuth()
@Roles('SUPER_ADMIN')
@Controller('checklist-versions')
export class ChecklistAdminController {
  constructor(@Inject(ChecklistAdminService) private readonly checklists: ChecklistAdminService) {}

  @Get()
  @ApiOperation({ summary: 'Every checklist version, newest first. A draft is compared with the one in use.' })
  list(): Promise<ChecklistVersionList> {
    return this.checklists.versions();
  }

  @Post()
  @ApiConsumes(SPREADSHEET_TYPE)
  @ApiOperation({ summary: 'Upload a scoring workbook (.xlsx) as the request body. It becomes a draft.' })
  upload(@Body() body: unknown, @CurrentUser() user: RequestUser, @Req() request: AppRequest): Promise<ChecklistVersionList> {
    return this.checklists.upload(user, body, request.ip ?? null);
  }

  @Post(':id/publish')
  @HttpCode(200)
  @ApiOperation({ summary: 'Start using a draft for new inspections. The version in use is retired.' })
  publish(@Param('id', new UuidParamPipe()) id: string, @CurrentUser() user: RequestUser, @Req() request: AppRequest): Promise<ChecklistVersionList> {
    return this.checklists.publish(user, id, request.ip ?? null);
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Discard a draft' })
  discard(@Param('id', new UuidParamPipe()) id: string, @CurrentUser() user: RequestUser, @Req() request: AppRequest): Promise<ChecklistVersionList> {
    return this.checklists.discard(user, id, request.ip ?? null);
  }
}
