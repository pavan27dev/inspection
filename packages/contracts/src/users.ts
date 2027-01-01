import { z } from 'zod';
import type { RoleKey } from './enums.js';

export const USER_STATUSES = ['INVITED', 'ACTIVE', 'DEACTIVATED'] as const;
export type UserStatus = (typeof USER_STATUSES)[number];

export const USER_STATUS_LABELS: Record<UserStatus, string> = {
  INVITED: 'Invited',
  ACTIVE: 'Active',
  DEACTIVATED: 'Deactivated',
};

export const PASSWORD_MIN_LENGTH = 10;
export const PASSWORD_MAX_LENGTH = 128;

/** One password rule for the whole product: length matters more than symbols. */
export const passwordSchema = z
  .string()
  .min(PASSWORD_MIN_LENGTH, `Use at least ${PASSWORD_MIN_LENGTH} characters`)
  .max(PASSWORD_MAX_LENGTH, `Use at most ${PASSWORD_MAX_LENGTH} characters`)
  .refine((value) => value.trim().length === value.length, 'The password cannot start or end with a space');

const nameSchema = z.string().trim().min(2, 'Enter the full name').max(120, 'Use at most 120 characters');
const emailSchema = z.string().trim().toLowerCase().pipe(z.email('Enter a valid email address').max(254));
/** Loose here; the API normalises to E.164 and rejects numbers that cannot be real. */
const phoneSchema = z
  .string()
  .trim()
  .regex(/^[+\d][\d\s().-]{7,19}$/, 'Enter a valid mobile number');

/** The two kinds of account a Super Admin manages. */
export const MANAGED_ROLES = ['ADMIN', 'ENGINEER'] as const;
export type ManagedRole = (typeof MANAGED_ROLES)[number];

/** The details that identify a person: used whole by the edit form, and as the base of create and update. */
export const userProfileSchema = z.object({
  name: nameSchema,
  email: emailSchema,
  phone: phoneSchema,
});
export type UserProfile = z.infer<typeof userProfileSchema>;

export const createUserSchema = z.object({
  ...userProfileSchema.shape,
  /** A temporary password. The user must replace it the first time they sign in. */
  password: passwordSchema,
});
export type CreateUserRequest = z.infer<typeof createUserSchema>;

export const updateUserSchema = userProfileSchema
  .partial()
  .refine((value) => Object.values(value).some((field) => field !== undefined), 'Nothing to update');
export type UpdateUserRequest = z.infer<typeof updateUserSchema>;

export const setUserStatusSchema = z.object({
  status: z.enum(['ACTIVE', 'DEACTIVATED']),
});
export type SetUserStatusRequest = z.infer<typeof setUserStatusSchema>;

export const resetUserPasswordSchema = z.object({
  /** A new temporary password. The user must replace it at their next sign-in. */
  password: passwordSchema,
});
export type ResetUserPasswordRequest = z.infer<typeof resetUserPasswordSchema>;

export const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, 'Enter your current password').max(200),
    newPassword: passwordSchema,
  })
  .refine((value) => value.newPassword !== value.currentPassword, {
    path: ['newPassword'],
    message: 'Choose a password you have not just been using',
  });
export type ChangePasswordRequest = z.infer<typeof changePasswordSchema>;

export const USER_LIST_STATUS_FILTERS = ['ACTIVE', 'DEACTIVATED'] as const;

export const listUsersQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  /** Matches name, email or mobile number. */
  q: z.string().trim().max(120).optional(),
  status: z.enum(USER_LIST_STATUS_FILTERS).optional(),
});
export type ListUsersQuery = z.infer<typeof listUsersQuerySchema>;

export interface ManagedUser {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  role: RoleKey;
  status: UserStatus;
  /** True until the user replaces a temporary password with their own. */
  mustChangePassword: boolean;
  lastLoginAt: string | null;
  createdAt: string;
  /** B2B projects this user is assigned to. */
  assignedProjects: number;
}

export interface Paginated<T> {
  data: T[];
  meta: { page: number; limit: number; total: number; totalPages: number };
}
