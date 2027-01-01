import { createHash } from 'node:crypto';
import ExcelJS from 'exceljs';
import type { Severity, SpaceInput } from '@hi/contracts';

/**
 * Reads a scoring workbook the same way tools/checklist/extract_checklist.py does, so a workbook
 * uploaded from the Settings screen and the one loaded at installation give the same checklist.
 * Questions, severities and defect levels are taken exactly as typed. Nothing is reworded and no
 * score is calculated here: scoring lives in modules/scoring/scoring.ts and is not touched.
 */

/** Template key, display name, and the sheets that carry it. The first sheet is the one read. */
const TEMPLATES: ReadonlyArray<readonly [key: string, name: string, sheets: readonly string[]]> = [
  ['BEDROOM', 'Bedroom', ['Bedroom1', 'Bedroom2', 'Bedroom3']],
  ['BATHROOM', 'Bathroom', ['Bathroom1', 'Bathroom2']],
  ['KITCHEN', 'Kitchen', ['Kitchen']],
  ['COMMON_AREA', 'Common area', ['Common Area(Living)', 'Common Area(Utility)']],
  ['EXTERNAL', 'External', ['External(Utility)']],
];
/** The nine spaces the workbook rates, in its order. A new inspection starts with these. */
const DEFAULT_SPACES: SpaceInput[] = [
  { name: 'Bedroom 1', templateKey: 'BEDROOM' },
  { name: 'Bedroom 2', templateKey: 'BEDROOM' },
  { name: 'Bedroom 3', templateKey: 'BEDROOM' },
  { name: 'Bathroom 1', templateKey: 'BATHROOM' },
  { name: 'Bathroom 2', templateKey: 'BATHROOM' },
  { name: 'Kitchen', templateKey: 'KITCHEN' },
  { name: 'Common Area (Living)', templateKey: 'COMMON_AREA' },
  { name: 'Common Area (Utility)', templateKey: 'COMMON_AREA' },
  { name: 'External (Utility)', templateKey: 'EXTERNAL' },
];
const SEVERITY_BY_LABEL: Record<string, Severity> = { Significant: 'SIGNIFICANT', Moderate: 'MODERATE', Aesthetic: 'AESTHETIC' };
const RATING_SHEET = 'Rating Guide';
const COLUMN = { no: 1, parameter: 2, text: 3, severity: 4, category: 5 } as const;
/** K to N: Slight, Noticeable, Widespread, Severe. */
const LEVEL_COLUMNS = [11, 12, 13, 14] as const;
export const CHECKLIST_NAME = 'Home Inspection Scoring Algorithm - 5 Star Rating';

export interface ParsedQuestion {
  no: number;
  parameter: string;
  category: string | null;
  text: string;
  severity: Severity;
  levels: string[];
  levelCount: number;
}

export interface ParsedChecklist {
  name: string;
  sha256: string;
  rules: { weights: Record<Severity, number>; maximumStars: number; defaultSpaces: SpaceInput[] };
  notes: string[];
  templates: Array<{ key: string; name: string; sourceSheet: string; questions: ParsedQuestion[] }>;
}

/** Thrown with a sentence a person can act on: which sheet, which row, what is wrong. */
export class WorkbookError extends Error {}

/** What a cell holds, as the person typing it saw it: text, a number, or nothing. */
function raw(cell: ExcelJS.Cell): string | number | null {
  const value = cell.value as unknown;
  if (value === null || value === undefined) return null;
  if (typeof value === 'string' || typeof value === 'number') return value;
  if (typeof value === 'boolean') return String(value);
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'object') {
    const object = value as { richText?: Array<{ text: string }>; text?: unknown; result?: unknown; error?: unknown };
    if (Array.isArray(object.richText)) return object.richText.map((part) => part.text).join('');
    if (typeof object.result === 'string' || typeof object.result === 'number') return object.result;
    if (typeof object.text === 'string') return object.text;
  }
  return null;
}

/** Text with the spacing tidied, or null for an empty cell. */
function clean(value: string | number | null): string | null {
  if (value === null) return null;
  const text = String(value).trim();
  return text === '' ? null : text.split(/\s+/).join(' ');
}

