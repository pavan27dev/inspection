import { Inject, Injectable, type CanActivate, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { RoleKey } from '@hi/contracts';
import { AppException } from '../app.exception.js';
import { ROLES_KEY } from '../decorators/auth.decorators.js';
import type { AppRequest } from '../request.types.js';

/** Enforces @Roles(...). Runs after JwtAuthGuard, so request.user is already set. */
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(@Inject(Reflector) private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const required = this.reflector.getAllAndOverride<RoleKey[] | undefined>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!required || required.length === 0) return true;

    const user = context.switchToHttp().getRequest<AppRequest>().user;
    if (!user) throw AppException.unauthenticated();
    if (!required.includes(user.role)) throw AppException.forbidden();
    return true;
  }
}
