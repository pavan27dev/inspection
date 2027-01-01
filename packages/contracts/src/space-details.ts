import { z } from 'zod';
import type { PhotoView } from './checklist.js';

/**
 * What the engineer records about a space itself, printed at the start of that space in the
 * report: up to four general pictures, the floor area, key dimensions, materials and brands.
 * Everything is optional. Dimensions, materials and brands are written as the engineer would
 * say them ("6.8 ft", "Vitrified tiles", "NA").
 */
export const MAX_SPACE_PICTURES = 4;
export const MAX_AREA_ROWS = 6;

export interface DetailField {
  key: string;
  label: string;
}

export const DIMENSION_FIELDS: DetailField[] = [
  { key: 'flooring', label: 'Flooring (tile size)' },
  { key: 'doorHeight', label: 'Door height' },
  { key: 'ceilingHeight', label: 'Ceiling height' },
  { key: 'window', label: 'Window dimension' },
  { key: 'wallTileHeight', label: 'Height of wall tiles' },
  { key: 'railingHeight', label: 'Railing height' },
];

export const MATERIAL_FIELDS: DetailField[] = [
  { key: 'flooring', label: 'Flooring' },
  { key: 'wallFinish', label: 'Wall finish' },
  { key: 'door', label: 'Door' },
  { key: 'windows', label: 'Windows' },
  { key: 'railing', label: 'Railing' },
];

const GENERAL_BRANDS: DetailField[] = [
  { key: 'switchboard', label: 'Switchboard' },
  { key: 'fan', label: 'Fan' },
  { key: 'light', label: 'Light' },
  { key: 'windows', label: 'Windows' },
  { key: 'ac', label: 'AC' },
];
const BATHROOM_BRANDS: DetailField[] = [
  { key: 'switchboard', label: 'Switchboard' },
  { key: 'wc', label: 'WC' },
  { key: 'faucets', label: 'Faucets' },
  { key: 'light', label: 'Light' },
  { key: 'exhaustFan', label: 'Exhaust fan' },
  { key: 'counterTop', label: 'Counter top' },
  { key: 'waterHeater', label: 'Water heater' },
];
const KITCHEN_BRANDS: DetailField[] = [
  { key: 'switchboard', label: 'Switchboard' },
  { key: 'light', label: 'Light' },
  { key: 'waterHeater', label: 'Water heater' },
  { key: 'exhaustFan', label: 'Exhaust fan' },
];

/** The brands asked for depend on the kind of space: a bathroom has a WC and faucets, a bedroom does not. */
export function brandFieldsFor(templateKey: string): DetailField[] {
  if (templateKey === 'BATHROOM') return BATHROOM_BRANDS;
  if (templateKey === 'KITCHEN') return KITCHEN_BRANDS;
  return GENERAL_BRANDS;
}

const feet = z.number('Enter a number').finite('Enter a number').gt(0, 'Enter a length above 0').max(1000, 'That is too long');
const note = z.string().trim().max(60, 'Use at most 60 characters');
const notes = z.record(z.string().max(30), note).refine((value) => Object.keys(value).length <= 12, 'Too many fields');

export const spaceDetailsSchema = z.object({
  /** Each row is one rectangle of floor, in feet. The area is the sum of length times width. */
  areas: z.array(z.object({ length: feet, width: feet })).max(MAX_AREA_ROWS, `Use at most ${MAX_AREA_ROWS} rows`),
  dimensions: notes,
  materials: notes,
  brands: notes,
});
export type SpaceDetailsRequest = z.infer<typeof spaceDetailsSchema>;

export interface SpaceDetails {
  spaceId: string;
  inspectionId: string;
  spaceName: string;
  templateKey: string;
  editable: boolean;
  pictures: PhotoView[];
  areas: Array<{ length: number; width: number }>;
  /** Square feet, to two decimals. Null when no area rows are entered. */
  totalArea: number | null;
  dimensions: Record<string, string>;
  materials: Record<string, string>;
  brands: Record<string, string>;
  brandFields: DetailField[];
}

/** Length times width of every row, added up and rounded to two decimals. */
export function totalAreaOf(areas: Array<{ length: number; width: number }>): number | null {
  if (areas.length === 0) return null;
  return Math.round(areas.reduce((sum, row) => sum + row.length * row.width, 0) * 100) / 100;
}
