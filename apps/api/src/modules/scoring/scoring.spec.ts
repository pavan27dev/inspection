import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AnswerChoice } from '@hi/contracts';
import { overallRating, scoreAnswer, scoreSpace, type AnswerForScoring } from './scoring.js';

/**
 * excel-cases.json holds what the spreadsheet itself calculated after its answers were
 * set to cycle through every option (see tools/checklist/build_excel_cases.py).
 * checklist-v1.json is the checklist the application uses. Replaying one through the
 * other proves the application scores exactly as the workbook does.
 */
interface ExcelSheet {
  sheet: string;
  templateKey: string;
  answers: string[];
  scores: Array<number | null>;
  maxScores: Array<number | null>;
  sheetMax: number;
  sheetActual: number;
  sheetRating: number;
}
interface Checklist {
  rules: { weights: Record<string, number>; maximumStars: number };
  templates: Array<{ key: string; questions: Array<{ severity: string; levels: string[]; levelCount: number }> }>;
}

const here = import.meta.dirname;
const excel = JSON.parse(readFileSync(join(here, 'excel-cases.json'), 'utf8')) as { sheets: ExcelSheet[] };
const checklist = JSON.parse(
  readFileSync(join(here, '..', '..', '..', 'prisma', 'checklist', 'checklist-v1.json'), 'utf8'),
) as Checklist;

const CODES: Record<string, AnswerChoice> = { S: 'SATISFACTORY', O: 'OTHERS', N: 'NOT_APPLICABLE' };
const decode = (code: string): AnswerForScoring | null =>
  code === '' ? null : CODES[code] ? { choice: CODES[code] } : { choice: 'DEFECT', defectLevel: Number(code) };

const TOLERANCE = 1e-9;

describe('scoring against the workbook', () => {
  it('covers every question row of all nine sheets', () => {
    expect(excel.sheets).toHaveLength(9);
    expect(excel.sheets.reduce((sum, sheet) => sum + sheet.answers.length, 0)).toBe(1913);
  });

  it.each(excel.sheets.map((sheet) => [sheet.sheet, sheet] as const))(
    '%s: every row scores as the spreadsheet calculated',
    (_name, sheet) => {
      const template = checklist.templates.find((item) => item.key === sheet.templateKey);
      expect(template?.questions).toHaveLength(sheet.answers.length);
      const questions = template!.questions.map((question, index) => ({
        weight: checklist.rules.weights[question.severity]!,
        levelCount: question.levelCount,
        answer: decode(sheet.answers[index]!),
      }));

      const mismatches: string[] = [];
      questions.forEach((question, index) => {
        const mine = scoreAnswer(question.weight, question.levelCount, question.answer);
        const blank = sheet.answers[index] === '';
        // A blank row shows an empty Score and its full weight as Max Score.
        const expectedScore = sheet.scores[index] ?? null;
        const expectedMax = sheet.maxScores[index] ?? null;
        const scoreOk =
          expectedScore === null ? mine.score === null : mine.score !== null && Math.abs(mine.score - expectedScore) < TOLERANCE;
        const maxOk =
          expectedMax === null ? mine.maxScore === null : mine.maxScore !== null && Math.abs(mine.maxScore - expectedMax) < TOLERANCE;
        if (!scoreOk || !maxOk) {
          mismatches.push(`row ${index + 1} (${blank ? 'blank' : sheet.answers[index]}): got ${mine.score}/${mine.maxScore}, sheet ${expectedScore}/${expectedMax}`);
        }
      });
      expect(mismatches).toEqual([]);

      // The External sheet's own totals stop one row short and leave out its last question.
      // The application counts all 153, so its total is compared with the sheet's on the rows the sheet sums.
      const summed = sheet.sheet === 'External(Utility)' ? questions.slice(0, -1) : questions;
      const space = scoreSpace(summed, checklist.rules.maximumStars);
      expect(space.actualScore).toBeCloseTo(sheet.sheetActual, 8);
      expect(space.maxScore).toBeCloseTo(sheet.sheetMax, 8);
      expect(space.rating).toBeCloseTo(sheet.sheetRating, 8);
    },
  );

  it('exercises every kind of answer for every severity', () => {
    const seen = new Set<string>();
    for (const sheet of excel.sheets) {
      const template = checklist.templates.find((item) => item.key === sheet.templateKey)!;
      sheet.answers.forEach((code, index) => {
        const question = template.questions[index]!;
        seen.add(`${question.severity}:${/^\d$/.test(code) ? `${code}/${question.levelCount}` : code || 'blank'}`);
      });
    }
    for (const severity of ['SIGNIFICANT', 'MODERATE', 'AESTHETIC']) {
      for (const kind of ['S', 'O', 'N', 'blank', '1/1', '1/2', '2/2', '1/3', '2/3', '3/3']) {
        expect(seen.has(`${severity}:${kind}`), `${severity} ${kind}`).toBe(true);
      }
    }
    expect(seen.has('SIGNIFICANT:4/4')).toBe(true);
    expect(seen.size).toBeGreaterThanOrEqual(36);
  });

  it('keeps the workbook’s own level count where it differs from the levels that have text', () => {
    // "Clearance under the door" has one worded level, but an unused cell holds a space and the
    // workbook's COUNTA counts it. The checklist records 2, so its one defect scores w/4 as in the sheet.
    const odd = checklist.templates.flatMap((template) =>
      template.questions.filter((question) => question.levelCount !== question.levels.length),
    );
    expect(odd).toHaveLength(5);
    expect(odd.every((question) => question.levelCount === 2 && question.levels.length === 1)).toBe(true);
  });
});

