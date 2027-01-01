import { Body, Controller, Get, HttpCode, Inject, Post, Req, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import {
  changePasswordSchema,
  ERROR_CODES,
  loginRequestSchema,
  type AuthTokenResponse,
  type AuthUser,
  type ChangePasswordRequest,
  type LoginRequest,
} from '@hi/contracts';
import type { CookieOptions, Response } from 'express';
import { AppException } from '../../common/app.exception.js';
import { AllowTemporaryPassword, CurrentUser, Public } from '../../common/decorators/auth.decorators.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import type { AppRequest, RequestUser } from '../../common/request.types.js';
import { AppConfig } from '../../config/app-config.js';
import { AuthService, type ClientContext, type IssuedSession } from './auth.service.js';

export const REFRESH_COOKIE = 'hi_refresh';
/** The cookie is sent only to the auth endpoints, never with ordinary API calls. */
const REFRESH_COOKIE_PATH = '/api/v1/auth';

const LOGIN_ATTEMPTS_PER_MINUTE = Number(process.env.LOGIN_RATE_LIMIT_PER_MINUTE ?? 10);

@ApiTags('Auth')
@Controller('auth')
export class AuthController {
  constructor(
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(AppConfig) private readonly config: AppConfig,
  ) {}

  @Public()
  @Post('login')
  @HttpCode(200)
  @Throttle({ default: { limit: LOGIN_ATTEMPTS_PER_MINUTE, ttl: 60_000 } })
  @ApiOperation({ summary: 'Sign in with an email address or mobile number and a password' })
  @ApiBody({
    schema: {
      type: 'object',
      required: ['identifier', 'password'],
      properties: {
        identifier: { type: 'string', example: 'admin@example.com', description: 'Email or mobile number' },
        password: { type: 'string', format: 'password' },
      },
    },
  })
  async login(
    @Body(new ZodValidationPipe(loginRequestSchema)) body: LoginRequest,
    @Req() request: AppRequest,
    @Res({ passthrough: true }) response: Response,
  ): Promise<AuthTokenResponse> {
    const session = await this.auth.login(body, clientContext(request));
    this.setRefreshCookie(response, session);
    return session.response;
  }

  @Public()
  @Post('refresh')
  @HttpCode(200)
  @ApiCookieAuth(REFRESH_COOKIE)
  @ApiOperation({ summary: 'Rotate the refresh cookie and get a new access token' })
  async refresh(
    @Req() request: AppRequest,
    @Res({ passthrough: true }) response: Response,
  ): Promise<AuthTokenResponse> {
    try {
      const session = await this.auth.refresh(readRefreshCookie(request), clientContext(request));
      this.setRefreshCookie(response, session);
      return session.response;
    } catch (error) {
      // A superseded refresh must not clear the cookie: the winning request has just set the new one.
      const superseded = error instanceof AppException && error.code === ERROR_CODES.REFRESH_SUPERSEDED;
      if (!superseded) this.clearRefreshCookie(response);
      throw error;
    }
  }

  @Public()
  @Post('logout')
  @HttpCode(204)
  @ApiOperation({ summary: 'End the current session on this device' })
  async logout(@Req() request: AppRequest, @Res({ passthrough: true }) response: Response): Promise<void> {
    await this.auth.logout(readRefreshCookie(request), clientContext(request));
    this.clearRefreshCookie(response);
  }

  @Get('me')
  @AllowTemporaryPassword()
  @ApiBearerAuth()
  @ApiOperation({ summary: 'The signed-in user' })
  me(@CurrentUser() user: RequestUser): AuthUser {
    return {
      id: user.id,
      name: user.name,
      email: user.email,
      phone: user.phone,
      role: user.role,
      mustChangePassword: user.mustChangePassword,
    };
  }

  @Post('change-password')
  @HttpCode(204)
  @AllowTemporaryPassword()
  @Throttle({ default: { limit: LOGIN_ATTEMPTS_PER_MINUTE, ttl: 60_000 } })
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Replace your own password. Signs you out on your other devices.' })
  @ApiBody({
    schema: {
      type: 'object',
      required: ['currentPassword', 'newPassword'],
      properties: {
        currentPassword: { type: 'string', format: 'password' },
        newPassword: { type: 'string', format: 'password', minLength: 10 },
      },
    },
  })
  async changePassword(
    @CurrentUser() user: RequestUser,
    @Body(new ZodValidationPipe(changePasswordSchema)) body: ChangePasswordRequest,
    @Req() request: AppRequest,
  ): Promise<void> {
    await this.auth.changePassword(user, body, clientContext(request));
  }

  private cookieOptions(): CookieOptions {
    return {
      httpOnly: true,
      secure: this.config.cookieSecure,
      sameSite: this.config.cookieSameSite,
      path: REFRESH_COOKIE_PATH,
    };
  }

  private setRefreshCookie(response: Response, session: IssuedSession): void {
    response.cookie(REFRESH_COOKIE, session.refreshToken, {
      ...this.cookieOptions(),
      expires: session.refreshExpiresAt,
    });
  }

  private clearRefreshCookie(response: Response): void {
    response.clearCookie(REFRESH_COOKIE, this.cookieOptions());
  }
}

function readRefreshCookie(request: AppRequest): string | undefined {
  const value: unknown = (request.cookies as Record<string, unknown> | undefined)?.[REFRESH_COOKIE];
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function clientContext(request: AppRequest): ClientContext {
  return { ip: request.ip ?? null, userAgent: request.header('user-agent') ?? null };
}
