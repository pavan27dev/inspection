import type { RoleKey } from '@hi/contracts';
import type { Request } from 'express';

/** The signed-in user attached to a request by the authentication guard. */
export interface RequestUser {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  role: RoleKey;
  mustChangePassword: boolean;
  sessionId: string;
}

export interface AppRequest extends Request {
  requestId: string;
  user?: RequestUser;
}
