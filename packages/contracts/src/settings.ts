import { z } from 'zod';
import type { Severity } from './checklist.js';
import type { InspectionSource, InspectionStatus, ReportStatus } from './enums.js';

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((value) => (value === '' ? null : value))
    .nullable();

/** What the Super Admin can change on the Settings screen. */
export const appSettingsSchema = z.object({
  companyName: z.string().trim().min(1, 'Enter the company name').max(80),
  /** Printed at the end of every report and in emails, when filled in. */
  contactEmail: optionalText(120).refine((value) => value === null || z.email().safeParse(value).success, 'Enter a valid email address'),
  contactPhone: optionalText(30),
  website: optionalText(120),
  /** 24-hour HH:mm in the business timezone. */
  reminderTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use a time such as 08:00'),
  remindersEnabled: z.boolean(),
  /** Copies of in-app notifications by email. Needs an email service to be connected. */
  emailNotifications: z.boolean(),
  /** Copies of in-app notifications by SMS. Needs an SMS service to be connected. */
  smsNotifications: z.boolean(),
});
export type AppSettings = z.infer<typeof appSettingsSchema>;

export interface ChannelState {
  /** True when the server has the service's details and can send. */
  connected: boolean;
  /** In plain words, why it cannot send. Null when connected. */
  reason: string | null;
  /** The address or sender name messages come from. */
  sender: string | null;
}

export interface SettingsView {
  settings: AppSettings;
  timezone: string;
  email: ChannelState;
  sms: ChannelState;
  updatedAt: string | null;
  updatedBy: string | null;
}

export const testEmailSchema = z.object({ to: z.email('Enter a valid email address').max(160) });
export type TestEmailRequest = z.infer<typeof testEmailSchema>;

// ---------------------------------------------------------------------------
// Sending reports
// ---------------------------------------------------------------------------

export const sendReportSchema = z.object({
  to: z.email('Enter a valid email address').max(160),
  message: z
    .string()
    .trim()
    .max(1000, 'Keep the message under 1,000 characters')
    .transform((value) => (value === '' ? null : value))
    .nullable()
    .default(null),
});
export type SendReportRequest = z.infer<typeof sendReportSchema>;

export const MESSAGE_STATUSES = ['QUEUED', 'SENDING', 'SENT', 'FAILED'] as const;
export type MessageStatus = (typeof MESSAGE_STATUSES)[number];

export interface ReportDelivery {
  id: string;
  to: string;
  versionNo: number | null;
  status: MessageStatus;
  sentBy: string | null;
  requestedAt: string;
  sentAt: string | null;
  /** In plain words, when it could not be sent. */
  error: string | null;
}

export interface ReportDeliveryList {
  /** False while no email service is connected. */
  emailConnected: boolean;
  /** The customer's address from the booking, when there is one. */
  suggestedTo: string | null;
  /** Newest first. */
  deliveries: ReportDelivery[];
}

// ---------------------------------------------------------------------------
// The Reports screen
// ---------------------------------------------------------------------------

export const listReportsQuerySchema = z.object({
  q: z.string().trim().max(80).optional(),
  source: z.enum(['B2B', 'B2C']).optional(),
  projectId: z.string().uuid().optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
export type ListReportsQuery = z.infer<typeof listReportsQuerySchema>;

/** The newest report of one inspection. */
export interface ReportRow {
  inspectionId: string;
  inspectionCode: string;
  source: InspectionSource;
  title: string;
  subtitle: string | null;
  inspectionStatus: InspectionStatus;
  overallRating: number | null;
  reportId: string;
  versionNo: number;
  status: ReportStatus;
  generatedAt: string | null;
  pageCount: number | null;
  sizeBytes: number | null;
  /** When the report was last emailed, and to whom. */
  lastSentAt: string | null;
  lastSentTo: string | null;
}

export const MAX_BULK_REPORTS = 100;

export const bulkReportsSchema = z.object({
  inspectionIds: z
    .array(z.string().uuid())
    .min(1, 'Choose at least one report')
    .max(MAX_BULK_REPORTS, `Choose at most ${MAX_BULK_REPORTS} reports at a time`),
});
export type BulkReportsRequest = z.infer<typeof bulkReportsSchema>;

// ---------------------------------------------------------------------------
// Checklist versions
// ---------------------------------------------------------------------------

export const CHECKLIST_STATUSES = ['DRAFT', 'PUBLISHED', 'RETIRED'] as const;
export type ChecklistStatus = (typeof CHECKLIST_STATUSES)[number];

export interface ChecklistTemplateSummary {
  key: string;
  name: string;
  questionCount: number;
  /** Compared with the checklist in use. Null on the checklist in use itself and on retired ones. */
  changes: { added: number; removed: number; changed: number } | null;
}

export interface ChecklistVersionView {
  id: string;
  versionNo: number;
  name: string;
  status: ChecklistStatus;
  createdAt: string;
  publishedAt: string | null;
  questionCount: number;
  /** How many inspections were started with this version. */
  inspections: number;
  weights: Record<Severity, number>;
  maximumStars: number;
  templates: ChecklistTemplateSummary[];
  /** Things the reader of the workbook noticed, for a person to check before publishing. */
  notes: string[];
}

export interface ChecklistVersionList {
  /** Newest first. */
  versions: ChecklistVersionView[];
}

export const SPREADSHEET_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
