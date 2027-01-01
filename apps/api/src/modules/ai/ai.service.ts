import { Inject, Injectable } from '@nestjs/common';
import type { AiDecisionRequest, AiDecisionResult, AiSuggestionView, AnswerInput, SaveAnswersResult } from '@hi/contracts';
import { AppException } from '../../common/app.exception.js';
import type { RequestUser } from '../../common/request.types.js';
import { PrismaService } from '../../infra/prisma/prisma.service.js';
import { ActivityLogService } from '../audit/activity-log.service.js';
import { FilesService } from '../files/files.service.js';
import { InspectionWorkService } from '../inspection-work/inspection-work.service.js';
import { suggestionSelect, toSuggestionView } from './suggestion-view.js';
import { VisionProvider } from './vision.provider.js';

/** A photo can be sent to the AI a few times (for example after a refusal), not without end. */
export const MAX_SUGGESTIONS_PER_PHOTO = 3;

/**
 * AI suggestions for photos. The AI only proposes. An answer changes when the assigned
 * engineer accepts or edits a suggestion, through the same code that saves any answer,
 * and the decision is stored with who made it and when.
 */
@Injectable()
export class AiService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(VisionProvider) private readonly vision: VisionProvider | null,
    @Inject(FilesService) private readonly files: FilesService,
    @Inject(InspectionWorkService) private readonly work: InspectionWorkService,
    @Inject(ActivityLogService) private readonly activity: ActivityLogService,
  ) {}

  get enabled(): boolean {
    return this.vision !== null;
  }

  /** Sends one photo, with its question, to the AI and stores what comes back as a pending suggestion. */
  async suggest(user: RequestUser, photoId: string): Promise<AiSuggestionView> {
    if (!this.vision) throw AppException.conflict('AI suggestions are not set up.');
    const photo = await this.prisma.inspectionPhoto.findFirst({
      // Only the engineer the inspection is assigned to now.
      where: { id: photoId, space: { inspection: { assignments: { some: { engineerId: user.id, unassignedAt: null } } } } },
      select: {
        id: true,
        fileId: true,
        space: { select: { name: true, inspection: { select: { id: true, status: true } } } },
        question: { select: { parameter: true, text: true, defectCategory: true, severity: true, levels: true } },
        _count: { select: { suggestions: true } },
      },
    });
    if (!photo || user.role !== 'ENGINEER') throw AppException.notFound('Photo not found');
    if (photo.space.inspection.status !== 'IN_PROGRESS') {
      throw AppException.conflict('AI suggestions can be asked for only while the inspection is in progress.');
    }
    if (photo._count.suggestions >= MAX_SUGGESTIONS_PER_PHOTO) {
      throw AppException.conflict(`This photo has already been checked ${MAX_SUGGESTIONS_PER_PHOTO} times. Answer the question yourself, or take another photo.`);
    }

    const file = await this.files.read(photo.fileId);
    const levels = photo.question.levels as string[];
    const raw = await this.vision.suggest({
      image: file.body,
      contentType: file.contentType,
      spaceName: photo.space.name,
      question: { ...photo.question, levels },
    });

    const record = await this.prisma.aiSuggestion.create({
      data: {
        photoId,
        provider: this.vision.name,
        model: raw.model,
        suggestedChoice: raw.choice,
        suggestedLevel: raw.choice === 'DEFECT' ? raw.defectLevel : null,
        description: raw.description,
        confidence: raw.confidence,
        imageNote: raw.imageNote,
        requestedById: user.id,
      },
      select: suggestionSelect,
    });
    return toSuggestionView(record, levels);
  }

  /** The engineer's decision on a suggestion. Accepting or editing saves the answer in the same transaction. */
  async decide(user: RequestUser, suggestionId: string, input: AiDecisionRequest, ip: string | null): Promise<AiDecisionResult> {
    const suggestion = await this.prisma.aiSuggestion.findFirst({
      where: {
        id: suggestionId,
        photo: { space: { inspection: { assignments: { some: { engineerId: user.id, unassignedAt: null } } } } },
      },
      select: {
        ...suggestionSelect,
        photo: {
          select: {
            questionId: true,
            spaceId: true,
            question: { select: { levels: true } },
            space: { select: { inspection: { select: { id: true, status: true } } } },
          },
        },
      },
    });
    if (!suggestion || user.role !== 'ENGINEER') throw AppException.notFound('Suggestion not found');
    if (suggestion.decision !== 'PENDING') throw AppException.conflict('This suggestion has already been decided.');
    const { photo } = suggestion;
    if (photo.space.inspection.status !== 'IN_PROGRESS') {
      throw AppException.conflict('This inspection is not open for changes.');
    }

    const decidedAt = new Date();
    const record = async (tx: Pick<PrismaService, 'aiSuggestion'>) => {
      // Guards against two decisions at once: only a pending suggestion can be decided.
      const { count } = await tx.aiSuggestion.updateMany({
        where: { id: suggestionId, decision: 'PENDING' },
        data: { decision: input.decision, decidedById: user.id, decidedAt },
      });
      if (count === 0) throw AppException.conflict('This suggestion has already been decided.');
    };

    let saved: SaveAnswersResult | null = null;
    if (input.decision === 'REJECTED') {
      await record(this.prisma);
    } else {
      let answer: AnswerInput;
      if (input.decision === 'ACCEPTED') {
        if (!suggestion.suggestedChoice) {
          throw AppException.conflict('There is nothing to accept: the AI could not tell from this photo.');
        }
        answer = {
          questionId: photo.questionId,
          choice: suggestion.suggestedChoice,
          defectLevel: suggestion.suggestedLevel,
          remarks: suggestion.description,
        };
      } else {
        answer = {
          questionId: photo.questionId,
          choice: input.choice ?? null,
          defectLevel: input.choice === 'DEFECT' ? (input.defectLevel ?? null) : null,
          ...(input.remarks !== undefined ? { remarks: input.remarks } : {}),
        };
      }
      // The same path as any answer: assigned engineer, inspection in progress, scored on the server.
      saved = await this.work.saveAnswers(user, photo.spaceId, { answers: [answer] }, (tx) => record(tx));
    }

    await this.activity.record({
      actorId: user.id,
      action: `ai_suggestion.${input.decision.toLowerCase()}`,
      entityType: 'inspection',
      entityId: photo.space.inspection.id,
      metadata: { suggestionId, questionId: photo.questionId },
      ip,
    });
    return {
      suggestion: toSuggestionView({ ...suggestion, decision: input.decision, decidedAt }, photo.question.levels),
      saved,
    };
  }
}
