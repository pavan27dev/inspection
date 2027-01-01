import { z } from 'zod';
import {
  INSPECTION_SOURCES,
  INSPECTION_STATUSES,
  type InspectionSource,
  type InspectionStatus,
  type ReportStatus,
} from './enums.js';
import type { InspectionLink } from './followup.js';
import { pinCodeSchema } from './projects.js';

export const isoDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose a date');
export const timeOfDaySchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Choose a time');

// ---------------------------------------------------------------------------
// B2C bookings
// ---------------------------------------------------------------------------

export const B2C_PROPERTY_TYPES = ['BHK_1', 'BHK_2', 'BHK_3', 'BHK_3_PLUS', 'VILLA'] as const;
export type B2cPropertyType = (typeof B2C_PROPERTY_TYPES)[number];

export const B2C_PROPERTY_TYPE_LABELS: Record<B2cPropertyType, string> = {
  BHK_1: '1 BHK',
  BHK_2: '2 BHK',
  BHK_3: '3 BHK',
  BHK_3_PLUS: '3 BHK+',
  VILLA: 'Villa',
};

/** Bedrooms implied by the property type; null where it varies. */
export const B2C_BEDROOMS: Record<B2cPropertyType, number | null> = {
  BHK_1: 1,
  BHK_2: 2,
  BHK_3: 3,
  BHK_3_PLUS: null,
  VILLA: null,
};

