import { z } from 'zod';
import type { RoleKey } from './enums.js';

export const loginRequestSchema = z.object({
  /** Email address or mobile number. */
  identifier: z.string().trim().min(3, 'Enter your email or mobile number').max(254),
  password: z.string().min(1, 'Enter your password').max(200),
});
export type LoginRequest = z.infer<typeof loginRequestSchema>;

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  role: RoleKey;
  /** True while the user is still on a temporary password. Every screen except the password page is closed to them. */
  mustChangePassword: boolean;
}

export interface AuthTokenResponse {
  accessToken: string;
  /** Lifetime of the access token in seconds. */
  expiresIn: number;
  user: AuthUser;
}
