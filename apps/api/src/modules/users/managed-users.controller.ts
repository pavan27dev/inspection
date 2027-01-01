import { Body, Controller, Get, HttpCode, Inject, Param, Patch, Post, Put, Query, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  createUserSchema,
  listUsersQuerySchema,
  resetUserPasswordSchema,
  setUserStatusSchema,
  updateUserSchema,
  type CreateUserRequest,
  type ListUsersQuery,
  type ManagedRole,
  type ManagedUser,
  type Paginated,
  type ResetUserPasswordRequest,
  type SetUserStatusRequest,
  type UpdateUserRequest,
} from '@hi/contracts';
import { CurrentUser, Roles } from '../../common/decorators/auth.decorators.js';
import { UuidParamPipe } from '../../common/pipes/uuid-param.pipe.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import type { AppRequest, RequestUser } from '../../common/request.types.js';
import { UserManagementService } from './user-management.service.js';

/**
 * The same six operations for Admins and for Engineers. Each concrete controller
 * below fixes the role, so a path can only ever reach accounts of its own kind.
 */
abstract class ManagedUsersController {
  protected abstract readonly role: ManagedRole;

  constructor(protected readonly users: UserManagementService) {}

  @Get()
  @ApiOperation({ summary: 'List accounts, newest first. Search by name, email or mobile number.' })
  list(@Query(new ZodValidationPipe(listUsersQuerySchema)) query: ListUsersQuery): Promise<Paginated<ManagedUser>> {
    return this.users.list(this.role, query);
  }

  @Post()
  @ApiOperation({ summary: 'Create an account with a temporary password' })
  create(
    @Body(new ZodValidationPipe(createUserSchema)) body: CreateUserRequest,
    @CurrentUser() actor: RequestUser,
    @Req() request: AppRequest,
  ): Promise<ManagedUser> {
    return this.users.create(this.role, body, actor, request.ip ?? null);
  }

  @Get(':id')
  @ApiOperation({ summary: 'One account' })
  get(@Param('id', new UuidParamPipe()) id: string): Promise<ManagedUser> {
    return this.users.get(this.role, id);
  }

  @Put(':id')
  @ApiOperation({ summary: 'Change the name, email address or mobile number' })
  update(
    @Param('id', new UuidParamPipe()) id: string,
    @Body(new ZodValidationPipe(updateUserSchema)) body: UpdateUserRequest,
    @CurrentUser() actor: RequestUser,
    @Req() request: AppRequest,
  ): Promise<ManagedUser> {
    return this.users.update(this.role, id, body, actor, request.ip ?? null);
  }

  @Patch(':id/status')
  @ApiOperation({ summary: 'Activate or deactivate. Deactivating signs the user out everywhere.' })
  setStatus(
    @Param('id', new UuidParamPipe()) id: string,
    @Body(new ZodValidationPipe(setUserStatusSchema)) body: SetUserStatusRequest,
    @CurrentUser() actor: RequestUser,
    @Req() request: AppRequest,
  ): Promise<ManagedUser> {
    return this.users.setStatus(this.role, id, body.status, actor, request.ip ?? null);
  }

  @Post(':id/reset-password')
  @HttpCode(204)
  @ApiOperation({ summary: 'Set a new temporary password. The user must change it at next sign-in.' })
  async resetPassword(
    @Param('id', new UuidParamPipe()) id: string,
    @Body(new ZodValidationPipe(resetUserPasswordSchema)) body: ResetUserPasswordRequest,
    @CurrentUser() actor: RequestUser,
    @Req() request: AppRequest,
  ): Promise<void> {
    await this.users.resetPassword(this.role, id, body.password, actor, request.ip ?? null);
  }
}

@ApiTags('Super Admin: Admin users')
@ApiBearerAuth()
@Roles('SUPER_ADMIN')
@Controller('super-admin/admins')
export class AdminUsersController extends ManagedUsersController {
  protected readonly role = 'ADMIN' as const;

  constructor(@Inject(UserManagementService) users: UserManagementService) {
    super(users);
  }
}

@ApiTags('Super Admin: Engineers')
@ApiBearerAuth()
@Roles('SUPER_ADMIN')
@Controller('super-admin/engineers')
export class EngineerUsersController extends ManagedUsersController {
  protected readonly role = 'ENGINEER' as const;

  constructor(@Inject(UserManagementService) users: UserManagementService) {
    super(users);
  }
}

/** An Admin sees the engineers who work with them and can set a new temporary password for one who forgot theirs. */
@ApiTags('Admin: Engineers')
@ApiBearerAuth()
@Roles('ADMIN')
@Controller('admin/engineers')
export class AdminTeamController {
  constructor(@Inject(UserManagementService) private readonly users: UserManagementService) {}

  @Get()
  @ApiOperation({ summary: 'Engineers on the Admin\'s projects or assigned to their inspections' })
  list(
    @Query(new ZodValidationPipe(listUsersQuerySchema)) query: ListUsersQuery,
    @CurrentUser() actor: RequestUser,
  ): Promise<Paginated<ManagedUser>> {
    return this.users.list('ENGINEER', query, this.users.teamOf(actor));
  }

  @Post(':id/reset-password')
  @HttpCode(204)
  @ApiOperation({ summary: 'Set a new temporary password for an engineer of the team. They must change it at next sign-in.' })
  async resetPassword(
    @Param('id', new UuidParamPipe()) id: string,
    @Body(new ZodValidationPipe(resetUserPasswordSchema)) body: ResetUserPasswordRequest,
    @CurrentUser() actor: RequestUser,
    @Req() request: AppRequest,
  ): Promise<void> {
    await this.users.resetPasswordAsAdmin(actor, id, body.password, request.ip ?? null);
  }
}
