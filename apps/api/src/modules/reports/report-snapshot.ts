import {
  brandFieldsFor,
  DIMENSION_FIELDS,
  MATERIAL_FIELDS,
  totalAreaOf,
  type DetailField,
  B2C_PROPERTY_TYPE_LABELS,
  WATER_PARAMETERS,
  WATER_PARAMETER_LABELS,
  WATER_PARAMETER_UNITS,
  type B2cPropertyType,
  type ReinspectionComparison,
  type Severity,
  type WaterParameter,
} from '@hi/contracts';
import { AppException } from '../../common/app.exception.js';
import type { PrismaService } from '../../infra/prisma/prisma.service.js';
import { answerLabel } from '../ai/suggestion-view.js';
import type { InspectionWorkService } from '../inspection-work/inspection-work.service.js';
import type { StoredSpaceDetails } from '../inspection-work/space-details.service.js';

/**
 * Everything a report prints, copied out of the database when the report is requested.
 * The PDF is drawn from this copy alone, so a report always shows the inspection as it
 * stood at that moment, whatever changes afterwards (a renamed project, a new checklist).
 * Photos and pictures are referred to by their stored file, which is never rewritten.
 */
export interface ReportSnapshot {
  schema: 1;
  inspection: {
    id: string;
    code: string;
    source: 'B2B' | 'B2C';
    kind: 'INITIAL' | 'REINSPECTION';
    startedAt: string | null;
    submittedAt: string | null;
    completedAt: string | null;
    overallRating: number | null;
    /** For a re-inspection: what the office asked to be checked again, and the inspection it follows. */
    requestNote: string | null;
    previousCode: string | null;
  };
  property: {
    /** The flat or project name, as printed in the page header. */
    name: string;
    /** "Tower A, Unit 101" or "Flat 304". Null when a booking has no flat number. */
    unit: string | null;
    /** Label and value pairs for the cover and the summary. */
    details: Array<[string, string]>;
    logoFileId: string | null;
  };
  people: { engineer: string | null; reviewer: string | null; customer: string | null };
  checklist: { versionNo: number; name: string; weights: Record<Severity, number>; maximumStars: number };
  spaces: SnapshotSpace[];
  water: Array<{ parameter: WaterParameter; label: string; unit: string | null; value: number | null; imageFileId: string | null }>;
  comparison: ReinspectionComparison | null;
}

export interface SnapshotSpace {
  name: string;
  checklist: string;
  rating: number | null;
  score: number;
  maxScore: number;
  questionCount: number;
  answeredCount: number;
  defectCount: number;
  /** What the engineer recorded about the space itself, printed before its issues. */
  about: {
    pictureFileIds: string[];
    areas: Array<{ length: number; width: number; area: number }>;
    totalArea: number | null;
    /** Label and value pairs. A group is empty when nothing in it was recorded. */
    dimensions: Array<[string, string]>;
    materials: Array<[string, string]>;
    brands: Array<[string, string]>;
  };
  answers: SnapshotAnswer[];
}

export interface SnapshotAnswer {
  no: number;
  parameter: string;
  defectCategory: string | null;
  text: string;
  severity: Severity;
  choice: 'SATISFACTORY' | 'DEFECT' | 'OTHERS' | 'NOT_APPLICABLE' | null;
  defectLevel: number | null;
  /** The answer in the checklist's own words. */
  label: string;
  remarks: string | null;
  score: number | null;
  maxScore: number | null;
  photoFileIds: string[];
}

/** Every field of a group with what was recorded for it, or nothing at all when the whole group is blank. */
function group(fields: DetailField[], values: Record<string, string> | undefined): Array<[string, string]> {
  if (!values || !fields.some((field) => values[field.key])) return [];
  return fields.map((field) => [field.label, values[field.key] ?? 'NA']);
}

const number = (value: unknown): number | null => (value === null || value === undefined ? null : Number(value));
const iso = (value: Date | null): string | null => value?.toISOString() ?? null;

