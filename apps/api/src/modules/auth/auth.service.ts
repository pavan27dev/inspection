import { randomUUID } from 'node:crypto';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import {
  ERROR_CODES,
  type AuthTokenResponse,
  type ChangePasswordRequest,
  type LoginRequest,
  type RoleKey,
} from '@hi/contracts';
import { AppException } from '../../common/app.exception.js';
import type { RequestUser } from '../../common/request.types.js';
import { parseLoginIdentifier } from '../../common/utils/login-identifier.js';
import { AppConfig } from '../../config/app-config.js';
import { PrismaService } from '../../infra/prisma/prisma.service.js';
import { ActivityLogService } from '../audit/activity-log.service.js';
import { UsersService, type UserWithRole } from '../users/users.service.js';
import { PasswordService } from './password.service.js';
import { TokenService } from './token.service.js';

export interface ClientContext {
  ip: string | null;
  userAgent: string | null;
}

export interface IssuedSession {
  response: AuthTokenResponse;
  refreshToken: string;
  refreshExpiresAt: Date;
}

/**
 * Two requests can present the same refresh token within moments of each other
 * (two tabs waking up together). Inside this window the second one is told to
 * retry instead of being treated as theft; the browser already holds the rotated cookie.
 */
const ROTATION_GRACE_MS = 10_000;

