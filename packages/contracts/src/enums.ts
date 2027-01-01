export const ROLE_KEYS = ['SUPER_ADMIN', 'ADMIN', 'ENGINEER'] as const;
export type RoleKey = (typeof ROLE_KEYS)[number];

export const INSPECTION_SOURCES = ['B2B', 'B2C'] as const;
export type InspectionSource = (typeof INSPECTION_SOURCES)[number];

export const INSPECTION_STATUSES = [
  'NOT_ASSIGNED',
  'ASSIGNED',
  'IN_PROGRESS',
  'SUBMITTED',
  'UNDER_REVIEW',
  'COMPLETED',
  'REINSPECTION_REQUIRED',
  'CANCELLED',
] as const;
export type InspectionStatus = (typeof INSPECTION_STATUSES)[number];

export const INSPECTION_STATUS_LABELS: Record<InspectionStatus, string> = {
  NOT_ASSIGNED: 'Not assigned',
  ASSIGNED: 'Assigned',
  IN_PROGRESS: 'In progress',
  SUBMITTED: 'Submitted',
  UNDER_REVIEW: 'Under review',
  COMPLETED: 'Completed',
  REINSPECTION_REQUIRED: 'Re-inspection required',
  CANCELLED: 'Cancelled',
};

/**
 * Dashboard buckets. Every count on a dashboard is derived from this one map,
 * so "pending" means the same thing on every screen and in every API response.
 */
export const STATUS_BUCKETS = {
  pending: ['NOT_ASSIGNED', 'ASSIGNED'],
  inProgress: ['IN_PROGRESS', 'SUBMITTED', 'UNDER_REVIEW'],
  completed: ['COMPLETED'],
  reinspection: ['REINSPECTION_REQUIRED'],
  cancelled: ['CANCELLED'],
} as const satisfies Record<string, readonly InspectionStatus[]>;

export type StatusBucket = keyof typeof STATUS_BUCKETS;

/** The bucket each status falls in, derived from STATUS_BUCKETS. */
export const STATUS_TO_BUCKET = Object.fromEntries(
  (Object.entries(STATUS_BUCKETS) as Array<[StatusBucket, readonly InspectionStatus[]]>).flatMap(([bucket, statuses]) =>
    statuses.map((status) => [status, bucket]),
  ),
) as Record<InspectionStatus, StatusBucket>;

export const REPORT_STATUSES = ['QUEUED', 'PROCESSING', 'READY', 'FAILED'] as const;
export type ReportStatus = (typeof REPORT_STATUSES)[number];

export const PROJECT_TYPES = ['VILLA', 'APARTMENT', 'BOTH'] as const;
export type ProjectType = (typeof PROJECT_TYPES)[number];

export const PROJECT_TYPE_LABELS: Record<ProjectType, string> = {
  VILLA: 'Villa',
  APARTMENT: 'Apartments',
  BOTH: 'Villa and apartments',
};