function about(details: StoredSpaceDetails | null, templateKey: string, pictureFileIds: string[]): SnapshotSpace['about'] {
  const areas = details?.areas ?? [];
  return {
    pictureFileIds,
    areas: areas.map((row) => ({ ...row, area: Math.round(row.length * row.width * 100) / 100 })),
    totalArea: totalAreaOf(areas),
    dimensions: group(DIMENSION_FIELDS, details?.dimensions),
    materials: group(MATERIAL_FIELDS, details?.materials),
    brands: group(brandFieldsFor(templateKey), details?.brands),
  };
}

export async function buildSnapshot(prisma: PrismaService, work: InspectionWorkService, inspectionId: string): Promise<ReportSnapshot> {
  const inspection = await prisma.inspection.findUnique({
    where: { id: inspectionId },
    select: {
      id: true,
      code: true,
      source: true,
      kind: true,
      startedAt: true,
      submittedAt: true,
      completedAt: true,
      overallRating: true,
      requestNote: true,
      parent: { select: { code: true } },
      reviewedBy: { select: { name: true } },
      // The engineer who carried it out: the latest assignment, whether or not it is still open.
      assignments: { orderBy: { assignedAt: 'desc' }, take: 1, select: { engineer: { select: { name: true } } } },
      checklistVersion: { select: { versionNo: true, name: true, rules: true } },
      unit: {
        select: {
          unitNumber: true,
          unitType: true,
          sizeSqft: true,
          floor: { select: { floorNumber: true, tower: { select: { name: true } } } },
          project: { select: { name: true, address: true, city: true, state: true, pinCode: true, logoFileId: true } },
        },
      },
      booking: {
        select: {
          bookingCode: true,
          address: true,
          unitNumber: true,
          projectName: true,
          locality: true,
          city: true,
          state: true,
          pinCode: true,
          propertyType: true,
          sizeSqft: true,
          customer: { select: { name: true } },
        },
      },
      waterReadings: { select: { parameter: true, value: true, imageFileId: true } },
      spaces: {
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
        select: {
          name: true,
          templateId: true,
          rating: true,
          actualScore: true,
          maxScore: true,
          questionCount: true,
          answeredCount: true,
          defectCount: true,
          details: true,
          template: { select: { name: true, key: true } },
          pictures: { orderBy: { createdAt: 'asc' }, select: { fileId: true } },
          answers: { select: { questionId: true, choice: true, defectLevel: true, remarks: true, score: true, maxScore: true } },
          photos: { orderBy: { createdAt: 'asc' }, select: { questionId: true, fileId: true } },
        },
      },
    },
  });
  if (!inspection) throw AppException.notFound('Inspection not found');
  if (!inspection.checklistVersion) throw AppException.conflict('This inspection has no checklist answers to report.');

  const questions = await prisma.checklistQuestion.findMany({
    where: { templateId: { in: [...new Set(inspection.spaces.map((space) => space.templateId))] } },
    orderBy: { sortOrder: 'asc' },
    select: { id: true, templateId: true, sourceNo: true, parameter: true, defectCategory: true, text: true, severity: true, levels: true },
  });

  const spaces = inspection.spaces.map((space): SnapshotSpace => {
    const answers = new Map(space.answers.map((answer) => [answer.questionId, answer]));
    const photos = new Map<string, string[]>();
    for (const photo of space.photos) photos.set(photo.questionId, [...(photos.get(photo.questionId) ?? []), photo.fileId]);
    return {
      name: space.name,
      checklist: space.template.name,
      rating: number(space.rating),
      score: Number(space.actualScore),
      maxScore: Number(space.maxScore),
      questionCount: space.questionCount,
      answeredCount: space.answeredCount,
      defectCount: space.defectCount,
      about: about(space.details as StoredSpaceDetails | null, space.template.key, space.pictures.map((picture) => picture.fileId)),
      answers: questions
        .filter((question) => question.templateId === space.templateId)
        .map((question): SnapshotAnswer => {
          const answer = answers.get(question.id);
          return {
            no: question.sourceNo,
            parameter: question.parameter,
            defectCategory: question.defectCategory,
            text: question.text,
            severity: question.severity as Severity,
            choice: (answer?.choice as SnapshotAnswer['choice']) ?? null,
            defectLevel: answer?.defectLevel ?? null,
            label: answer ? answerLabel(answer.choice, answer.defectLevel, question.levels) : 'Not answered',
            remarks: answer?.remarks ?? null,
            score: number(answer?.score),
            maxScore: number(answer?.maxScore),
            photoFileIds: photos.get(question.id) ?? [],
          };
        }),
    };
  });

  const { unit, booking } = inspection;
  let property: ReportSnapshot['property'];
  if (unit) {
    const { project } = unit;
    const details: Array<[string, string]> = [
      ['Project', project.name],
      ['Tower', unit.floor.tower.name],
      ['Floor', String(unit.floor.floorNumber)],
      ['Unit', unit.unitNumber],
    ];
    if (unit.unitType) details.push(['Unit type', unit.unitType]);
    if (unit.sizeSqft) details.push(['Size', `${unit.sizeSqft.toLocaleString('en-IN')} sq ft`]);
    details.push(['Address', [project.address, project.city, project.state, project.pinCode].filter(Boolean).join(', ')]);
    property = { name: project.name, unit: `${unit.floor.tower.name}, Unit ${unit.unitNumber}`, details, logoFileId: project.logoFileId };
  } else if (booking) {
    const address = [booking.address, booking.locality, booking.city, booking.state, booking.pinCode].filter(Boolean).join(', ');
    const details: Array<[string, string]> = [['Booking', booking.bookingCode]];
    if (booking.projectName) details.push(['Apartment or society', booking.projectName]);
    if (booking.unitNumber) details.push(['Flat', booking.unitNumber]);
    details.push(['Property type', B2C_PROPERTY_TYPE_LABELS[booking.propertyType as B2cPropertyType] ?? booking.propertyType]);
    if (booking.sizeSqft) details.push(['Size', `${booking.sizeSqft.toLocaleString('en-IN')} sq ft`]);
    details.push(['Address', address]);
    property = {
      // The flat's building name when the booking has one; otherwise the first line of its address.
      name: booking.projectName ?? booking.address,
      unit: booking.unitNumber ? `Flat ${booking.unitNumber}` : null,
      details,
      logoFileId: null,
    };
  } else {
    throw AppException.conflict('This inspection is not linked to a unit or a booking.');
  }

  const rules = inspection.checklistVersion.rules as { weights: Record<Severity, number>; maximumStars: number };
  const readings = new Map(inspection.waterReadings.map((reading) => [reading.parameter as WaterParameter, reading]));

  return {
    schema: 1,
    inspection: {
      id: inspection.id,
      code: inspection.code,
      source: inspection.source,
      kind: inspection.kind,
      startedAt: iso(inspection.startedAt),
      submittedAt: iso(inspection.submittedAt),
      completedAt: iso(inspection.completedAt),
      overallRating: number(inspection.overallRating),
      requestNote: inspection.requestNote,
      previousCode: inspection.parent?.code ?? null,
    },
    property,
    people: {
      engineer: inspection.assignments[0]?.engineer.name ?? null,
      reviewer: inspection.reviewedBy?.name ?? null,
      customer: booking?.customer.name ?? null,
    },
    checklist: {
      versionNo: inspection.checklistVersion.versionNo,
      name: inspection.checklistVersion.name,
      weights: rules.weights,
      maximumStars: rules.maximumStars,
    },
    spaces,
    water: WATER_PARAMETERS.map((parameter) => ({
      parameter,
      label: WATER_PARAMETER_LABELS[parameter],
      unit: WATER_PARAMETER_UNITS[parameter],
      value: number(readings.get(parameter)?.value),
      imageFileId: readings.get(parameter)?.imageFileId ?? null,
    })),
    comparison: inspection.kind === 'REINSPECTION' && inspection.parent ? await work.comparisonFor(inspection.id) : null,
  };
}
