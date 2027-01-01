import { Module } from '@nestjs/common';
import { AdminTeamController, AdminUsersController, EngineerUsersController } from './managed-users.controller.js';
import { UserManagementService } from './user-management.service.js';

@Module({
  controllers: [AdminUsersController, EngineerUsersController, AdminTeamController],
  providers: [UserManagementService],
})
export class UserManagementModule {}
