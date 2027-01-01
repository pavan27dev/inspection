import { Body, Controller, Delete, Get, Header, HttpCode, Inject, Param, Post, Put, Query, Req, StreamableFile } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  addFloorSchema,
  addUnitSchema,
  createProjectSchema,
  listProjectsQuerySchema,
  renameTowerSchema,
  setProjectAdminsSchema,
  setProjectEngineersSchema,
  towerInputSchema,
  updateProjectSchema,
  updateUnitSchema,
  type CreateProjectRequest,
  type ListProjectsQuery,
  type Paginated,
  type ProjectDetail,
  type ProjectListItem,
  type ProjectStructure,
  type ProjectSummary,
  type SetProjectAdminsRequest,
  type SetProjectEngineersRequest,
  type TowerInput,
  type UnitNode,
  type UpdateProjectRequest,
  type UpdateUnitRequest,
  type UserOption,
} from '@hi/contracts';
import type { z } from 'zod';
import { CurrentUser, Roles } from '../../common/decorators/auth.decorators.js';
import { UuidParamPipe } from '../../common/pipes/uuid-param.pipe.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import type { AppRequest, RequestUser } from '../../common/request.types.js';
import { ProjectStructureService } from './project-structure.service.js';
import { ProjectsService } from './projects.service.js';

const id = () => new UuidParamPipe();

/**
 * B2B projects. Reading is open to Super Admins and to the Admins assigned to a project;
 * the service filters by the caller, so an Admin gets 404 for any other project.
 * Changing a project is for Super Admins, except the engineer team, which a permitted Admin may edit.
 */
