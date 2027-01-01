import type { ReportStatus } from './enums.js';

/** One generated (or requested) PDF report of an inspection. A new request makes a new version. */
export interface ReportView {
  id: string;
  inspectionId: string;
  versionNo: number;
  status: ReportStatus;
  requestedBy: string | null;
  requestedAt: string;
  generatedAt: string | null;
  pageCount: number | null;
  sizeBytes: number | null;
  /** In plain words, when the report could not be created. */
  error: string | null;
}

export interface ReportList {
  inspectionId: string;
  inspectionCode: string;
  /** True when this person may create a report for this inspection now. */
  canGenerate: boolean;
  /** Why a report cannot be created now, for someone who otherwise may create one. */
  blockedReason: string | null;
  /** Newest first. */
  reports: ReportView[];
}
