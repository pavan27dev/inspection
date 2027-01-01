import { ANSWER_CHOICE_LABELS, type AiConfidence, type AiDecision, type AiSuggestionView, type AnswerChoice } from '@hi/contracts';
import type { Prisma } from '../../generated/prisma/client.js';

/** An answer in the checklist's own words: the defect description for a defect, the plain label otherwise. */
export function answerLabel(choice: string, defectLevel: number | null, levels: unknown): string {
  if (choice === 'DEFECT') return (levels as string[])[(defectLevel ?? 1) - 1] ?? 'Defect';
  return ANSWER_CHOICE_LABELS[choice as AnswerChoice];
}

export const suggestionSelect = {
  id: true,
  photoId: true,
  suggestedChoice: true,
  suggestedLevel: true,
  description: true,
  confidence: true,
  imageNote: true,
  decision: true,
  decidedAt: true,
  createdAt: true,
} satisfies Prisma.AiSuggestionSelect;

export type SuggestionRecord = Prisma.AiSuggestionGetPayload<{ select: typeof suggestionSelect }>;

export function toSuggestionView(record: SuggestionRecord, levels: unknown): AiSuggestionView {
  return {
    id: record.id,
    photoId: record.photoId,
    choice: record.suggestedChoice as AnswerChoice | null,
    defectLevel: record.suggestedLevel,
    label: record.suggestedChoice ? answerLabel(record.suggestedChoice, record.suggestedLevel, levels) : 'Could not tell from this photo',
    description: record.description,
    confidence: record.confidence as AiConfidence,
    imageNote: record.imageNote,
    decision: record.decision as AiDecision,
    decidedAt: record.decidedAt?.toISOString() ?? null,
    createdAt: record.createdAt.toISOString(),
  };
}
