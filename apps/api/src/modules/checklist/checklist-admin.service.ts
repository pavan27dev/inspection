import { Inject, Injectable } from '@nestjs/common';
import type { ChecklistStatus, ChecklistTemplateSummary, ChecklistVersionList, ChecklistVersionView, Severity } from '@hi/contracts';
import { AppException } from '../../common/app.exception.js';
import type { RequestUser } from '../../common/request.types.js';
import { AppConfig } from '../../config/app-config.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../infra/prisma/prisma.service.js';
import { ActivityLogService } from '../audit/activity-log.service.js';
import { parseChecklistWorkbook, WorkbookError, type ParsedChecklist } from './checklist-workbook.js';

const questionSelect = {
  sourceNo: true,
  parameter: true,
  defectCategory: true,
  text: true,
  severity: true,
  levels: true,
  levelCount: true,
} satisfies Prisma.ChecklistQuestionSelect;

type QuestionRecord = Prisma.ChecklistQuestionGetPayload<{ select: typeof questionSelect }>;

interface StoredRules {
  weights: Record<Severity, number>;
  maximumStars: number;
  notes?: string[];
}

/** Everything about a question that the engineer sees or that affects the score. */
const fingerprint = (question: QuestionRecord): string =>
  JSON.stringify([question.parameter, question.defectCategory, question.text, question.severity, question.levels, question.levelCount]);

/**
 * Checklist versions. A new scoring workbook is uploaded as a draft, compared with the checklist
 * in use, and published by a Super Admin. Inspections keep the version they were started with,
 * so publishing never changes an answer or a score that already exists. The scoring method
 * itself is code and is not changed by an upload: only questions, severities, defect levels and
 * the workbook's own weights come from the file.
 */
