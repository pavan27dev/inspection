import { Inject, Injectable } from '@nestjs/common';
import {
  MAX_PHOTOS_PER_QUESTION,
  type AnswerChoice,
  type AnswerView,
  type ChecklistProgress,
  type InspectionStatus,
  type ComparisonItem,
  type ComparisonOutcome,
  type PhotoView,
  type PreviousAnswer,
  type QuestionView,
  type ReinspectionComparison,
  type SaveAnswersRequest,
  type SaveAnswersResult,
  type Severity,
  type SpaceDetail,
  type SpaceInput,
  type SpaceSummary,
  type StartInspectionRequest,
} from '@hi/contracts';
import { inspectionScope } from '../../common/access/scope.js';
import { AppException } from '../../common/app.exception.js';
import type { RequestUser } from '../../common/request.types.js';
import { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../infra/prisma/prisma.service.js';
import { answerLabel, suggestionSelect, toSuggestionView } from '../ai/suggestion-view.js';
import { ActivityLogService } from '../audit/activity-log.service.js';
import { ChecklistService, type ChecklistRules } from '../checklist/checklist.service.js';
import { FilesService, IMAGE_TYPES } from '../files/files.service.js';
import { NotificationsService, type NotificationEntry } from '../notifications/notifications.service.js';
import { overallRating, roundTo, scoreAnswer, scoreSpace } from '../scoring/scoring.js';

const TX = { timeout: 30_000, maxWait: 10_000 } as const;

const isDefectChoice = (choice: string | null | undefined) => choice === 'DEFECT' || choice === 'OTHERS';

/** What a reviewer or engineer may see of the inspection: their own scope, or the one it follows. */
const withPrevious = (scope: Prisma.InspectionWhereInput): Prisma.InspectionWhereInput =>
  // An empty scope (Super Admin) already covers everything. Inside OR, Prisma would drop the
  // empty branch and leave only the second one, which would wrongly narrow the result.
  Object.keys(scope).length === 0 ? scope : { OR: [scope, { reinspections: { some: scope } }] };

const spaceSelect = {
  id: true,
  name: true,
  questionCount: true,
  answeredCount: true,
  defectCount: true,
  actualScore: true,
  maxScore: true,
  rating: true,
  template: { select: { key: true, name: true } },
} satisfies Prisma.InspectionSpaceSelect;

type SpaceRecord = Prisma.InspectionSpaceGetPayload<{ select: typeof spaceSelect }>;

const toSpaceSummary = (space: SpaceRecord): SpaceSummary => ({
  id: space.id,
  name: space.name,
  templateKey: space.template.key,
  templateName: space.template.name,
  questionCount: space.questionCount,
  answeredCount: space.answeredCount,
  defectCount: space.defectCount,
  actualScore: Number(space.actualScore),
  maxScore: Number(space.maxScore),
  rating: space.rating === null ? null : Number(space.rating),
});

const toAnswerView = (answer: {
  questionId: string;
  choice: string;
  defectLevel: number | null;
  remarks: string | null;
  score: Prisma.Decimal | null;
  maxScore: Prisma.Decimal | null;
}): AnswerView => ({
  questionId: answer.questionId,
  choice: answer.choice as AnswerChoice,
  defectLevel: answer.defectLevel,
  remarks: answer.remarks,
  score: answer.score === null ? null : Number(answer.score),
  maxScore: answer.maxScore === null ? null : Number(answer.maxScore),
});

/**
 * Carrying out an inspection: start, fill the checklist space by space, submit, review.
 * Scores are never accepted from a client; every one is calculated here by the scoring module.
 */
@Injectable()
export class InspectionWorkService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(ChecklistService) private readonly checklists: ChecklistService,
    @Inject(NotificationsService) private readonly notifications: NotificationsService,
    @Inject(ActivityLogService) private readonly activity: ActivityLogService,
    @Inject(FilesService) private readonly files: FilesService,
  ) {}

  /**
   * Attaches a photo to a question. `clientId` is chosen by the phone before it uploads:
   * the same photo sent again after a dropped connection is stored once.
   */
  async addPhoto(user: RequestUser, spaceId: string, questionId: string, body: unknown, clientId: string | null): Promise<PhotoView> {
    const file = this.files.check(body, IMAGE_TYPES);
    const photo = await this.prisma.$transaction(async (tx) => {
      const space = await this.findSpace(tx, user, spaceId);
      const inspection = await this.lockForEngineer(tx, user, space.inspectionId);
      if (clientId) {
        const sent = await tx.inspectionPhoto.findFirst({
          where: { clientId, spaceId, questionId },
          select: { id: true, createdAt: true, file: { select: { sizeBytes: true } } },
        });
        if (sent) return sent;
      }
      this.assertWorking(inspection.status);
      const question = await tx.checklistQuestion.count({ where: { id: questionId, templateId: space.templateId } });
      if (question === 0) throw AppException.notFound('Question not found');
      const existing = await tx.inspectionPhoto.count({ where: { spaceId, questionId } });
      if (existing >= MAX_PHOTOS_PER_QUESTION) {
        throw AppException.conflict(`A question can have at most ${MAX_PHOTOS_PER_QUESTION} photos. Remove one first.`);
      }
      const stored = await this.files.store(file, 'photos', user.id, tx);
      return tx.inspectionPhoto.create({
        data: { spaceId, questionId, fileId: stored.id, clientId, uploadedById: user.id },
        select: { id: true, createdAt: true, file: { select: { sizeBytes: true } } },
      });
    }, TX);
    return { id: photo.id, sizeBytes: photo.file.sizeBytes, createdAt: photo.createdAt.toISOString(), suggestion: null };
  }

  async removePhoto(user: RequestUser, photoId: string): Promise<void> {
    const fileId = await this.prisma.$transaction(async (tx) => {
      const photo = await tx.inspectionPhoto.findFirst({
        where: { id: photoId, space: { inspection: inspectionScope(user) } },
        select: { fileId: true, space: { select: { inspectionId: true } } },
      });
      if (!photo) throw AppException.notFound('Photo not found');
      const inspection = await this.lockForEngineer(tx, user, photo.space.inspectionId);
      this.assertWorking(inspection.status);
      await tx.inspectionPhoto.delete({ where: { id: photoId } });
      return photo.fileId;
    }, TX);
    await this.files.remove(fileId);
  }

  /** The image itself, for anyone who may see the inspection. */
  async photoContent(user: RequestUser, photoId: string): Promise<{ body: Buffer; contentType: string }> {
    // Someone working on or reviewing a re-inspection also sees the photos of the inspection it follows.
    const photo = await this.prisma.inspectionPhoto.findFirst({
      where: { id: photoId, space: { inspection: withPrevious(inspectionScope(user)) } },
      select: { fileId: true },
    });
    if (!photo) throw AppException.notFound('Photo not found');
    return this.files.read(photo.fileId);
  }

  async progress(user: RequestUser, inspectionId: string): Promise<ChecklistProgress> {
    const inspection = await this.prisma.inspection.findFirst({
      where: { AND: [{ id: inspectionId }, inspectionScope(user)] },
      select: {
        id: true,
        code: true,
        kind: true,
        status: true,
        overallRating: true,
        returnNote: true,
        submittedAt: true,
        reviewedBy: { select: { name: true } },
        checklistVersion: { select: { versionNo: true, name: true } },
        spaces: { orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }], select: spaceSelect },
        parent: { select: { id: true, code: true, spaces: { select: { defectCount: true } } } },
      },
    });
    if (!inspection) throw AppException.notFound('Inspection not found');
    const isReinspection = inspection.kind === 'REINSPECTION';

    const spaces = inspection.spaces.map(toSpaceSummary);
    const questionCount = spaces.reduce((sum, space) => sum + space.questionCount, 0);
    const answeredCount = spaces.reduce((sum, space) => sum + space.answeredCount, 0);
    const isEngineer = user.role === 'ENGINEER';
    const isReviewer = user.role === 'SUPER_ADMIN' || user.role === 'ADMIN';
    const working = inspection.status === 'IN_PROGRESS';

    return {
      inspectionId: inspection.id,
      inspectionCode: inspection.code,
      status: inspection.status as InspectionStatus,
      checklist: inspection.checklistVersion,
      spaces,
      questionCount,
      answeredCount,
      overallRating: inspection.overallRating === null ? null : Number(inspection.overallRating),
      returnNote: working ? inspection.returnNote : null,
      submittedAt: inspection.submittedAt?.toISOString() ?? null,
      reviewedBy: inspection.reviewedBy?.name ?? null,
      kind: inspection.kind,
      previous:
        isReinspection && inspection.parent
          ? {
              id: inspection.parent.id,
              code: inspection.parent.code,
              spaceCount: inspection.parent.spaces.length,
              defectCount: inspection.parent.spaces.reduce((sum, space) => sum + space.defectCount, 0),
            }
          : null,
      permissions: {
        start: isEngineer && inspection.status === 'ASSIGNED',
        edit: isEngineer && working,
        editSpaces: isEngineer && working && !isReinspection,
        submit: isEngineer && working && spaces.length > 0 && answeredCount === questionCount,
        review: isReviewer && (inspection.status === 'SUBMITTED' || inspection.status === 'UNDER_REVIEW'),
      },
    };
  }

  /** The assigned engineer starts work: the checklist version is fixed and the spaces are created. */
  async start(user: RequestUser, inspectionId: string, input: StartInspectionRequest, ip: string | null): Promise<ChecklistProgress> {
    const version = await this.checklists.current();
    const wanted = input.spaces ?? version.rules.defaultSpaces;
    const templates = new Map(version.templates.map((template) => [template.key, template]));
    wanted.forEach((space, index) => {
      if (!templates.has(space.templateKey)) {
        throw AppException.validation([{ path: `spaces.${index}.templateKey`, message: 'Choose one of the checklists' }]);
      }
    });

    const started = await this.prisma.$transaction(async (tx) => {
      const inspection = await this.lockForEngineer(tx, user, inspectionId);
      if (inspection.status !== 'ASSIGNED') {
        throw AppException.conflict(
          inspection.status === 'IN_PROGRESS' ? 'This inspection has already been started.' : 'This inspection cannot be started.',
        );
      }
      if (inspection.kind === 'REINSPECTION') return this.startFromPrevious(tx, inspection);
      await tx.inspectionSpace.createMany({
        data: wanted.map((space, index) => {
          const template = templates.get(space.templateKey)!;
          return {
            inspectionId,
            templateId: template.id,
            name: space.name,
            sortOrder: index,
            questionCount: template.questionCount,
          };
        }),
      });
      await tx.inspection.update({
        where: { id: inspectionId },
        data: { status: 'IN_PROGRESS', startedAt: new Date(), checklistVersionId: version.id, returnNote: null },
      });
      // Every space starts with its full maximum and no score, as a blank sheet does in the workbook.
      const spaces = await tx.inspectionSpace.findMany({ where: { inspectionId }, select: { id: true } });
      for (const space of spaces) await this.rescoreSpace(tx, space.id);
      await this.rescoreInspection(tx, inspectionId);
      return { spaces: wanted.length, copiedFrom: null as string | null };
    }, TX);

    await this.activity.record({
      actorId: user.id,
      action: 'inspection.started',
      entityType: 'inspection',
      entityId: inspectionId,
      metadata: started.copiedFrom
        ? { spaces: started.spaces, copiedFrom: started.copiedFrom }
        : { checklistVersion: version.versionNo, spaces: started.spaces },
      ip,
    });
    return this.progress(user, inspectionId);
  }

  /**
   * A re-inspection starts as a copy of the inspection it follows: the same spaces, the same
   * checklist version and the same answers. The engineer then changes what has changed.
   * The earlier inspection is only read; nothing in it is touched.
   */
  private async startFromPrevious(
    tx: Prisma.TransactionClient,
    inspection: { id: string; parentInspectionId: string | null },
  ): Promise<{ spaces: number; copiedFrom: string | null }> {
    const previous = inspection.parentInspectionId
      ? await tx.inspection.findUnique({
          where: { id: inspection.parentInspectionId },
          select: { id: true, code: true, checklistVersionId: true, _count: { select: { spaces: true } } },
        })
      : null;
    if (!previous?.checklistVersionId || previous._count.spaces === 0) {
      throw AppException.conflict('The inspection this re-inspection follows has no answers to start from.');
    }
    await tx.$executeRaw`
      INSERT INTO inspection_spaces (inspection_id, template_id, name, sort_order, question_count, details, updated_at)
      SELECT ${inspection.id}::uuid, template_id, name, sort_order, question_count, details, CURRENT_TIMESTAMP
      FROM inspection_spaces WHERE inspection_id = ${previous.id}::uuid
    `;
    await tx.$executeRaw`
      INSERT INTO inspection_answers (space_id, question_id, choice, defect_level, remarks, score, max_score, answered_by_id, updated_at)
      SELECT n.id, a.question_id, a.choice, a.defect_level, a.remarks, a.score, a.max_score, a.answered_by_id, CURRENT_TIMESTAMP
      FROM inspection_answers a
      JOIN inspection_spaces o ON o.id = a.space_id
      JOIN inspection_spaces n ON n.inspection_id = ${inspection.id}::uuid AND n.name = o.name
      WHERE o.inspection_id = ${previous.id}::uuid
    `;
    await tx.inspection.update({
      where: { id: inspection.id },
      data: { status: 'IN_PROGRESS', startedAt: new Date(), checklistVersionId: previous.checklistVersionId, returnNote: null },
    });
    const spaces = await tx.inspectionSpace.findMany({ where: { inspectionId: inspection.id }, select: { id: true } });
    for (const space of spaces) await this.rescoreSpace(tx, space.id);
    await this.rescoreInspection(tx, inspection.id);
    return { spaces: spaces.length, copiedFrom: previous.code };
  }

  async addSpace(user: RequestUser, inspectionId: string, input: SpaceInput): Promise<ChecklistProgress> {
    await this.prisma.$transaction(async (tx) => {
      const inspection = await this.lockForEngineer(tx, user, inspectionId);
      this.assertWorking(inspection.status);
      this.assertSpacesOpen(inspection.kind);
      const template = await tx.checklistTemplate.findFirst({
        where: { versionId: inspection.checklistVersionId ?? undefined, key: input.templateKey },
        select: { id: true, questionCount: true },
      });
      if (!template) throw AppException.validation([{ path: 'templateKey', message: 'Choose one of the checklists' }]);

      const existing = await tx.inspectionSpace.findMany({ where: { inspectionId }, select: { name: true, sortOrder: true } });
      this.assertNameFree(existing, input.name);
      const space = await tx.inspectionSpace.create({
        data: {
          inspectionId,
          templateId: template.id,
          name: input.name,
          sortOrder: existing.reduce((max, item) => Math.max(max, item.sortOrder + 1), 0),
          questionCount: template.questionCount,
        },
        select: { id: true },
      });
      await this.rescoreSpace(tx, space.id);
      await this.rescoreInspection(tx, inspectionId);
    }, TX);
    return this.progress(user, inspectionId);
  }

  async renameSpace(user: RequestUser, spaceId: string, name: string): Promise<ChecklistProgress> {
    const inspectionId = await this.prisma.$transaction(async (tx) => {
      const space = await this.findSpace(tx, user, spaceId);
      const inspection = await this.lockForEngineer(tx, user, space.inspectionId);
      this.assertWorking(inspection.status);
      this.assertSpacesOpen(inspection.kind);
      const others = await tx.inspectionSpace.findMany({
        where: { inspectionId: space.inspectionId, id: { not: spaceId } },
        select: { name: true },
      });
      this.assertNameFree(others, name);
      await tx.inspectionSpace.update({ where: { id: spaceId }, data: { name } });
      return space.inspectionId;
    }, TX);
    return this.progress(user, inspectionId);
  }

  /** Removes a space and every answer in it. */
  async removeSpace(user: RequestUser, spaceId: string, ip: string | null): Promise<ChecklistProgress> {
    const removed = await this.prisma.$transaction(async (tx) => {
      const space = await this.findSpace(tx, user, spaceId);
      const inspection = await this.lockForEngineer(tx, user, space.inspectionId);
      this.assertWorking(inspection.status);
      this.assertSpacesOpen(inspection.kind);
      const photos = await tx.inspectionPhoto.findMany({ where: { spaceId }, select: { fileId: true } });
      const pictures = await tx.spacePicture.findMany({ where: { spaceId }, select: { fileId: true } });
      await tx.inspectionSpace.delete({ where: { id: spaceId } });
      await this.rescoreInspection(tx, space.inspectionId);
      return { ...space, fileIds: [...photos, ...pictures].map((photo) => photo.fileId) };
    }, TX);
    // The photo rows went with the space; their stored images go now.
    for (const fileId of removed.fileIds) await this.files.remove(fileId);

    await this.activity.record({
      actorId: user.id,
      action: 'inspection.space_removed',
      entityType: 'inspection',
      entityId: removed.inspectionId,
      metadata: { name: removed.name, answers: removed.answeredCount },
      ip,
    });
    return this.progress(user, removed.inspectionId);
  }

  async spaceDetail(user: RequestUser, spaceId: string): Promise<SpaceDetail> {
    const space = await this.prisma.inspectionSpace.findFirst({
      where: { id: spaceId, inspection: inspectionScope(user) },
      select: {
        ...spaceSelect,
        templateId: true,
        inspection: { select: { id: true, code: true, status: true, kind: true, parentInspectionId: true } },
        answers: { select: { questionId: true, choice: true, defectLevel: true, remarks: true, score: true, maxScore: true } },
        photos: {
          orderBy: { createdAt: 'asc' },
          select: {
            id: true,
            questionId: true,
            createdAt: true,
            file: { select: { sizeBytes: true } },
            suggestions: { orderBy: { createdAt: 'desc' }, take: 1, select: suggestionSelect },
          },
        },
      },
    });
    if (!space) throw AppException.notFound('Space not found');

    const questions = await this.prisma.checklistQuestion.findMany({
      where: { templateId: space.templateId },
      orderBy: { sortOrder: 'asc' },
      select: { id: true, sourceNo: true, parameter: true, defectCategory: true, text: true, severity: true, levels: true },
    });
    const levelsOf = new Map(questions.map((question) => [question.id, question.levels]));

    const photos = new Map<string, PhotoView[]>();
    for (const photo of space.photos) {
      const list = photos.get(photo.questionId) ?? [];
      const [suggestion] = photo.suggestions;
      list.push({
        id: photo.id,
        sizeBytes: photo.file.sizeBytes,
        createdAt: photo.createdAt.toISOString(),
        suggestion: suggestion ? toSuggestionView(suggestion, levelsOf.get(photo.questionId)) : null,
      });
      photos.set(photo.questionId, list);
    }
    const answers = new Map(space.answers.map((answer) => [answer.questionId, toAnswerView(answer)]));

    // In a re-inspection each question that had a defect last time shows what was recorded then.
    const previous = new Map<string, PreviousAnswer>();
    if (space.inspection.kind === 'REINSPECTION' && space.inspection.parentInspectionId) {
      const earlier = await this.prisma.inspectionSpace.findFirst({
        where: { inspectionId: space.inspection.parentInspectionId, name: space.name },
        select: {
          answers: {
            where: { choice: { in: ['DEFECT', 'OTHERS'] } },
            select: { questionId: true, choice: true, defectLevel: true, remarks: true },
          },
          photos: {
            orderBy: { createdAt: 'asc' },
            select: { id: true, questionId: true, createdAt: true, file: { select: { sizeBytes: true } } },
          },
        },
      });
      for (const answer of earlier?.answers ?? []) {
        previous.set(answer.questionId, {
          choice: answer.choice as AnswerChoice,
          defectLevel: answer.defectLevel,
          label: answerLabel(answer.choice, answer.defectLevel, levelsOf.get(answer.questionId)),
          remarks: answer.remarks,
          photos: (earlier?.photos ?? [])
            .filter((photo) => photo.questionId === answer.questionId)
            .map((photo) => ({ id: photo.id, sizeBytes: photo.file.sizeBytes, createdAt: photo.createdAt.toISOString() })),
        });
      }
    }

    // Questions keep the workbook's order; a parameter's section starts where it first appears.
    const parameters: SpaceDetail['parameters'] = [];
    const byName = new Map<string, QuestionView[]>();
    for (const question of questions) {
      let list = byName.get(question.parameter);
      if (!list) {
        list = [];
        byName.set(question.parameter, list);
        parameters.push({ name: question.parameter, questions: list });
      }
      list.push({
        id: question.id,
        no: question.sourceNo,
        text: question.text,
        severity: question.severity as Severity,
        defectCategory: question.defectCategory,
        levels: question.levels as string[],
        answer: answers.get(question.id) ?? null,
        photos: photos.get(question.id) ?? [],
        previous: previous.get(question.id) ?? null,
      });
    }

    return {
      ...toSpaceSummary(space),
      inspectionId: space.inspection.id,
      inspectionCode: space.inspection.code,
      inspectionStatus: space.inspection.status as InspectionStatus,
      editable: user.role === 'ENGINEER' && space.inspection.status === 'IN_PROGRESS',
      recheckCount: previous.size,
      parameters,
    };
  }

  /** Saves, changes or clears answers in one space, then recalculates the space and the property rating. */
  async saveAnswers(
    user: RequestUser,
    spaceId: string,
    input: SaveAnswersRequest,
    /** Runs in the same transaction after the answers are saved, so both happen or neither does. */
    alongside?: (tx: Prisma.TransactionClient) => Promise<void>,
  ): Promise<SaveAnswersResult> {
    return this.prisma.$transaction(async (tx) => {
      const space = await this.findSpace(tx, user, spaceId);
      const inspection = await this.lockForEngineer(tx, user, space.inspectionId);
      this.assertWorking(inspection.status);

      const ids = input.answers.map((answer) => answer.questionId);
      const questions = new Map(
        (
          await tx.checklistQuestion.findMany({
            where: { id: { in: ids }, templateId: space.templateId },
            select: { id: true, weight: true, levelCount: true, levels: true },
          })
        ).map((question) => [question.id, question]),
      );

      const clears: string[] = [];
      for (const [index, answer] of input.answers.entries()) {
        const question = questions.get(answer.questionId);
        if (!question) {
          throw AppException.validation([
            { path: `answers.${index}.questionId`, message: 'This question is not part of this space’s checklist' },
          ]);
        }
        if (answer.choice === null) {
          clears.push(answer.questionId);
          continue;
        }
        const worded = (question.levels as string[]).length;
        if (answer.choice === 'DEFECT' && (answer.defectLevel ?? 0) > worded) {
          throw AppException.validation([
            { path: `answers.${index}.defectLevel`, message: `This question has ${worded} defect ${worded === 1 ? 'level' : 'levels'}` },
          ]);
        }
        const defectLevel = answer.choice === 'DEFECT' ? (answer.defectLevel ?? null) : null;
        const scored = scoreAnswer(Number(question.weight), question.levelCount, { choice: answer.choice, defectLevel });
        const data = {
          choice: answer.choice,
          defectLevel,
          score: scored.score === null ? null : roundTo(scored.score, 6),
          maxScore: scored.maxScore,
          answeredById: user.id,
          answeredAt: new Date(),
          // Remarks left out of the request are kept; an empty value clears them.
          ...(answer.remarks !== undefined ? { remarks: answer.remarks } : {}),
        };
        await tx.inspectionAnswer.upsert({
          where: { spaceId_questionId: { spaceId, questionId: answer.questionId } },
          create: { spaceId, questionId: answer.questionId, ...data },
          update: data,
        });
      }
      if (clears.length > 0) {
        await tx.inspectionAnswer.deleteMany({ where: { spaceId, questionId: { in: clears } } });
      }

      await this.rescoreSpace(tx, spaceId);
      const overall = await this.rescoreInspection(tx, space.inspectionId);
      await alongside?.(tx);
      const [summary, saved] = await Promise.all([
        tx.inspectionSpace.findUniqueOrThrow({ where: { id: spaceId }, select: spaceSelect }),
        tx.inspectionAnswer.findMany({
          where: { spaceId, questionId: { in: ids } },
          select: { questionId: true, choice: true, defectLevel: true, remarks: true, score: true, maxScore: true },
        }),
      ]);
      const byQuestion = new Map(saved.map((answer) => [answer.questionId, toAnswerView(answer)]));
      return {
        space: toSpaceSummary(summary),
        overallRating: overall,
        answers: ids.map((questionId) => ({ questionId, answer: byQuestion.get(questionId) ?? null })),
      };
    }, TX);
  }

  /**
   * A re-inspection beside the inspection it follows: for every question that had a defect
   * then or has one now, what was recorded each time and what became of it.
   */
  private readonly listeners: Array<(inspectionId: string, userId: string) => Promise<void>> = [];

  /**
   * Registers something to be told when an inspection is submitted or approved. The reports
   * module uses it to create the report by itself; this service knows nothing about reports.
   */
  whenReportable(listener: (inspectionId: string, userId: string) => Promise<void>): void {
    this.listeners.push(listener);
  }

  /** Waits for the listeners, so the report is already queued when the screen asks for it next. */
  private async announce(inspectionId: string, userId: string): Promise<void> {
    for (const listener of this.listeners) {
      // A listener's trouble never undoes a submission or an approval.
      await listener(inspectionId, userId).catch(() => undefined);
    }
  }

  comparison(user: RequestUser, inspectionId: string): Promise<ReinspectionComparison> {
    return this.compare({ AND: [{ id: inspectionId }, inspectionScope(user)] });
  }

  /** The same comparison for the report worker. Access was checked when the report was requested. */
  comparisonFor(inspectionId: string): Promise<ReinspectionComparison> {
    return this.compare({ id: inspectionId });
  }

  private async compare(where: Prisma.InspectionWhereInput): Promise<ReinspectionComparison> {
    const answerSelect = { questionId: true, choice: true, defectLevel: true, remarks: true } as const;
    const spacesSelect = {
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      select: { name: true, templateId: true, rating: true, answers: { select: answerSelect } },
    } satisfies Prisma.Inspection$spacesArgs;
    const inspection = await this.prisma.inspection.findFirst({
      where,
      select: {
        id: true,
        code: true,
        kind: true,
        overallRating: true,
        spaces: spacesSelect,
        parent: { select: { id: true, code: true, overallRating: true, completedAt: true, spaces: spacesSelect } },
      },
    });
    if (!inspection) throw AppException.notFound('Inspection not found');
    if (inspection.kind !== 'REINSPECTION' || !inspection.parent) {
      throw AppException.conflict('Only a re-inspection can be compared with the inspection before it.');
    }
    const { parent } = inspection;
    // Before the engineer starts, the re-inspection has no answers of its own: compare the earlier one with itself.
    const started = inspection.spaces.length > 0;

    const templateIds = [...new Set(parent.spaces.map((space) => space.templateId))];
    const questions = await this.prisma.checklistQuestion.findMany({
      where: { templateId: { in: templateIds } },
      orderBy: { sortOrder: 'asc' },
      select: { id: true, templateId: true, sourceNo: true, parameter: true, text: true, severity: true, levels: true },
    });

    const totals = { previousDefects: 0, resolved: 0, open: 0, changed: 0, added: 0 };
    const describe = (answer: { choice: string; defectLevel: number | null; remarks: string | null }, levels: unknown) => ({
      label: answerLabel(answer.choice, answer.defectLevel, levels),
      remarks: answer.remarks,
    });
    const spaces = parent.spaces.map((before) => {
      const now = inspection.spaces.find((space) => space.name === before.name);
      const earlier = new Map(before.answers.map((answer) => [answer.questionId, answer]));
      const current = new Map((started ? (now?.answers ?? []) : before.answers).map((answer) => [answer.questionId, answer]));
      const items: ComparisonItem[] = [];
      for (const question of questions) {
        if (question.templateId !== before.templateId) continue;
        const was = earlier.get(question.id);
        const is = current.get(question.id);
        const wasDefect = isDefectChoice(was?.choice);
        const isDefect = isDefectChoice(is?.choice);
        if (!wasDefect && !isDefect) continue;
        let outcome: ComparisonOutcome;
        if (wasDefect && !isDefect) outcome = 'RESOLVED';
        else if (!wasDefect) outcome = 'NEW';
        else outcome = was?.choice === is?.choice && was?.defectLevel === is?.defectLevel ? 'OPEN' : 'CHANGED';
        if (wasDefect) totals.previousDefects++;
        if (outcome === 'RESOLVED') totals.resolved++;
        else if (outcome === 'OPEN') totals.open++;
        else if (outcome === 'CHANGED') totals.changed++;
        else totals.added++;
        items.push({
          questionId: question.id,
          no: question.sourceNo,
          parameter: question.parameter,
          text: question.text,
          severity: question.severity as Severity,
          outcome,
          previous: was && wasDefect ? describe(was, question.levels) : null,
          // A fixed item keeps its old remark unless the engineer wrote a new one; repeating
          // the description of the defect beside "Satisfactory" would only confuse.
          current: is
            ? describe(outcome === 'RESOLVED' && is.remarks === was?.remarks ? { ...is, remarks: null } : is, question.levels)
            : null,
        });
      }
      return {
        name: before.name,
        previousRating: before.rating === null ? null : Number(before.rating),
        rating: !started || !now || now.rating === null ? null : Number(now.rating),
        items,
      };
    });

    return {
      inspectionId: inspection.id,
      inspectionCode: inspection.code,
      previous: {
        id: parent.id,
        code: parent.code,
        overallRating: parent.overallRating === null ? null : Number(parent.overallRating),
        completedAt: parent.completedAt?.toISOString() ?? null,
      },
      overallRating: !started || inspection.overallRating === null ? null : Number(inspection.overallRating),
      totals,
      spaces,
    };
  }

  /** Submits for review. Every question in every space must be answered first. */
  async submit(user: RequestUser, inspectionId: string, ip: string | null): Promise<ChecklistProgress> {
    await this.prisma.$transaction(async (tx) => {
      const inspection = await this.lockForEngineer(tx, user, inspectionId);
      this.assertWorking(inspection.status);

      // Recalculate everything from the answers, so the stored result does not depend on any earlier step.
      const spaces = await tx.inspectionSpace.findMany({ where: { inspectionId }, select: { id: true } });
      if (spaces.length === 0) throw AppException.conflict('Add at least one space before submitting.');
      for (const space of spaces) await this.rescoreSpace(tx, space.id);
      await this.rescoreInspection(tx, inspectionId);

      const incomplete = (
        await tx.inspectionSpace.findMany({
          where: { inspectionId },
          orderBy: { sortOrder: 'asc' },
          select: { name: true, questionCount: true, answeredCount: true },
        })
      ).filter((space) => space.answeredCount < space.questionCount);
      if (incomplete.length > 0) {
        const missing = incomplete.reduce((sum, space) => sum + space.questionCount - space.answeredCount, 0);
        throw AppException.conflict(
          `${missing} ${missing === 1 ? 'question is' : 'questions are'} not answered yet. Answer every question, or mark it Not applicable, before submitting.`,
          incomplete.map((space) => ({
            path: space.name,
            message: `${space.questionCount - space.answeredCount} of ${space.questionCount} not answered`,
          })),
        );
      }

      await tx.inspection.update({
        where: { id: inspectionId },
        data: { status: 'SUBMITTED', submittedAt: new Date(), returnNote: null },
      });
      const reviewers = inspection.unit
        ? inspection.unit.project.admins.map((admin) => admin.userId)
        : inspection.booking?.assignedAdminId
          ? [inspection.booking.assignedAdminId]
          : [];
      await this.notifications.create(
        tx,
        reviewers.map(
          (userId): NotificationEntry => ({
            userId,
            type: 'INSPECTION_SUBMITTED',
            title: 'Inspection submitted for review',
            body: `${inspection.code} was submitted by ${user.name}.`,
            entityType: 'inspection',
            entityId: inspectionId,
          }),
        ),
      );
    }, TX);

    await this.activity.record({ actorId: user.id, action: 'inspection.submitted', entityType: 'inspection', entityId: inspectionId, ip });
    await this.announce(inspectionId, user.id);
    return this.progress(user, inspectionId);
  }

  /** A reviewer accepts a submitted inspection. Its rating becomes final. */
  async approve(user: RequestUser, inspectionId: string, ip: string | null): Promise<ChecklistProgress> {
    await this.review(user, inspectionId, (code) => ({
      data: { status: 'COMPLETED', completedAt: new Date(), reviewedAt: new Date(), reviewedById: user.id },
      notification: {
        type: 'INSPECTION_COMPLETED',
        title: 'Inspection approved',
        body: `${code} was reviewed and marked completed by ${user.name}.`,
      },
    }));
    await this.activity.record({ actorId: user.id, action: 'inspection.approved', entityType: 'inspection', entityId: inspectionId, ip });
    await this.announce(inspectionId, user.id);
    return this.progress(user, inspectionId);
  }

  /** A reviewer sends a submitted inspection back to the engineer with a note. */
  async returnForCorrection(user: RequestUser, inspectionId: string, note: string, ip: string | null): Promise<ChecklistProgress> {
    await this.review(user, inspectionId, (code) => ({
      data: { status: 'IN_PROGRESS', submittedAt: null, returnNote: note, reviewedAt: new Date(), reviewedById: user.id },
      notification: {
        type: 'INSPECTION_RETURNED',
        title: 'Inspection sent back for correction',
        body: `${code}: ${note}`,
      },
    }));
    await this.activity.record({ actorId: user.id, action: 'inspection.returned', entityType: 'inspection', entityId: inspectionId, ip });
    return this.progress(user, inspectionId);
  }

  private async review(
    user: RequestUser,
    inspectionId: string,
    change: (code: string) => {
      data: Prisma.InspectionUncheckedUpdateInput;
      notification: Pick<NotificationEntry, 'type' | 'title' | 'body'>;
    },
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM inspections WHERE id = ${inspectionId}::uuid FOR UPDATE`;
      const inspection = await tx.inspection.findFirst({
        where: { AND: [{ id: inspectionId }, inspectionScope(user)] },
        select: {
          code: true,
          status: true,
          kind: true,
          parentInspectionId: true,
          assignments: { where: { unassignedAt: null }, take: 1, select: { engineerId: true } },
        },
      });
      if (!inspection) throw AppException.notFound('Inspection not found');
      if (inspection.status !== 'SUBMITTED' && inspection.status !== 'UNDER_REVIEW') {
        throw AppException.conflict('Only a submitted inspection can be reviewed.');
      }
      const { data, notification } = change(inspection.code);
      await tx.inspection.update({ where: { id: inspectionId }, data });
      // An approved re-inspection closes the request: the inspection it follows is Completed again.
      if (data.status === 'COMPLETED' && inspection.kind === 'REINSPECTION' && inspection.parentInspectionId) {
        await tx.inspection.updateMany({
          where: { id: inspection.parentInspectionId, status: 'REINSPECTION_REQUIRED' },
          data: { status: 'COMPLETED' },
        });
      }
      const engineerId = inspection.assignments[0]?.engineerId;
      if (engineerId) {
        await this.notifications.create(tx, [
          { userId: engineerId, entityType: 'inspection', entityId: inspectionId, ...notification },
        ]);
      }
    }, TX);
  }

  /**
   * Locks the inspection row and returns it, but only for the engineer it is assigned to.
   * Anyone else, including an engineer it was assigned to earlier, gets "not found".
   */
  private async lockForEngineer(tx: Prisma.TransactionClient, user: RequestUser, inspectionId: string) {
    await tx.$queryRaw`SELECT id FROM inspections WHERE id = ${inspectionId}::uuid FOR UPDATE`;
    const inspection = await tx.inspection.findFirst({
      where: { id: inspectionId, assignments: { some: { engineerId: user.id, unassignedAt: null } } },
      select: {
        id: true,
        code: true,
        kind: true,
        parentInspectionId: true,
        status: true,
        checklistVersionId: true,
        unit: { select: { project: { select: { admins: { select: { userId: true } } } } } },
        booking: { select: { assignedAdminId: true } },
      },
    });
    if (!inspection || user.role !== 'ENGINEER') throw AppException.notFound('Inspection not found');
    return inspection;
  }

  private async findSpace(tx: Prisma.TransactionClient, user: RequestUser, spaceId: string) {
    const space = await tx.inspectionSpace.findFirst({
      where: { id: spaceId, inspection: inspectionScope(user) },
      select: { id: true, name: true, inspectionId: true, templateId: true, answeredCount: true },
    });
    if (!space) throw AppException.notFound('Space not found');
    return space;
  }

  private assertWorking(status: string): void {
    if (status !== 'IN_PROGRESS') {
      throw AppException.conflict(
        status === 'ASSIGNED'
          ? 'Start the inspection first.'
          : 'This inspection is not open for changes. A submitted inspection can be changed only if the reviewer sends it back.',
      );
    }
  }

  private assertSpacesOpen(kind: string): void {
    if (kind === 'REINSPECTION') {
      throw AppException.conflict('A re-inspection keeps the spaces of the inspection it follows, so the two can be compared.');
    }
  }

  private assertNameFree(spaces: Array<{ name: string }>, name: string): void {
    if (spaces.some((space) => space.name.toLowerCase() === name.toLowerCase())) {
      throw AppException.conflict('This inspection already has a space with that name', [
        { path: 'name', message: 'This inspection already has a space with that name' },
      ]);
    }
  }

  /** Recalculates one space from its answers. */
  private async rescoreSpace(tx: Prisma.TransactionClient, spaceId: string): Promise<void> {
    const space = await tx.inspectionSpace.findUniqueOrThrow({
      where: { id: spaceId },
      select: { templateId: true, inspection: { select: { checklistVersion: { select: { rules: true } } } } },
    });
    const rules = space.inspection.checklistVersion?.rules as unknown as ChecklistRules | undefined;
    if (!rules) throw new Error(`Space ${spaceId} belongs to an inspection without a checklist version`);

    const questions = await tx.checklistQuestion.findMany({
      where: { templateId: space.templateId },
      select: { weight: true, levelCount: true, answers: { where: { spaceId }, select: { choice: true, defectLevel: true } } },
    });
    const result = scoreSpace(
      questions.map((question) => ({
        weight: Number(question.weight),
        levelCount: question.levelCount,
        answer: question.answers[0] ?? null,
      })),
      rules.maximumStars,
    );
    await tx.inspectionSpace.update({
      where: { id: spaceId },
      data: {
        answeredCount: result.answeredCount,
        defectCount: result.defectCount,
        actualScore: roundTo(result.actualScore, 4),
        maxScore: roundTo(result.maxScore, 4),
        rating: result.rating === null ? null : roundTo(result.rating, 6),
      },
    });
  }

  /** The property's rating: the average of its spaces' ratings. */
  private async rescoreInspection(tx: Prisma.TransactionClient, inspectionId: string): Promise<number | null> {
    const spaces = await tx.inspectionSpace.findMany({
      where: { inspectionId },
      select: { actualScore: true, maxScore: true, rating: true },
    });
    const overall = overallRating(spaces.map((space) => (space.rating === null ? null : Number(space.rating))));
    const rounded = overall === null ? null : roundTo(overall, 3);
    await tx.inspection.update({
      where: { id: inspectionId },
      data: {
        actualScore: roundTo(spaces.reduce((sum, space) => sum + Number(space.actualScore), 0), 4),
        maxScore: roundTo(spaces.reduce((sum, space) => sum + Number(space.maxScore), 0), 4),
        overallRating: rounded,
      },
    });
    return rounded;
  }
}