function questionsOf(sheet: ExcelJS.Worksheet): ParsedQuestion[] {
  const questions: ParsedQuestion[] = [];
  for (let rowNo = 2; rowNo <= sheet.rowCount; rowNo += 1) {
    const row = sheet.getRow(rowNo);
    const number = raw(row.getCell(COLUMN.no));
    const text = clean(raw(row.getCell(COLUMN.text)));
    if (typeof number !== 'number' || !text) continue;
    const severityLabel = clean(raw(row.getCell(COLUMN.severity)));
    const severity = severityLabel ? SEVERITY_BY_LABEL[severityLabel] : undefined;
    if (!severity) {
      throw new WorkbookError(`Sheet "${sheet.name}", row ${rowNo}: the severity is "${severityLabel ?? ''}". Use Significant, Moderate or Aesthetic.`);
    }
    const cells = LEVEL_COLUMNS.map((column) => raw(row.getCell(column)));
    const levels = cells.map(clean).filter((level): level is string => level !== null);
    if (levels.length === 0) throw new WorkbookError(`Sheet "${sheet.name}", row ${rowNo}: the question has no defect levels in columns K to N.`);
    const parameter = clean(raw(row.getCell(COLUMN.parameter)));
    if (!parameter) throw new WorkbookError(`Sheet "${sheet.name}", row ${rowNo}: the question has no parameter in column B.`);
    questions.push({
      no: Math.trunc(number),
      parameter,
      category: clean(raw(row.getCell(COLUMN.category))),
      text,
      severity,
      levels,
      // The workbook divides by COUNTA of the level cells, which also counts a cell that holds
      // only a space. The count is kept as the workbook has it, so scores agree with it.
      levelCount: cells.filter((value) => value !== null && value !== '').length,
    });
  }
  return questions;
}

export async function parseChecklistWorkbook(file: Buffer): Promise<ParsedChecklist> {
  const workbook = new ExcelJS.Workbook();
  try {
    // exceljs declares its own Buffer type; the bytes are the same.
    await workbook.xlsx.load(file as unknown as Parameters<typeof workbook.xlsx.load>[0]);
  } catch {
    throw new WorkbookError('That file could not be opened as an Excel workbook (.xlsx).');
  }
  const sheet = (name: string): ExcelJS.Worksheet => {
    const found = workbook.getWorksheet(name);
    if (!found) throw new WorkbookError(`The workbook has no sheet named "${name}". Keep the sheet names of the scoring workbook.`);
    return found;
  };

  const guide = sheet(RATING_SHEET);
  const weights: Partial<Record<Severity, number>> = {};
  for (let rowNo = 1; rowNo <= guide.rowCount; rowNo += 1) {
    const label = raw(guide.getRow(rowNo).getCell(1));
    const severity = typeof label === 'string' ? SEVERITY_BY_LABEL[label] : undefined;
    if (severity) weights[severity] = Number(raw(guide.getRow(rowNo).getCell(2)));
  }
  for (const severity of Object.values(SEVERITY_BY_LABEL)) {
    const weight = weights[severity];
    if (weight === undefined || !Number.isFinite(weight) || weight <= 0 || weight > 9.99) {
      throw new WorkbookError(`Sheet "${RATING_SHEET}": the weight for ${severity.toLowerCase()} questions is missing or not a number above 0.`);
    }
  }
  const maximumStars = Number(raw(guide.getCell('B2')));
  if (!Number.isFinite(maximumStars) || maximumStars <= 0) {
    throw new WorkbookError(`Sheet "${RATING_SHEET}": cell B2 should hold the number of stars the rating is out of.`);
  }

  const notes: string[] = [];
  const templates = TEMPLATES.map(([key, name, sheets]) => {
    const [firstName, ...others] = sheets as [string, ...string[]];
    const first = questionsOf(sheet(firstName));
    if (first.length === 0) throw new WorkbookError(`Sheet "${firstName}" has no questions.`);
    for (const other of others) {
      const rows = questionsOf(sheet(other));
      if (rows.length !== first.length) throw new WorkbookError(`Sheet "${other}" has ${rows.length} questions, "${firstName}" has ${first.length}. Sheets of the same kind must hold the same questions.`);
      rows.forEach((b, index) => {
        const a = first[index] as ParsedQuestion;
        if (a.severity !== b.severity || a.levelCount !== b.levelCount || a.levels.length !== b.levels.length) {
          throw new WorkbookError(`Sheet "${other}", question ${b.no} scores differently from "${firstName}". Sheets of the same kind must score the same.`);
        }
        if (a.text !== b.text || a.category !== b.category || a.levels.join('\u0000') !== b.levels.join('\u0000')) {
          notes.push(`${other} question ${b.no} is worded differently from ${firstName}; the ${firstName} wording is used.`);
        }
      });
    }
    for (const question of first) {
      if (question.levelCount !== question.levels.length) {
        notes.push(
          `${name} question ${question.no} (${question.text.slice(0, 60)}): the workbook counts ${question.levelCount} defect levels ` +
            `but only ${question.levels.length} has text, because an unused level cell holds a space. Scores follow the workbook's count.`,
        );
      }
    }
    return { key, name, sourceSheet: firstName, questions: first };
  });

  return {
    name: CHECKLIST_NAME,
    sha256: createHash('sha256').update(file).digest('hex'),
    rules: { weights: weights as Record<Severity, number>, maximumStars, defaultSpaces: DEFAULT_SPACES },
    notes,
    templates,
  };
}
