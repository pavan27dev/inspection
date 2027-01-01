import type { AnswerChoice } from '@hi/contracts';

/**
 * The scoring rules of the workbook "Home Inspection Scoring Algorithm - 5 Star Rating".
 * This file is the only place scores are calculated. scoring.spec.ts replays 1,913
 * question rows calculated by the spreadsheet itself through these functions.
 *
 * For a question whose severity carries weight w:
 *   Satisfactory        scores w            out of w
 *   Defect level i of n scores (w/2)(1-i/n) out of w    (level n, the worst, scores 0)
 *   Others              scores w/2          out of w
 *   Not applicable      leaves both the score and the maximum
 *   Not answered        scores nothing      out of w
 *
 * A space's rating is its total score / total maximum x the star scale, and the
 * property's rating is the plain average of its spaces' ratings.
 */

export interface Scored {
  /** Null when the question does not count (Not applicable) or is not answered. */
  score: number | null;
  /** Null when the question does not count. */
  maxScore: number | null;
}

export interface AnswerForScoring {
  choice: AnswerChoice | null;
  defectLevel?: number | null;
}

export function scoreAnswer(weight: number, levelCount: number, answer: AnswerForScoring | null): Scored {
  if (!answer || answer.choice === null) return { score: null, maxScore: weight };
  switch (answer.choice) {
    case 'NOT_APPLICABLE':
      return { score: null, maxScore: null };
    case 'SATISFACTORY':
      return { score: weight, maxScore: weight };
    case 'OTHERS':
      return { score: weight / 2, maxScore: weight };
    case 'DEFECT': {
      const level = answer.defectLevel ?? 0;
      if (!Number.isInteger(level) || level < 1 || level > levelCount) {
        throw new RangeError(`Defect level ${level} is outside 1 to ${levelCount}`);
      }
      return { score: weight / 2 - (weight / 2 / levelCount) * level, maxScore: weight };
    }
  }
}

export interface SpaceScore {
  actualScore: number;
  maxScore: number;
  /** Null when nothing counts yet (every answer is Not applicable): the spreadsheet would divide by zero. */
  rating: number | null;
  answeredCount: number;
  defectCount: number;
}

export interface QuestionForScoring {
  weight: number;
  levelCount: number;
  answer: AnswerForScoring | null;
}

export function scoreSpace(questions: QuestionForScoring[], maximumStars: number): SpaceScore {
  let actualScore = 0;
  let maxScore = 0;
  let answeredCount = 0;
  let defectCount = 0;
  for (const question of questions) {
    const { score, maxScore: max } = scoreAnswer(question.weight, question.levelCount, question.answer);
    actualScore += score ?? 0;
    maxScore += max ?? 0;
    if (question.answer?.choice) {
      answeredCount++;
      if (question.answer.choice === 'DEFECT' || question.answer.choice === 'OTHERS') defectCount++;
    }
  }
  return {
    actualScore,
    maxScore,
    rating: maxScore > 0 ? (actualScore / maxScore) * maximumStars : null,
    answeredCount,
    defectCount,
  };
}

/** The property's rating: the plain average of the spaces that have a rating. */
export function overallRating(spaceRatings: Array<number | null>): number | null {
  const rated = spaceRatings.filter((rating): rating is number => rating !== null);
  if (rated.length === 0) return null;
  return rated.reduce((sum, rating) => sum + rating, 0) / rated.length;
}

export const roundTo = (value: number, places: number) => {
  const factor = 10 ** places;
  return Math.round((value + Number.EPSILON) * factor) / factor;
};

/**
 * A property rating is shown outside the checklist only once the engineer has submitted.
 * While work is in progress the stored figure is a running value that starts near zero.
 */
export function publishedRating(status: string, rating: { toString(): string } | number | null): number | null {
  if (rating === null) return null;
  return status === 'ASSIGNED' || status === 'NOT_ASSIGNED' || status === 'IN_PROGRESS' ? null : Number(rating);
}
