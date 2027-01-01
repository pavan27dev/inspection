import { z } from 'zod';
import type { InspectionStatus } from './enums.js';
import type { AiSuggestionView, PreviousAnswer } from './followup.js';

export const SEVERITIES = ['SIGNIFICANT', 'MODERATE', 'AESTHETIC'] as const;
export type Severity = (typeof SEVERITIES)[number];
export const SEVERITY_LABELS: Record<Severity, string> = {
  SIGNIFICANT: 'Significant',
  MODERATE: 'Moderate',
  AESTHETIC: 'Aesthetic',
};

/** The four kinds of answer the workbook allows. A defect also carries its level. */
export const ANSWER_CHOICES = ['SATISFACTORY', 'DEFECT', 'OTHERS', 'NOT_APPLICABLE'] as const;
export type AnswerChoice = (typeof ANSWER_CHOICES)[number];
export const ANSWER_CHOICE_LABELS: Record<AnswerChoice, string> = {
  SATISFACTORY: 'Satisfactory',
  DEFECT: 'Defect',
  OTHERS: 'Others',
  NOT_APPLICABLE: 'Not applicable',
};

/** Names for the defect columns of the workbook, mildest first. */
export const DEFECT_LEVEL_NAMES = ['Slight', 'Noticeable', 'Widespread', 'Severe'] as const;

export const MAX_ANSWERS_PER_REQUEST = 300;
export const MAX_PHOTOS_PER_QUESTION = 6;
/** Photo formats the API accepts. The app converts whatever the camera gives it to JPEG first. */
export const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
/** A floor plan may also be a PDF. */
export const FLOOR_PLAN_TYPES = [...PHOTO_TYPES, 'application/pdf'] as const;

export interface PhotoView {
  id: string;
  sizeBytes: number;
  createdAt: string;
  /** The latest AI suggestion made from this photo, if one was asked for. */
  suggestion?: AiSuggestionView | null;
}

const spaceName = z.string().trim().min(1, 'Enter a name for the space').max(60, 'Use at most 60 characters');
const templateKey = z.string().trim().min(1, 'Choose a checklist').max(40);

export const spaceInputSchema = z.object({ name: spaceName, templateKey });
export type SpaceInput = z.infer<typeof spaceInputSchema>;

export const startInspectionSchema = z.object({
  /** The spaces to inspect. Left out, the inspection starts with the workbook's nine spaces. */
  spaces: z
    .array(spaceInputSchema)
    .min(1, 'Choose at least one space')
    .max(40, 'At most 40 spaces')
    .refine(
      (spaces) => new Set(spaces.map((space) => space.name.toLowerCase())).size === spaces.length,
      'Two spaces have the same name',
    )
    .optional(),
});
export type StartInspectionRequest = z.infer<typeof startInspectionSchema>;

export const renameSpaceSchema = z.object({ name: spaceName });

export const answerInputSchema = z
  .object({
    questionId: z.uuid(),
    /** Null clears the answer. */
    choice: z.enum(ANSWER_CHOICES).nullable(),
    /** 1 is the mildest defect level. Required with DEFECT and not allowed otherwise. */
    defectLevel: z.number().int().min(1).max(10).nullable().optional(),
    remarks: z
      .string()
      .trim()
      .max(1000, 'Use at most 1,000 characters')
      .transform((value) => (value === '' ? null : value))
      .nullable()
      .optional(),
  })
  .superRefine((value, ctx) => {
    if (value.choice === 'DEFECT' && !value.defectLevel) {
      ctx.addIssue({ code: 'custom', path: ['defectLevel'], message: 'Choose how severe the defect is' });
    }
    if (value.choice !== 'DEFECT' && value.defectLevel) {
      ctx.addIssue({ code: 'custom', path: ['defectLevel'], message: 'Only a defect has a level' });
    }
  });
export type AnswerInput = z.infer<typeof answerInputSchema>;

export const saveAnswersSchema = z.object({
  answers: z
    .array(answerInputSchema)
    .min(1, 'Nothing to save')
    .max(MAX_ANSWERS_PER_REQUEST)
    .refine(
      (answers) => new Set(answers.map((answer) => answer.questionId)).size === answers.length,
      'A question is answered twice',
    ),
});
export type SaveAnswersRequest = z.infer<typeof saveAnswersSchema>;

export const returnInspectionSchema = z.object({
  note: z.string().trim().min(5, 'Say what needs to be corrected').max(1000, 'Use at most 1,000 characters'),
});
export type ReturnInspectionRequest = z.infer<typeof returnInspectionSchema>;

export interface ChecklistTemplateInfo {
  key: string;
  name: string;
  questionCount: number;
}

export interface ChecklistInfo {
  versionNo: number;
  name: string;
  templates: ChecklistTemplateInfo[];
  /** The spaces a new inspection starts with unless the engineer changes them. */
  defaultSpaces: SpaceInput[];
}

export interface SpaceSummary {
  id: string;
  name: string;
  templateKey: string;
  templateName: string;
  questionCount: number;
  answeredCount: number;
  /** Answers that record a defect: a defect level or Others. */
  defectCount: number;
  actualScore: number;
  maxScore: number;
  /** Actual / Max x 5. Null while every answer so far is Not applicable. */
  rating: number | null;
}

export interface ChecklistProgress {
  inspectionId: string;
  inspectionCode: string;
  status: InspectionStatus;
  checklist: { versionNo: number; name: string } | null;
  spaces: SpaceSummary[];
  questionCount: number;
  answeredCount: number;
  /** The average of the space ratings. Final once the inspection is submitted. */
  overallRating: number | null;
  /** Why the reviewer sent the inspection back, while it is being corrected. */
  returnNote: string | null;
  submittedAt: string | null;
  reviewedBy: string | null;
  kind: 'INITIAL' | 'REINSPECTION';
  /** For a re-inspection: the inspection it follows, whose answers it starts from. */
  previous: { id: string; code: string; spaceCount: number; defectCount: number } | null;
  permissions: {
    start: boolean;
    edit: boolean;
    /** Adding, renaming and removing spaces. Not offered in a re-inspection, which keeps the same spaces. */
    editSpaces: boolean;
    submit: boolean;
    review: boolean;
  };
}

export interface AnswerView {
  questionId: string;
  choice: AnswerChoice;
  defectLevel: number | null;
  remarks: string | null;
  /** Null for Not applicable: the question leaves the score entirely. */
  score: number | null;
  maxScore: number | null;
}

export interface QuestionView {
  id: string;
  no: number;
  text: string;
  severity: Severity;
  defectCategory: string | null;
  /** Defect descriptions, mildest first. */
  levels: string[];
  answer: AnswerView | null;
  photos: PhotoView[];
  /** In a re-inspection: the defect recorded for this question last time, to be checked again. */
  previous?: PreviousAnswer | null;
}

export interface SpaceDetail extends SpaceSummary {
  inspectionId: string;
  inspectionCode: string;
  inspectionStatus: InspectionStatus;
  editable: boolean;
  /** How many questions had a defect at the previous inspection. Zero outside a re-inspection. */
  recheckCount: number;
  parameters: Array<{ name: string; questions: QuestionView[] }>;
}

export interface SaveAnswersResult {
  space: SpaceSummary;
  overallRating: number | null;
  answers: Array<{ questionId: string; answer: AnswerView | null }>;
}

/** The whole-star strip: the rating rounded to the nearest star, as the workbook draws it. */
export function wholeStars(rating: number): number {
  return Math.min(5, Math.max(0, Math.round(rating)));
}
