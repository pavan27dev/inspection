import { createParamDecorator, SetMetadata, type ExecutionContext } from '@nestjs/common';
import type { RoleKey } from '@hi/contracts';
import { AppException } from '../app.exception.js';
import type { AppRequest, RequestUser } from '../request.types.js';

export const IS_PUBLIC_KEY = 'auth:isPublic';
export const ROLES_KEY = 'auth:roles';
export const ALLOW_TEMPORARY_PASSWORD_KEY = 'auth:allowTemporaryPassword';

/** Marks a route as reachable without an access token. Every other route requires one. */
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);

/**
 * Lets a route be used by someone who is still on a temporary password.
 * Only the routes needed to see who you are and to set your own password carry this.
 */
export const AllowTemporaryPassword = () => SetMetadata(ALLOW_TEMPORARY_PASSWORD_KEY, true);

/** Restricts a controller or route to the listed roles. */
export const Roles = (...roles: RoleKey[]) => SetMetadata(ROLES_KEY, roles);

/** Injects the signed-in user into a route handler. */
export const CurrentUser = createParamDecorator((_data: unknown, context: ExecutionContext): RequestUser => {
  const request = context.switchToHttp().getRequest<AppRequest>();
  if (!request.user) throw AppException.unauthenticated();
  return request.user;
});