@Injectable()
export class ChecklistAdminService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AppConfig) private readonly config: AppConfig,
    @Inject(ActivityLogService) private readonly activity: ActivityLogService,
  ) {}

  async versions(): Promise<ChecklistVersionList> {
    const rows = await this.prisma.checklistVersion.findMany({
      orderBy: { versionNo: 'desc' },
      select: {
        id: true,
        versionNo: true,
        name: true,
        status: true,
        rules: true,
        createdAt: true,
        publishedAt: true,
        _count: { select: { inspections: true } },
        templates: { orderBy: { sortOrder: 'asc' }, select: { key: true, name: true, questionCount: true } },
      },
    });
    // Questions are only read for the draft and the version in use: that is what gets compared.
    const compared = rows.filter((row) => row.status === 'DRAFT' || row.status === 'PUBLISHED').map((row) => row.id);
    const questions = await this.prisma.checklistQuestion.findMany({
      where: { template: { versionId: { in: compared } } },
      select: { ...questionSelect, template: { select: { versionId: true, key: true } } },
    });
    const byTemplate = new Map<string, Map<number, string>>();
    for (const question of questions) {
      const key = `${question.template.versionId}:${question.template.key}`;
      let list = byTemplate.get(key);
      if (!list) byTemplate.set(key, (list = new Map()));
      list.set(question.sourceNo, fingerprint(question));
    }
    const published = rows.find((row) => row.status === 'PUBLISHED');

    return {
      versions: rows.map((row): ChecklistVersionView => {
        const rules = row.rules as unknown as StoredRules;
        return {
          id: row.id,
          versionNo: row.versionNo,
          name: row.name,
          status: row.status as ChecklistStatus,
          createdAt: row.createdAt.toISOString(),
          publishedAt: row.publishedAt?.toISOString() ?? null,
          questionCount: row.templates.reduce((sum, template) => sum + template.questionCount, 0),
          inspections: row._count.inspections,
          weights: rules.weights,
          maximumStars: rules.maximumStars,
          notes: rules.notes ?? [],
          templates: row.templates.map((template): ChecklistTemplateSummary => {
            if (row.status !== 'DRAFT' || !published) return { ...template, changes: null };
            const mine = byTemplate.get(`${row.id}:${template.key}`) ?? new Map<number, string>();
            const theirs = byTemplate.get(`${published.id}:${template.key}`) ?? new Map<number, string>();
            let added = 0;
            let changed = 0;
            for (const [no, print] of mine) {
              if (!theirs.has(no)) added += 1;
              else if (theirs.get(no) !== print) changed += 1;
            }
            const removed = [...theirs.keys()].filter((no) => !mine.has(no)).length;
            return { ...template, changes: { added, removed, changed } };
          }),
        };
      }),
    };
  }

  /** Reads an uploaded workbook and keeps it as a draft for a person to look over. */
  async upload(user: RequestUser, body: unknown, ip: string | null): Promise<ChecklistVersionList> {
    if (!Buffer.isBuffer(body) || body.length === 0) {
      throw AppException.validation([{ path: 'file', message: 'Send the Excel workbook (.xlsx) as the request body.' }]);
    }
    if (body.length > this.config.maxUploadBytes) throw AppException.validation([{ path: 'file', message: 'That file is too large to upload.' }]);
    // An .xlsx file is a ZIP archive; anything else is turned away before it is opened.
    if (body.length < 4 || body.readUInt32LE(0) !== 0x04034b50) {
      throw AppException.validation([{ path: 'file', message: 'Only Excel workbooks (.xlsx) are accepted here.' }]);
    }
    let parsed: ParsedChecklist;
    try {
      parsed = await parseChecklistWorkbook(body);
    } catch (error) {
      if (error instanceof WorkbookError) throw AppException.validation([{ path: 'file', message: error.message }]);
      throw error;
    }

    const versionNo = await this.prisma.$transaction(
      async (tx) => {
        await tx.$executeRaw`LOCK TABLE checklist_versions IN SHARE ROW EXCLUSIVE MODE`;
        const same = await tx.checklistVersion.findUnique({ where: { sourceSha256: parsed.sha256 }, select: { versionNo: true } });
        if (same) throw AppException.conflict(`This exact workbook is already loaded as version ${same.versionNo}.`);
        const draft = await tx.checklistVersion.findFirst({ where: { status: 'DRAFT' }, select: { versionNo: true } });
        if (draft) throw AppException.conflict(`Version ${draft.versionNo} is still waiting as a draft. Publish it or discard it before uploading another workbook.`);
        const newest = await tx.checklistVersion.aggregate({ _max: { versionNo: true } });
        const next = (newest._max.versionNo ?? 0) + 1;
        const version = await tx.checklistVersion.create({
          data: { versionNo: next, name: parsed.name, sourceSha256: parsed.sha256, status: 'DRAFT', rules: { ...parsed.rules, notes: parsed.notes } as object },
          select: { id: true },
        });
        for (const [order, template] of parsed.templates.entries()) {
          const created = await tx.checklistTemplate.create({
            data: { versionId: version.id, key: template.key, name: template.name, sourceSheet: template.sourceSheet, sortOrder: order, questionCount: template.questions.length },
            select: { id: true },
          });
          await tx.checklistQuestion.createMany({
            data: template.questions.map((question, index) => ({
              templateId: created.id,
              sortOrder: index,
              sourceNo: question.no,
              parameter: question.parameter,
              defectCategory: question.category,
              text: question.text,
              severity: question.severity,
              weight: parsed.rules.weights[question.severity],
              levels: question.levels,
              levelCount: question.levelCount,
            })),
          });
        }
        return next;
      },
      { timeout: 60_000 },
    );
    await this.activity.record({ actorId: user.id, action: 'checklist.uploaded', entityType: 'checklist', entityId: String(versionNo), metadata: { sha256: parsed.sha256 }, ip });
    return this.versions();
  }

  /** Makes a draft the checklist new inspections start with. The one in use until now is retired, not deleted. */
  async publish(user: RequestUser, id: string, ip: string | null): Promise<ChecklistVersionList> {
    const versionNo = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`LOCK TABLE checklist_versions IN SHARE ROW EXCLUSIVE MODE`;
      const draft = await tx.checklistVersion.findUnique({ where: { id }, select: { status: true, versionNo: true } });
      if (!draft) throw AppException.notFound('Checklist version not found');
      if (draft.status !== 'DRAFT') throw AppException.conflict('Only a draft can be published.');
      await tx.checklistVersion.updateMany({ where: { status: 'PUBLISHED' }, data: { status: 'RETIRED' } });
      await tx.checklistVersion.update({ where: { id }, data: { status: 'PUBLISHED', publishedAt: new Date() } });
      return draft.versionNo;
    });
    await this.activity.record({ actorId: user.id, action: 'checklist.published', entityType: 'checklist', entityId: String(versionNo), ip });
    return this.versions();
  }

  /** Removes a draft that will not be used. A version that was ever published stays for good. */
  async discard(user: RequestUser, id: string, ip: string | null): Promise<ChecklistVersionList> {
    const removed = await this.prisma.checklistVersion.deleteMany({ where: { id, status: 'DRAFT' } });
    if (removed.count === 0) {
      const exists = await this.prisma.checklistVersion.count({ where: { id } });
      if (exists === 0) throw AppException.notFound('Checklist version not found');
      throw AppException.conflict('Only a draft can be discarded.');
    }
    await this.activity.record({ actorId: user.id, action: 'checklist.discarded', entityType: 'checklist', entityId: id, ip });
    return this.versions();
  }
}
