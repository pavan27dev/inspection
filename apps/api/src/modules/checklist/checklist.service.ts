import { Inject, Injectable } from '@nestjs/common';
import type { ChecklistInfo, SpaceInput } from '@hi/contracts';
import { AppException } from '../../common/app.exception.js';
import { PrismaService } from '../../infra/prisma/prisma.service.js';

export interface ChecklistRules {
  maximumStars: number;
  defaultSpaces: SpaceInput[];
}

@Injectable()
export class ChecklistService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  /** The published checklist with its templates. New inspections start with this one. */
  async current() {
    const version = await this.prisma.checklistVersion.findFirst({
      where: { status: 'PUBLISHED' },
      select: {
        id: true,
        versionNo: true,
        name: true,
        rules: true,
        templates: { orderBy: { sortOrder: 'asc' }, select: { id: true, key: true, name: true, questionCount: true } },
      },
    });
    if (!version) {
      throw AppException.conflict('No checklist is loaded yet. Run "pnpm db:seed" to load the scoring workbook.');
    }
    return { ...version, rules: version.rules as unknown as ChecklistRules };
  }

  async info(): Promise<ChecklistInfo> {
    const version = await this.current();
    return {
      versionNo: version.versionNo,
      name: version.name,
      templates: version.templates.map(({ key, name, questionCount }) => ({ key, name, questionCount })),
      defaultSpaces: version.rules.defaultSpaces,
    };
  }
}