@ApiTags('B2B projects')
@ApiBearerAuth()
@Roles('SUPER_ADMIN', 'ADMIN')
@Controller('b2b/projects')
export class ProjectsController {
  constructor(
    @Inject(ProjectsService) private readonly projects: ProjectsService,
    @Inject(ProjectStructureService) private readonly structure: ProjectStructureService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Projects the caller may see, newest first' })
  list(
    @Query(new ZodValidationPipe(listProjectsQuerySchema)) query: ListProjectsQuery,
    @CurrentUser() user: RequestUser,
  ): Promise<Paginated<ProjectListItem>> {
    return this.projects.list(user, query);
  }

  @Post()
  @Roles('SUPER_ADMIN')
  @ApiOperation({ summary: 'Onboard a project with its team, towers, floors and units' })
  create(
    @Body(new ZodValidationPipe(createProjectSchema)) body: CreateProjectRequest,
    @CurrentUser() user: RequestUser,
    @Req() request: AppRequest,
  ): Promise<ProjectDetail> {
    return this.projects.create(body, user, request.ip ?? null);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Project details and team' })
  get(@Param('id', id()) projectId: string, @CurrentUser() user: RequestUser): Promise<ProjectDetail> {
    return this.projects.get(user, projectId);
  }

  @Put(':id')
  @Roles('SUPER_ADMIN')
  @ApiOperation({ summary: 'Change project details or status' })
  update(
    @Param('id', id()) projectId: string,
    @Body(new ZodValidationPipe(updateProjectSchema)) body: UpdateProjectRequest,
    @CurrentUser() user: RequestUser,
    @Req() request: AppRequest,
  ): Promise<ProjectDetail> {
    return this.projects.update(projectId, body, user, request.ip ?? null);
  }

  @Delete(':id')
  @Roles('SUPER_ADMIN')
  @HttpCode(204)
  @ApiOperation({ summary: 'Delete a project that has no assigned or started inspections' })
  async remove(
    @Param('id', id()) projectId: string,
    @CurrentUser() user: RequestUser,
    @Req() request: AppRequest,
  ): Promise<void> {
    await this.projects.remove(projectId, user, request.ip ?? null);
  }

  @Get(':id/summary')
  @ApiOperation({ summary: 'Counts, average rating and engineer performance for one project' })
  summary(@Param('id', id()) projectId: string, @CurrentUser() user: RequestUser): Promise<ProjectSummary> {
    return this.projects.summary(user, projectId);
  }

  @Get(':id/structure')
  @ApiOperation({ summary: 'Towers, floors and units with each unit’s inspection status' })
  getStructure(@Param('id', id()) projectId: string, @CurrentUser() user: RequestUser): Promise<ProjectStructure> {
    return this.structure.get(user, projectId);
  }

  @Get(':id/logo')
  @Header('Cache-Control', 'private, max-age=300')
  @ApiOperation({ summary: 'The project logo image' })
  async logo(@Param('id', id()) projectId: string, @CurrentUser() user: RequestUser): Promise<StreamableFile> {
    const file = await this.projects.logo(user, projectId);
    return new StreamableFile(file.body, { type: file.contentType, length: file.body.length });
  }

  @Put(':id/logo')
  @Roles('SUPER_ADMIN')
  @ApiOperation({ summary: 'Upload or replace the logo. The request body is the image itself (JPEG, PNG or WebP).' })
  setLogo(@Param('id', id()) projectId: string, @CurrentUser() user: RequestUser, @Req() request: AppRequest): Promise<ProjectDetail> {
    return this.projects.setLogo(projectId, request.body, user, request.ip ?? null);
  }

  @Delete(':id/logo')
  @Roles('SUPER_ADMIN')
  @ApiOperation({ summary: 'Remove the logo' })
  removeLogo(@Param('id', id()) projectId: string, @CurrentUser() user: RequestUser, @Req() request: AppRequest): Promise<ProjectDetail> {
    return this.projects.removeLogo(projectId, user, request.ip ?? null);
  }

  @Put(':id/admins')
  @Roles('SUPER_ADMIN')
  @ApiOperation({ summary: 'Replace the Admins on a project' })
  setAdmins(
    @Param('id', id()) projectId: string,
    @Body(new ZodValidationPipe(setProjectAdminsSchema)) body: SetProjectAdminsRequest,
    @CurrentUser() user: RequestUser,
    @Req() request: AppRequest,
  ): Promise<ProjectDetail> {
    return this.projects.setAdmins(projectId, body, user, request.ip ?? null);
  }

  @Put(':id/engineers')
  @ApiOperation({ summary: 'Replace the Engineers on a project' })
  setEngineers(
    @Param('id', id()) projectId: string,
    @Body(new ZodValidationPipe(setProjectEngineersSchema)) body: SetProjectEngineersRequest,
    @CurrentUser() user: RequestUser,
    @Req() request: AppRequest,
  ): Promise<ProjectDetail> {
    return this.projects.setEngineers(projectId, body.engineerIds, user, request.ip ?? null);
  }

  @Post(':id/towers')
  @Roles('SUPER_ADMIN')
  @ApiOperation({ summary: 'Add a tower with floors and units' })
  addTower(
    @Param('id', id()) projectId: string,
    @Body(new ZodValidationPipe(towerInputSchema)) body: TowerInput,
    @CurrentUser() user: RequestUser,
    @Req() request: AppRequest,
  ): Promise<ProjectStructure> {
    return this.structure.addTower(projectId, body, user, request.ip ?? null);
  }
}

@ApiTags('B2B projects')
@ApiBearerAuth()
@Roles('SUPER_ADMIN')
@Controller('b2b')
export class ProjectStructureController {
  constructor(@Inject(ProjectStructureService) private readonly structure: ProjectStructureService) {}

  @Put('towers/:id')
  @ApiOperation({ summary: 'Rename a tower' })
  renameTower(
    @Param('id', id()) towerId: string,
    @Body(new ZodValidationPipe(renameTowerSchema)) body: z.infer<typeof renameTowerSchema>,
    @CurrentUser() user: RequestUser,
    @Req() request: AppRequest,
  ): Promise<ProjectStructure> {
    return this.structure.renameTower(towerId, body.name, user, request.ip ?? null);
  }

  @Delete('towers/:id')
  @ApiOperation({ summary: 'Delete a tower whose inspections have not been assigned' })
  deleteTower(
    @Param('id', id()) towerId: string,
    @CurrentUser() user: RequestUser,
    @Req() request: AppRequest,
  ): Promise<ProjectStructure> {
    return this.structure.deleteTower(towerId, user, request.ip ?? null);
  }

  @Post('towers/:id/floors')
  @ApiOperation({ summary: 'Add the next floor to a tower' })
  addFloor(
    @Param('id', id()) towerId: string,
    @Body(new ZodValidationPipe(addFloorSchema)) body: z.infer<typeof addFloorSchema>,
    @CurrentUser() user: RequestUser,
    @Req() request: AppRequest,
  ): Promise<ProjectStructure> {
    return this.structure.addFloor(towerId, body.units, user, request.ip ?? null);
  }

  @Delete('floors/:id')
  @ApiOperation({ summary: 'Delete a floor whose inspections have not been assigned' })
  deleteFloor(
    @Param('id', id()) floorId: string,
    @CurrentUser() user: RequestUser,
    @Req() request: AppRequest,
  ): Promise<ProjectStructure> {
    return this.structure.deleteFloor(floorId, user, request.ip ?? null);
  }

  @Post('floors/:id/units')
  @ApiOperation({ summary: 'Add a unit to a floor' })
  addUnit(
    @Param('id', id()) floorId: string,
    @Body(new ZodValidationPipe(addUnitSchema)) body: z.infer<typeof addUnitSchema>,
    @CurrentUser() user: RequestUser,
    @Req() request: AppRequest,
  ): Promise<ProjectStructure> {
    return this.structure.addUnit(floorId, body.unitNumber, user, request.ip ?? null);
  }

  @Put('units/:id')
  @ApiOperation({ summary: 'Change a unit’s number, type, rooms or size' })
  updateUnit(
    @Param('id', id()) unitId: string,
    @Body(new ZodValidationPipe(updateUnitSchema)) body: UpdateUnitRequest,
    @CurrentUser() user: RequestUser,
    @Req() request: AppRequest,
  ): Promise<UnitNode> {
    return this.structure.updateUnit(unitId, body, user, request.ip ?? null);
  }

  @Delete('units/:id')
  @ApiOperation({ summary: 'Delete a unit whose inspection has not been assigned' })
  deleteUnit(
    @Param('id', id()) unitId: string,
    @CurrentUser() user: RequestUser,
    @Req() request: AppRequest,
  ): Promise<ProjectStructure> {
    return this.structure.deleteUnit(unitId, user, request.ip ?? null);
  }
}

/** People to choose from in the project and assignment forms. */
@ApiTags('Lookups')
@ApiBearerAuth()
@Controller('lookups')
export class LookupsController {
  constructor(@Inject(ProjectsService) private readonly projects: ProjectsService) {}

  @Get('admins')
  @Roles('SUPER_ADMIN')
  @ApiOperation({ summary: 'Active Admin accounts' })
  admins(): Promise<UserOption[]> {
    return this.projects.userOptions('ADMIN');
  }

  @Get('engineers')
  @Roles('SUPER_ADMIN', 'ADMIN')
  @ApiOperation({ summary: 'Active Engineer accounts' })
  engineers(): Promise<UserOption[]> {
    return this.projects.userOptions('ENGINEER');
  }
}
