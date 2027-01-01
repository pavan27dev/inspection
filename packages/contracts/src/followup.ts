import { z } from 'zod';
import { ANSWER_CHOICES, type AnswerChoice, type PhotoView, type SaveAnswersResult, type Severity } from './checklist.js';
import type { InspectionStatus } from './enums.js';
import type { UploadedFileInfo } from './inspections.js';

// ---------------------------------------------------------------------------
// Water quality
// ---------------------------------------------------------------------------

/**
 * The readings an engineer records. Each has a value and a picture of the meter or test kit.
 * There are no limits here and no pass or fail: the product owner asked for readings only.
 */
export const WATER_PARAMETERS = ['PH', 'TDS', 'HARDNESS', 'CHLORINE'] as const;
export type WaterParameter = (typeof WATER_PARAMETERS)[number];

export const WATER_PARAMETER_LABELS: Record<WaterParameter, string> = {
  PH: 'pH',
  TDS: 'TDS',
  HARDNESS: 'Hardness',
  CHLORINE: 'Chlorine',
};

/** The unit each reading is written in, shown beside the value field. */
export const WATER_PARAMETER_UNITS: Record<WaterParameter, string | null> = {
  PH: null,
  TDS: 'ppm',
  HARDNESS: 'mg/L',
  CHLORINE: 'mg/L',
};

export const waterValueSchema = z.object({
  /** Null clears the value. */
  value: z
    .number('Enter a number')
    .finite('Enter a number')
    .min(0, 'A reading cannot be negative')
    .max(999999, 'That reading is too large')
    .nullable(),
});
export type WaterValueRequest = z.infer<typeof waterValueSchema>;

export interface WaterReadingView {
  parameter: WaterParameter;
  label: string;
  unit: string | null;
  value: number | null;
  image: UploadedFileInfo | null;
  updatedAt: string | null;
}

export interface WaterQuality {
  inspectionId: string;
  readings: WaterReadingView[];
  /** True for the assigned engineer while the inspection is in progress. */
  editable: boolean;
}

// ---------------------------------------------------------------------------
// AI suggestions from a photo
// ---------------------------------------------------------------------------

export const AI_CONFIDENCES = ['LOW', 'MEDIUM', 'HIGH'] as const;
export type AiConfidence = (typeof AI_CONFIDENCES)[number];
export const AI_CONFIDENCE_LABELS: Record<AiConfidence, string> = { LOW: 'Low', MEDIUM: 'Medium', HIGH: 'High' };

export const AI_DECISIONS = ['PENDING', 'ACCEPTED', 'EDITED', 'REJECTED'] as const;
export type AiDecision = (typeof AI_DECISIONS)[number];

/**
 * What the AI proposed for one photo. It is only a proposal: an answer changes when the
 * engineer accepts or edits it, and that decision is recorded with their name.
 */
export interface AiSuggestionView {
  id: string;
  photoId: string;
  /** Null when the AI could not tell from the photo. */
  choice: AnswerChoice | null;
  defectLevel: number | null;
  /** The suggested answer in the checklist's own words. */
  label: string;
  description: string;
  confidence: AiConfidence;
  /** A note when the photo itself is the problem (blurred, too dark, shows something else). */
  imageNote: string | null;
  decision: AiDecision;
  decidedAt: string | null;
  createdAt: string;
}

export const aiDecisionSchema = z
  .object({
    decision: z.enum(['ACCEPTED', 'EDITED', 'REJECTED']),
    /** With EDITED: the answer the engineer chose instead. */
    choice: z.enum(ANSWER_CHOICES).optional(),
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
    if (value.decision !== 'EDITED') return;
    if (!value.choice) ctx.addIssue({ code: 'custom', path: ['choice'], message: 'Choose an answer' });
    if (value.choice === 'DEFECT' && !value.defectLevel) {
      ctx.addIssue({ code: 'custom', path: ['defectLevel'], message: 'Choose how severe the defect is' });
    }
    if (value.choice && value.choice !== 'DEFECT' && value.defectLevel) {
      ctx.addIssue({ code: 'custom', path: ['defectLevel'], message: 'Only a defect has a level' });
    }
  });
export type AiDecisionRequest = z.infer<typeof aiDecisionSchema>;

export interface AiDecisionResult {
  suggestion: AiSuggestionView;
  /** The saved answer and new scores, when the decision changed the answer. */
  saved: SaveAnswersResult | null;
}

// ---------------------------------------------------------------------------
// Re-inspection
// ---------------------------------------------------------------------------

export const requestReinspectionSchema = z.object({
  note: z.string().trim().min(5, 'Say what needs to be checked again').max(1000, 'Use at most 1,000 characters'),
});
export type RequestReinspectionRequest = z.infer<typeof requestReinspectionSchema>;

/** A short reference to another inspection in the same chain. */
export interface InspectionLink {
  id: string;
  code: string;
  status: InspectionStatus;
}

/** What a question was answered at the inspection before this one, when that was a defect. */
export interface PreviousAnswer {
  choice: AnswerChoice;
  defectLevel: number | null;
  label: string;
  remarks: string | null;
  photos: PhotoView[];
}

export const COMPARISON_OUTCOMES = ['RESOLVED', 'OPEN', 'CHANGED', 'NEW'] as const;
export type ComparisonOutcome = (typeof COMPARISON_OUTCOMES)[number];
export const COMPARISON_OUTCOME_LABELS: Record<ComparisonOutcome, string> = {
  RESOLVED: 'Fixed',
  OPEN: 'Still open',
  CHANGED: 'Changed',
  NEW: 'New defect',
};

export interface ComparisonItem {
  questionId: string;
  no: number;
  parameter: string;
  text: string;
  severity: Severity;
  outcome: ComparisonOutcome;
  previous: { label: string; remarks: string | null } | null;
  current: { label: string; remarks: string | null } | null;
}

export interface ReinspectionComparison {
  inspectionId: string;
  inspectionCode: string;
  previous: { id: string; code: string; overallRating: number | null; completedAt: string | null };
  /** This inspection's rating: running while in progress, final once submitted. */
  overallRating: number | null;
  totals: { previousDefects: number; resolved: number; open: number; changed: number; added: number };
  spaces: Array<{
    name: string;
    previousRating: number | null;
    rating: number | null;
    items: ComparisonItem[];
  }>;
}