@Injectable()
export class AuthService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(UsersService) private readonly users: UsersService,
    @Inject(PasswordService) private readonly passwords: PasswordService,
    @Inject(TokenService) private readonly tokens: TokenService,
    @Inject(ActivityLogService) private readonly activity: ActivityLogService,
    @Inject(AppConfig) private readonly config: AppConfig,
  ) {}

  async login(credentials: LoginRequest, client: ClientContext): Promise<IssuedSession> {
    const identifier = parseLoginIdentifier(credentials.identifier, this.config.defaultPhoneCountryCode);
    const user = identifier.kind === 'invalid' ? null : await this.users.findByLoginIdentifier(identifier);
    const passwordMatches = await this.passwords.verify(credentials.password, user?.passwordHash);

    if (!user || !passwordMatches) {
      await this.activity.record({
        actorId: user?.id,
        action: 'auth.login_failed',
        entityType: 'user',
        entityId: user?.id,
        ip: client.ip,
      });
      // One message for every failure, so the response does not reveal which accounts exist.
      throw new AppException(
        ERROR_CODES.INVALID_CREDENTIALS,
        HttpStatus.UNAUTHORIZED,
        'The email, mobile number or password is incorrect',
      );
    }

    if (user.status !== 'ACTIVE') {
      await this.activity.record({
        actorId: user.id,
        action: 'auth.login_blocked_inactive',
        entityType: 'user',
        entityId: user.id,
        ip: client.ip,
      });
      throw new AppException(
        ERROR_CODES.ACCOUNT_INACTIVE,
        HttpStatus.FORBIDDEN,
        'This account is not active. Ask your administrator to enable it.',
      );
    }

    const now = new Date();
    const session = await this.createSession(user, randomUUID(), client, now);
    await this.users.markLoggedIn(user.id, now);
    await this.activity.record({
      actorId: user.id,
      action: 'auth.login',
      entityType: 'user',
      entityId: user.id,
      ip: client.ip,
    });
    return session;
  }

  /** Exchanges a refresh token for a new access token and a new refresh token. */
  async refresh(refreshToken: string | undefined, client: ClientContext): Promise<IssuedSession> {
    if (!refreshToken) throw AppException.sessionExpired();

    const now = new Date();
    const existing = await this.prisma.userSession.findUnique({
      where: { refreshTokenHash: this.tokens.hashRefreshToken(refreshToken) },
      include: { user: { include: { role: { select: { key: true } } } } },
    });
    if (!existing) throw AppException.sessionExpired();

    if (existing.revokedAt) {
      if (now.getTime() - existing.revokedAt.getTime() <= ROTATION_GRACE_MS) {
        // Rotation leaves a live successor in the family. Logout and theft handling leave none.
        const successors = await this.prisma.userSession.count({
          where: { familyId: existing.familyId, revokedAt: null },
        });
        throw successors > 0 ? AppException.refreshSuperseded() : AppException.sessionExpired();
      }
      // A token that was rotated long ago is being replayed: assume it was stolen and end every session in its family.
      await this.revokeFamily(existing.familyId, now);
      await this.activity.record({
        actorId: existing.userId,
        action: 'auth.refresh_reuse_detected',
        entityType: 'user_session',
        entityId: existing.id,
        ip: client.ip,
      });
      throw AppException.sessionExpired();
    }

    if (existing.expiresAt <= now) throw AppException.sessionExpired();

    if (existing.user.status !== 'ACTIVE') {
      await this.revokeFamily(existing.familyId, now);
      throw AppException.sessionExpired();
    }

    // Revoke-then-create. The conditional update makes rotation safe when two requests race.
    const revoked = await this.prisma.userSession.updateMany({
      where: { id: existing.id, revokedAt: null },
      data: { revokedAt: now },
    });
    if (revoked.count === 0) throw AppException.refreshSuperseded();

    return this.createSession(existing.user, existing.familyId, client, now);
  }

  /** Ends the session behind this refresh token. Unknown tokens are ignored. */
  async logout(refreshToken: string | undefined, client: ClientContext): Promise<void> {
    if (!refreshToken) return;
    const session = await this.prisma.userSession.findUnique({
      where: { refreshTokenHash: this.tokens.hashRefreshToken(refreshToken) },
    });
    if (!session) return;

    await this.revokeFamily(session.familyId, new Date());
    await this.activity.record({
      actorId: session.userId,
      action: 'auth.logout',
      entityType: 'user',
      entityId: session.userId,
      ip: client.ip,
    });
  }

  /**
   * Replaces the signed-in user's password after checking the current one.
   * Their other devices are signed out; the device making the change stays signed in.
   */
  async changePassword(user: RequestUser, input: ChangePasswordRequest, client: ClientContext): Promise<void> {
    const record = await this.prisma.user.findUnique({ where: { id: user.id }, select: { passwordHash: true } });
    const currentMatches = await this.passwords.verify(input.currentPassword, record?.passwordHash);
    if (!record || !currentMatches) {
      await this.activity.record({
        actorId: user.id,
        action: 'auth.password_change_failed',
        entityType: 'user',
        entityId: user.id,
        ip: client.ip,
      });
      throw AppException.validation([{ path: 'currentPassword', message: 'Your current password is incorrect' }]);
    }

    const passwordHash = await this.passwords.hash(input.newPassword);
    const now = new Date();
    await this.prisma.$transaction([
      this.prisma.user.update({ where: { id: user.id }, data: { passwordHash, mustChangePassword: false } }),
      this.prisma.userSession.updateMany({
        where: { userId: user.id, revokedAt: null, id: { not: user.sessionId } },
        data: { revokedAt: now },
      }),
    ]);
    await this.activity.record({
      actorId: user.id,
      action: 'auth.password_changed',
      entityType: 'user',
      entityId: user.id,
      ip: client.ip,
    });
  }

  private async createSession(
    user: UserWithRole,
    familyId: string,
    client: ClientContext,
    now: Date,
  ): Promise<IssuedSession> {
    const refreshToken = this.tokens.generateRefreshToken();
    const refreshExpiresAt = new Date(now.getTime() + this.config.refreshTokenTtlDays * 86_400_000);

    const session = await this.prisma.userSession.create({
      data: {
        userId: user.id,
        familyId,
        refreshTokenHash: this.tokens.hashRefreshToken(refreshToken),
        userAgent: client.userAgent?.slice(0, 500) ?? null,
        ip: client.ip,
        expiresAt: refreshExpiresAt,
      },
    });

    return {
      refreshToken,
      refreshExpiresAt,
      response: {
        accessToken: this.tokens.signAccessToken({
          sub: user.id,
          role: user.role.key as RoleKey,
          sid: session.id,
        }),
        expiresIn: this.config.accessTokenTtlSeconds,
        user: this.users.toAuthUser(user),
      },
    };
  }

  private async revokeFamily(familyId: string, at: Date): Promise<void> {
    await this.prisma.userSession.updateMany({
      where: { familyId, revokedAt: null },
      data: { revokedAt: at },
    });
  }
}