const required = (label: string, max: number, min = 1) =>
  z.string().trim().min(min, `Enter ${label}`).max(max, `Use at most ${max} characters`);
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Use at most ${max} characters`)
    .transform((value) => (value === '' ? undefined : value))
    .optional();

export const bookingSchema = z.object({
  customerName: required("the customer's name", 120, 2),
  customerPhone: z
    .string()
    .trim()
    .regex(/^[+\d][\d\s().-]{7,19}$/, 'Enter a valid phone number'),
  customerEmail: z
    .string()
    .trim()
    .toLowerCase()
    .transform((value) => (value === '' ? undefined : value))
    .pipe(z.email('Enter a valid email address').max(254).optional())
    .optional(),
  address: required('the address', 300, 5),
  unitNumber: optionalText(40),
  projectName: optionalText(120),
  locality: optionalText(120),
  landmark: optionalText(160),
  state: required('the state', 80),
  city: required('the city', 80),
  pinCode: pinCodeSchema,
  propertyType: z.enum(B2C_PROPERTY_TYPES, 'Choose the property type'),
  sizeSqft: z.coerce.number('Enter the size').int().min(100, 'At least 100 sq ft').max(100000, 'At most 100,000 sq ft'),
  inspectionDate: isoDateSchema,
  inspectionTime: timeOfDaySchema,
});
export type BookingInput = z.infer<typeof bookingSchema>;

export const createBookingSchema = z.object({
  ...bookingSchema.shape,
  /** The Admin who will manage this booking. Super Admin only. */
  assignedAdminId: z.uuid().nullable().optional(),
});
export type CreateBookingRequest = z.infer<typeof createBookingSchema>;

export const updateBookingSchema = z
  .object({ ...bookingSchema.partial().shape, assignedAdminId: z.uuid().nullable().optional() })
  .refine((value) => Object.values(value).some((field) => field !== undefined), 'Nothing to update');
export type UpdateBookingRequest = z.infer<typeof updateBookingSchema>;

export interface UploadedFileInfo {
  contentType: string;
  sizeBytes: number;
  uploadedAt: string;
}

export interface BookingDetail extends BookingInput {
  id: string;
  bookingCode: string;
  inspectionId: string;
  status: 'ACTIVE' | 'CANCELLED';
  assignedAdminId: string | null;
  /** False once the engineer has started: the booking can no longer be edited. */
  editable: boolean;
  floorPlan: UploadedFileInfo | null;
}

export interface B2cDashboard {
  total: number;
  pending: number;
  inProgress: number;
  completed: number;
  reinspection: number;
  cancelled: number;
  /** Engineers who currently hold at least one of these inspections. */
  engineers: number;
}

// ---------------------------------------------------------------------------
// Inspections
// ---------------------------------------------------------------------------

export const listInspectionsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  /** Matches the inspection code, project, unit, customer name or phone. */
  q: z.string().trim().max(120).optional(),
  source: z.enum(INSPECTION_SOURCES).optional(),
  status: z.enum(INSPECTION_STATUSES).optional(),
  /** Only first inspections, or only re-inspections. */
  kind: z.enum(['INITIAL', 'REINSPECTION']).optional(),
  engineerId: z.uuid().optional(),
  projectId: z.uuid().optional(),
  towerId: z.uuid().optional(),
  floorId: z.uuid().optional(),
  /** Inspection date range, inclusive. */
  from: isoDateSchema.optional(),
  to: isoDateSchema.optional(),
});
export type ListInspectionsQuery = z.infer<typeof listInspectionsQuerySchema>;

export const assignInspectionsSchema = z
  .object({
    inspectionIds: z
      .array(z.uuid())
      .min(1, 'Choose at least one inspection')
      .max(500)
      .transform((ids) => [...new Set(ids)]),
    engineerId: z.uuid('Choose an engineer'),
    /** When given, sets the inspection date and time for every selected inspection. */
    date: isoDateSchema.optional(),
    time: timeOfDaySchema.optional(),
  })
  .superRefine((value, ctx) => {
    if (value.time && !value.date) ctx.addIssue({ code: 'custom', path: ['date'], message: 'Choose a date for this time' });
    if (value.date && !value.time) ctx.addIssue({ code: 'custom', path: ['time'], message: 'Choose a time for this date' });
  });
export type AssignInspectionsRequest = z.infer<typeof assignInspectionsSchema>;

export interface InspectionListItem {
  id: string;
  code: string;
  source: InspectionSource;
  kind: 'INITIAL' | 'REINSPECTION';
  status: InspectionStatus;
  scheduledAt: string | null;
  completedAt: string | null;
  createdAt: string;
  overallRating: number | null;
  engineer: { id: string; name: string } | null;
  b2b: {
    projectId: string;
    projectName: string;
    towerId: string;
    towerName: string;
    floorNumber: number;
    unitId: string;
    unitNumber: string;
  } | null;
  b2c: {
    bookingId: string;
    customerName: string;
    customerPhone: string;
    customerEmail: string | null;
    address: string;
    locality: string | null;
    city: string;
    unitNumber: string | null;
    propertyType: B2cPropertyType;
    sizeSqft: number | null;
    bookedAt: string;
  } | null;
  reportStatus: ReportStatus | null;
}

export interface AssignmentHistoryEntry {
  engineerName: string;
  assignedByName: string | null;
  assignedAt: string;
  unassignedAt: string | null;
}

export interface InspectionDetail extends InspectionListItem {
  startedAt: string | null;
  submittedAt: string | null;
  cancelledAt: string | null;
  engineerContact: { phone: string | null; email: string } | null;
  property: {
    name: string | null;
    type: string | null;
    address: string;
    city: string;
    state: string;
    pinCode: string;
    landmark: string | null;
    unitNumber: string | null;
    sizeSqft: number | null;
  };
  assignedAdmin: { id: string; name: string } | null;
  /** The booking's floor plan, when one was uploaded. */
  floorPlan: UploadedFileInfo | null;
  assignments: AssignmentHistoryEntry[];
  /** For a re-inspection: why it was asked for, and the inspection it follows. */
  requestNote: string | null;
  previousInspection: InspectionLink | null;
  /** The re-inspection that follows this inspection, if one was requested. */
  nextInspection: InspectionLink | null;
  permissions: { assign: boolean; cancel: boolean; restore: boolean; edit: boolean; requestReinspection: boolean };
}

export interface AssignableEngineer {
  id: string;
  name: string;
  phone: string | null;
  /** Inspections currently assigned and not finished. */
  openInspections: number;
}

export const assignableEngineersQuerySchema = z.object({
  /** Limits the list to the engineers on this project. Leave out for B2C inspections. */
  projectId: z.uuid().optional(),
});
export type AssignableEngineersQuery = z.infer<typeof assignableEngineersQuerySchema>;

/** Statuses in which the engineer can still be assigned or changed. */
export const ASSIGNABLE_STATUSES = ['NOT_ASSIGNED', 'ASSIGNED'] as const satisfies readonly InspectionStatus[];

export interface AssignResult {
  assigned: number;
  inspections: InspectionListItem[];
}

export const NOTIFICATION_TYPES = [
  'INSPECTION_ASSIGNED',
  'INSPECTION_UNASSIGNED',
  'INSPECTION_CANCELLED',
  'INSPECTION_RESCHEDULED',
  'INSPECTION_SUBMITTED',
  'INSPECTION_RETURNED',
  'INSPECTION_COMPLETED',
  'REPORT_READY',
  'REPORT_FAILED',
  'PROJECT_ASSIGNED',
  'BOOKING_ASSIGNED',
  'INSPECTION_REMINDER',
  'REINSPECTION_REQUIRED',
  'REINSPECTION_ASSIGNED',
  'REPORT_EMAIL_FAILED',
] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

export interface NotificationItem {
  id: string;
  type: NotificationType;
  title: string;
  body: string;
  entityType: string | null;
  entityId: string | null;
  readAt: string | null;
  createdAt: string;
}

export const listNotificationsQuerySchema = z.object({
  unread: z
    .enum(['true', 'false'])
    .transform((value) => value === 'true')
    .optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});
export type ListNotificationsQuery = z.infer<typeof listNotificationsQuerySchema>;

export interface NotificationList {
  data: NotificationItem[];
  unreadCount: number;
}

/** A person to pick in a form. */
export interface UserOption {
  id: string;
  name: string;
  email: string;
  phone: string | null;
}

export interface AppInfo {
  /** IANA timezone in which inspection dates and times are entered and shown. */
  timezone: string;
  defaultPhoneCountryCode: string;
  /** True when an AI provider is set up, so "Suggest from photo" can be offered. */
  aiSuggestions: boolean;
}