describe('scoring rules', () => {
  it('scores each answer by the rule', () => {
    expect(scoreAnswer(1, 4, { choice: 'SATISFACTORY' })).toEqual({ score: 1, maxScore: 1 });
    expect(scoreAnswer(1, 4, { choice: 'DEFECT', defectLevel: 1 })).toEqual({ score: 0.375, maxScore: 1 });
    expect(scoreAnswer(1, 4, { choice: 'DEFECT', defectLevel: 4 })).toEqual({ score: 0, maxScore: 1 });
    expect(scoreAnswer(0.5, 2, { choice: 'DEFECT', defectLevel: 1 })).toEqual({ score: 0.125, maxScore: 0.5 });
    expect(scoreAnswer(0.3, 3, { choice: 'OTHERS' })).toEqual({ score: 0.15, maxScore: 0.3 });
    expect(scoreAnswer(1, 3, { choice: 'NOT_APPLICABLE' })).toEqual({ score: null, maxScore: null });
    expect(scoreAnswer(0.5, 3, null)).toEqual({ score: null, maxScore: 0.5 });
  });

  it('refuses a defect level the question does not have', () => {
    expect(() => scoreAnswer(1, 3, { choice: 'DEFECT', defectLevel: 4 })).toThrow(RangeError);
    expect(() => scoreAnswer(1, 3, { choice: 'DEFECT', defectLevel: 0 })).toThrow(RangeError);
    expect(() => scoreAnswer(1, 3, { choice: 'DEFECT' })).toThrow(RangeError);
  });

  it('rates a space and leaves it unrated when nothing counts', () => {
    const question = (choice: AnswerChoice | null, defectLevel?: number) => ({
      weight: 1,
      levelCount: 2,
      answer: choice ? { choice, defectLevel } : null,
    });
    expect(scoreSpace([question('SATISFACTORY'), question('DEFECT', 2), question(null), question('NOT_APPLICABLE')], 5)).toEqual({
      actualScore: 1,
      maxScore: 3,
      rating: (1 / 3) * 5,
      answeredCount: 3,
      defectCount: 1,
    });
    expect(scoreSpace([question('NOT_APPLICABLE')], 5).rating).toBeNull();
  });

  it('averages the rated spaces for the property', () => {
    expect(overallRating([4, 5, null, 3])).toBe(4);
    expect(overallRating([null])).toBeNull();
    expect(overallRating([])).toBeNull();
  });
});
