import { z } from 'zod';
import type { RoleKey } from './enums.js';

/** The kinds of activity the log can be narrowed to. Each is the first part of an action name. */
export const ACTIVITY_AREAS = ['auth', 'user', 'project', 'booking', 'inspection', 'report', 'checklist', 'settings'] as const;
export type ActivityArea = (typeof ACTIVITY_AREAS)[number];

export const ACTIVITY_AREA_LABELS: Record<ActivityArea, string> = {
  auth: 'Sign-in and passwords',
  user: 'Accounts',
  project: 'Projects',
  booking: 'B2C bookings',
  inspection: 'Inspections',
  report: 'Reports',
  checklist: 'Checklist',
  settings: 'Settings',
};

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use the format YYYY-MM-DD');

export const listActivityQuerySchema = z
  .object({
    area: z.enum(ACTIVITY_AREAS).optional(),
    /** Part of the name or email address of the person who did it. */
    q: z.string().trim().max(80).optional(),
    from: isoDate.optional(),
    to: isoDate.optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(50),
  })
  .refine((value) => !value.from || !value.to || value.from <= value.to, { path: ['to'], message: 'End date must be on or after the start date' });
export type ListActivityQuery = z.infer<typeof listActivityQuerySchema>;

export interface ActivityItem {
  id: string;
  at: string;
  /** The stored name, for example "inspection.approved". */
  action: string;
  /** The same thing in plain words. */
  summary: string;
  /** Null when nobody was signed in, for example a failed sign-in. */
  actor: { id: string; name: string; role: RoleKey } | null;
  entityType: string;
  entityId: string | null;
  ip: string | null;
  /** What was recorded with the action, as short label and value pairs. */
  details: Array<{ label: string; value: string }>;
}
