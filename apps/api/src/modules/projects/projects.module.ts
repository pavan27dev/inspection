import { Module } from '@nestjs/common';
import { ProjectStructureService } from './project-structure.service.js';
import { LookupsController, ProjectsController, ProjectStructureController } from './projects.controller.js';
import { ProjectsService } from './projects.service.js';

@Module({
  controllers: [ProjectsController, ProjectStructureController, LookupsController],
  providers: [ProjectsService, ProjectStructureService],
})
export class ProjectsModule {}
