import {
  ASSIGNABLE_STATUSES,
  PROJECT_TYPE_LABELS,
  B2C_PROPERTY_TYPE_LABELS,
  type B2cPropertyType,
  type InspectionDetail,
  type InspectionListItem,
  type InspectionSource,
  type InspectionStatus,
  type ProjectType,
  type ReportStatus,
} from '@hi/contracts';
import type { RequestUser } from '../../common/request.types.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { publishedRating } from '../scoring/scoring.js';

/** Everything a list row needs. Shared by the inspection, project and booking endpoints. */
export const inspectionListSelect = {
  id: true,
  code: true,
  source: true,
  kind: true,
  status: true,
  scheduledAt: true,
  completedAt: true,
  createdAt: true,
  overallRating: true,
  unit: {
    select: {
      id: true,
      unitNumber: true,
      unitType: true,
      sizeSqft: true,
      project: {
        select: { id: true, name: true, type: true, address: true, city: true, state: true, pinCode: true },
      },
      floor: { select: { floorNumber: true, tower: { select: { id: true, name: true } } } },
    },
  },
  booking: {
    select: {
      id: true,
      address: true,
      unitNumber: true,
      projectName: true,
      locality: true,
      landmark: true,
      city: true,
      state: true,
      pinCode: true,
      propertyType: true,
      sizeSqft: true,
      createdAt: true,
      assignedAdmin: { select: { id: true, name: true } },
      floorPlanFile: { select: { contentType: true, sizeBytes: true, createdAt: true } },
      customer: { select: { name: true, phone: true, email: true } },
    },
  },
  assignments: {
    where: { unassignedAt: null },
    take: 1,
    select: { engineer: { select: { id: true, name: true, phone: true, email: true } } },
  },
  reports: { orderBy: { versionNo: 'desc' }, take: 1, select: { status: true } },
} satisfies Prisma.InspectionSelect;

export const inspectionDetailSelect = {
  ...inspectionListSelect,
  startedAt: true,
  submittedAt: true,
  cancelledAt: true,
  requestNote: true,
  parent: { select: { id: true, code: true, status: true } },
  // The re-inspection that follows this one, ignoring any that were cancelled.
  reinspections: {
    where: { status: { not: 'CANCELLED' } },
    orderBy: { sequenceNo: 'desc' },
    take: 1,
    select: { id: true, code: true, status: true },
  },
} satisfies Prisma.InspectionSelect;

export type InspectionListRecord = Prisma.InspectionGetPayload<{ select: typeof inspectionListSelect }>;
export type InspectionDetailRecord = Prisma.InspectionGetPayload<{ select: typeof inspectionDetailSelect }>;

export function toInspectionListItem(record: InspectionListRecord): InspectionListItem {
  const engineer = record.assignments[0]?.engineer ?? null;
  return {
    id: record.id,
    code: record.code,
    source: record.source as InspectionSource,
    kind: record.kind,
    status: record.status as InspectionStatus,
    scheduledAt: record.scheduledAt?.toISOString() ?? null,
    completedAt: record.completedAt?.toISOString() ?? null,
    createdAt: record.createdAt.toISOString(),
    overallRating: publishedRating(record.status, record.overallRating),
    engineer: engineer ? { id: engineer.id, name: engineer.name } : null,
    b2b: record.unit
      ? {
          projectId: record.unit.project.id,
          projectName: record.unit.project.name,
          towerId: record.unit.floor.tower.id,
          towerName: record.unit.floor.tower.name,
          floorNumber: record.unit.floor.floorNumber,
          unitId: record.unit.id,
          unitNumber: record.unit.unitNumber,
        }
      : null,
    b2c: record.booking
      ? {
          bookingId: record.booking.id,
          customerName: record.booking.customer.name,
          customerPhone: record.booking.customer.phone,
          customerEmail: record.booking.customer.email,
          address: record.booking.address,
          locality: record.booking.locality,
          city: record.booking.city,
          unitNumber: record.booking.unitNumber,
          propertyType: record.booking.propertyType as B2cPropertyType,
          sizeSqft: record.booking.sizeSqft,
          bookedAt: record.booking.createdAt.toISOString(),
        }
      : null,
    reportStatus: (record.reports[0]?.status as ReportStatus | undefined) ?? null,
  };
}

const isAssignable = (status: string) => (ASSIGNABLE_STATUSES as readonly string[]).includes(status);
/** Finished one way or another: there is nothing left to cancel. */
export const CLOSED_STATUSES: readonly string[] = ['COMPLETED', 'REINSPECTION_REQUIRED', 'CANCELLED'];

export function toInspectionDetail(
  record: InspectionDetailRecord,
  assignments: InspectionDetail['assignments'],
  user: RequestUser,
): InspectionDetail {
  const engineer = record.assignments[0]?.engineer ?? null;
  const manages = user.role === 'SUPER_ADMIN' || user.role === 'ADMIN';
  const [next] = record.reinspections;

  let property: InspectionDetail['property'];
  if (record.unit) {
    const { project } = record.unit;
    property = {
      name: project.name,
      type: record.unit.unitType ?? PROJECT_TYPE_LABELS[project.type as ProjectType],
      address: project.address,
      city: project.city,
      state: project.state,
      pinCode: project.pinCode,
      landmark: null,
      unitNumber: record.unit.unitNumber,
      sizeSqft: record.unit.sizeSqft,
    };
  } else if (record.booking) {
    property = {
      name: record.booking.projectName,
      type: B2C_PROPERTY_TYPE_LABELS[record.booking.propertyType as B2cPropertyType],
      address: record.booking.address,
      city: record.booking.city,
      state: record.booking.state,
      pinCode: record.booking.pinCode,
      landmark: record.booking.landmark,
      unitNumber: record.booking.unitNumber,
      sizeSqft: record.booking.sizeSqft,
    };
  } else {
    // Unreachable: a check constraint guarantees one of the two parents.
    throw new Error(`Inspection ${record.code} has neither a unit nor a booking`);
  }

  return {
    ...toInspectionListItem(record),
    startedAt: record.startedAt?.toISOString() ?? null,
    submittedAt: record.submittedAt?.toISOString() ?? null,
    cancelledAt: record.cancelledAt?.toISOString() ?? null,
    engineerContact: engineer ? { phone: engineer.phone, email: engineer.email } : null,
    property,
    assignedAdmin: record.booking?.assignedAdmin ?? null,
    floorPlan: record.booking?.floorPlanFile
      ? {
          contentType: record.booking.floorPlanFile.contentType,
          sizeBytes: record.booking.floorPlanFile.sizeBytes,
          uploadedAt: record.booking.floorPlanFile.createdAt.toISOString(),
        }
      : null,
    assignments,
    requestNote: record.requestNote,
    previousInspection: record.parent ? { ...record.parent, status: record.parent.status as InspectionStatus } : null,
    nextInspection: next ? { ...next, status: next.status as InspectionStatus } : null,
    permissions: {
      assign: manages && isAssignable(record.status),
      cancel: manages && !CLOSED_STATUSES.includes(record.status),
      // A cancelled re-inspection is not brought back; a new one is requested instead.
      restore: manages && record.status === 'CANCELLED' && record.kind === 'INITIAL',
      edit: manages && record.source === 'B2C' && record.kind === 'INITIAL' && isAssignable(record.status),
      // Asked for on the latest inspection of the home, once it is completed.
      requestReinspection: manages && record.status === 'COMPLETED' && !next,
    },
  };
}
