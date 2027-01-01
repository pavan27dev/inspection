import { z } from 'zod';
import type { EngineerPerformanceRow, InspectionCounts } from './dashboard.js';
import { PROJECT_TYPES, type InspectionStatus, type ProjectType } from './enums.js';
import type { UserStatus } from './users.js';

export const PROJECT_STATUSES = ['ACTIVE', 'ON_HOLD', 'COMPLETED', 'ARCHIVED'] as const;
export type ProjectStatus = (typeof PROJECT_STATUSES)[number];

export const PROJECT_STATUS_LABELS: Record<ProjectStatus, string> = {
  ACTIVE: 'Active',
  ON_HOLD: 'On hold',
  COMPLETED: 'Completed',
  ARCHIVED: 'Archived',
};

/** A single onboarding request may create at most this many units. */
export const MAX_UNITS_PER_REQUEST = 5000;

const required = (label: string, max: number, min = 1) =>
  z.string().trim().min(min, `Enter ${label}`).max(max, `Use at most ${max} characters`);
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Use at most ${max} characters`)
    .transform((value) => (value === '' ? undefined : value))
    .optional();

export const pinCodeSchema = z.string().trim().regex(/^\d{6}$/, 'Enter a 6-digit PIN code');

export const projectDetailsSchema = z.object({
  name: required('the project name', 120, 2),
  type: z.enum(PROJECT_TYPES, 'Choose the project type'),
  location: optionalText(160),
  address: required('the address', 300, 5),
  pinCode: pinCodeSchema,
  city: required('the city', 80),
  state: required('the state', 80),
  country: required('the country', 80),
});
export type ProjectDetailsInput = z.infer<typeof projectDetailsSchema>;

export const towerInputSchema = z.object({
  name: required('the tower name', 60),
  floors: z.coerce.number('Enter the number of floors').int().min(1, 'At least 1 floor').max(100, 'At most 100 floors'),
  unitsPerFloor: z.coerce
    .number('Enter the units per floor')
    .int()
    .min(1, 'At least 1 unit per floor')
    .max(50, 'At most 50 units per floor'),
});
export type TowerInput = z.infer<typeof towerInputSchema>;

const towersSchema = z
  .array(towerInputSchema)
  .max(50, 'At most 50 towers')
  .superRefine((towers, ctx) => {
    const seen = new Set<string>();
    towers.forEach((tower, index) => {
      const key = tower.name.toLowerCase();
      if (seen.has(key)) ctx.addIssue({ code: 'custom', path: [index, 'name'], message: 'Tower names must be different' });
      seen.add(key);
    });
    const units = towers.reduce((sum, tower) => sum + tower.floors * tower.unitsPerFloor, 0);
    if (units > MAX_UNITS_PER_REQUEST) {
      ctx.addIssue({ code: 'custom', path: [], message: `At most ${MAX_UNITS_PER_REQUEST} units can be created at once` });
    }
  });

const idList = (max: number) =>
  z
    .array(z.uuid())
    .max(max)
    .transform((ids) => [...new Set(ids)]);

export const createProjectSchema = z.object({
  ...projectDetailsSchema.shape,
  // Defaults live here only: on an update a missing field must stay missing.
  country: required('the country', 80).default('India'),
  towers: towersSchema.default([]),
  adminIds: idList(50).default([]),
  engineerIds: idList(200).default([]),
});
export type CreateProjectRequest = z.infer<typeof createProjectSchema>;

export const updateProjectSchema = z
  .object({ ...projectDetailsSchema.partial().shape, status: z.enum(PROJECT_STATUSES).optional() })
  .refine((value) => Object.values(value).some((field) => field !== undefined), 'Nothing to update');
export type UpdateProjectRequest = z.infer<typeof updateProjectSchema>;

export const listProjectsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  q: z.string().trim().max(120).optional(),
  status: z.enum(PROJECT_STATUSES).optional(),
});
export type ListProjectsQuery = z.infer<typeof listProjectsQuerySchema>;

export const setProjectAdminsSchema = z.object({
  admins: z
    .array(z.object({ userId: z.uuid(), canManageEngineers: z.boolean().default(false) }))
    .max(50)
    .refine((list) => new Set(list.map((item) => item.userId)).size === list.length, 'An Admin is listed twice'),
});
export type SetProjectAdminsRequest = z.infer<typeof setProjectAdminsSchema>;

export const setProjectEngineersSchema = z.object({ engineerIds: idList(200) });
export type SetProjectEngineersRequest = z.infer<typeof setProjectEngineersSchema>;

export const renameTowerSchema = z.object({ name: required('the tower name', 60) });
export const addFloorSchema = z.object({
  units: z.coerce.number('Enter the number of units').int().min(1, 'At least 1 unit').max(50, 'At most 50 units'),
});
export const unitNumberSchema = required('the unit number', 20);
export const addUnitSchema = z.object({ unitNumber: unitNumberSchema.optional() });
export const updateUnitSchema = z
  .object({
    unitNumber: unitNumberSchema.optional(),
    unitType: optionalText(40).nullable(),
    bedrooms: z.coerce.number().int().min(0).max(20).nullable().optional(),
    bathrooms: z.coerce.number().int().min(0).max(20).nullable().optional(),
    sizeSqft: z.coerce.number().int().min(50, 'At least 50 sq ft').max(100000).nullable().optional(),
  })
  .refine((value) => Object.values(value).some((field) => field !== undefined), 'Nothing to update');
export type UpdateUnitRequest = z.infer<typeof updateUnitSchema>;

export interface ProjectListItem {
  id: string;
  code: string;
  name: string;
  city: string;
  type: ProjectType;
  status: ProjectStatus;
  towers: number;
  units: number;
  inspections: number;
  completedInspections: number;
  pendingInspections: number;
  createdAt: string;
}

export interface ProjectMember {
  userId: string;
  name: string;
  email: string;
  phone: string | null;
  status: UserStatus;
  /** Admins only: may add and remove engineers on this project. */
  canManageEngineers: boolean;
}

export interface ProjectDetail extends ProjectDetailsInput {
  id: string;
  code: string;
  status: ProjectStatus;
  createdAt: string;
  /** When the logo was last uploaded; null when the project has none. Changes whenever the image does. */
  logoUpdatedAt: string | null;
  towers: number;
  units: number;
  admins: ProjectMember[];
  engineers: ProjectMember[];
  /** What the caller may do on this project. */
  permissions: { manageProject: boolean; manageEngineers: boolean; assignInspections: boolean };
}

export interface UnitNode {
  id: string;
  unitNumber: string;
  unitType: string | null;
  bedrooms: number | null;
  bathrooms: number | null;
  sizeSqft: number | null;
  /** Status of the unit's latest inspection. */
  inspectionStatus: InspectionStatus | null;
}
export interface FloorNode {
  id: string;
  floorNumber: number;
  units: UnitNode[];
}
export interface TowerNode {
  id: string;
  name: string;
  floors: FloorNode[];
}
export interface ProjectStructure {
  projectId: string;
  towers: TowerNode[];
}

export interface ProjectSummary {
  towers: number;
  units: number;
  inspections: InspectionCounts;
  reinspections: number;
  reportsGenerated: number;
  reportsPending: number;
  averageRating: number | null;
  engineerPerformance: EngineerPerformanceRow[];
}
