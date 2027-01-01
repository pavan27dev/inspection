import { Inject, Injectable, type CanActivate, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { RoleKey } from '@hi/contracts';
import { TokenService } from '../../modules/auth/token.service.js';
import { UsersService } from '../../modules/users/users.service.js';
import { AppException } from '../app.exception.js';
import { ALLOW_TEMPORARY_PASSWORD_KEY, IS_PUBLIC_KEY } from '../decorators/auth.decorators.js';
import type { AppRequest } from '../request.types.js';

/**
 * Applied to every route. A route is open only when it is marked @Public().
 * The user is re-read on each request, so deactivating an account takes effect immediately
 * instead of when its access token expires.
 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(TokenService) private readonly tokens: TokenService,
    @Inject(UsersService) private readonly users: UsersService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean | undefined>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const request = context.switchToHttp().getRequest<AppRequest>();
    const header = request.header('authorization');
    const token = header?.startsWith('Bearer ') ? header.slice(7).trim() : null;
    if (!token) throw AppException.unauthenticated();

    const claims = this.tokens.verifyAccessToken(token);
    if (!claims) throw AppException.unauthenticated('Your session has expired');

    const user = await this.users.findById(claims.sub);
    if (!user || user.status !== 'ACTIVE') throw AppException.unauthenticated('Your session has expired');

    request.user = {
      id: user.id,
      name: user.name,
      email: user.email,
      phone: user.phone,
      // The role comes from the database, not the token, so a role change applies at once.
      role: user.role.key as RoleKey,
      mustChangePassword: user.mustChangePassword,
      sessionId: claims.sid,
    };

    // A temporary password opens nothing except the routes for replacing it.
    if (user.mustChangePassword) {
      const allowed = this.reflector.getAllAndOverride<boolean | undefined>(ALLOW_TEMPORARY_PASSWORD_KEY, [
        context.getHandler(),
        context.getClass(),
      ]);
      if (!allowed) throw AppException.passwordChangeRequired();
    }
    return true;
  }
}
