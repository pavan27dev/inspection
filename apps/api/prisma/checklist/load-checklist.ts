import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { PrismaClient } from '../../src/generated/prisma/client.js';

interface ChecklistFile {
  versionNo: number;
  name: string;
  source: { sha256: string };
  rules: { weights: Record<'SIGNIFICANT' | 'MODERATE' | 'AESTHETIC', number>; maximumStars: number; defaultSpaces: unknown };
  templates: Array<{
    key: string;
    name: string;
    sourceSheet: string;
    questions: Array<{
      no: number;
      parameter: string;
      category: string | null;
      text: string;
      severity: 'SIGNIFICANT' | 'MODERATE' | 'AESTHETIC';
      levels: string[];
      levelCount: number;
    }>;
  }>;
}

export const CHECKLIST_V1 = join(import.meta.dirname, 'checklist-v1.json');

/**
 * Loads a checklist file as the published version, unless that exact workbook is
 * already loaded. Inspections keep the version they were started with, so loading
 * a newer file never changes a score that already exists.
 */
export async function loadChecklist(prisma: PrismaClient, path = CHECKLIST_V1): Promise<{ created: boolean; versionNo: number }> {
  const file = JSON.parse(readFileSync(path, 'utf8')) as ChecklistFile;
  const existing = await prisma.checklistVersion.findUnique({
    where: { sourceSha256: file.source.sha256 },
    select: { versionNo: true },
  });
  if (existing) return { created: false, versionNo: existing.versionNo };

  await prisma.$transaction(
    async (tx) => {
      await tx.checklistVersion.updateMany({ where: { status: 'PUBLISHED' }, data: { status: 'RETIRED' } });
      const version = await tx.checklistVersion.create({
        data: {
          versionNo: file.versionNo,
          name: file.name,
          sourceSha256: file.source.sha256,
          status: 'PUBLISHED',
          rules: file.rules as object,
          publishedAt: new Date(),
        },
        select: { id: true },
      });
      for (const [order, template] of file.templates.entries()) {
        const created = await tx.checklistTemplate.create({
          data: {
            versionId: version.id,
            key: template.key,
            name: template.name,
            sourceSheet: template.sourceSheet,
            sortOrder: order,
            questionCount: template.questions.length,
          },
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
            weight: file.rules.weights[question.severity],
            levels: question.levels,
            levelCount: question.levelCount,
          })),
        });
      }
    },
    { timeout: 60_000 },
  );
  return { created: true, versionNo: file.versionNo };
}
