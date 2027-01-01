import { createHash, randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { RoleKey } from '@hi/contracts';
import jwt from 'jsonwebtoken';
import { AppConfig } from '../../config/app-config.js';

const ISSUER = 'home-inspection-api';
const AUDIENCE = 'home-inspection-web';

export interface AccessTokenClaims {
  /** User id. */
  sub: string;
  role: RoleKey;
  /** Session id the token was issued for. */
  sid: string;
}

@Injectable()
export class TokenService {
  constructor(@Inject(AppConfig) private readonly config: AppConfig) {}

  signAccessToken(claims: AccessTokenClaims): string {
    return jwt.sign({ role: claims.role, sid: claims.sid }, this.config.jwtAccessSecret, {
      algorithm: 'HS256',
      subject: claims.sub,
      issuer: ISSUER,
      audience: AUDIENCE,
      expiresIn: this.config.accessTokenTtlSeconds,
    });
  }

  /** Returns the claims of a valid, unexpired access token, or null. */
  verifyAccessToken(token: string): AccessTokenClaims | null {
    try {
      const payload = jwt.verify(token, this.config.jwtAccessSecret, {
        algorithms: ['HS256'],
        issuer: ISSUER,
        audience: AUDIENCE,
      });
      if (typeof payload === 'string' || !payload.sub || typeof payload.sid !== 'string') return null;
      return { sub: payload.sub, role: payload.role as RoleKey, sid: payload.sid };
    } catch {
      return null;
    }
  }

  /** A new opaque refresh token: 48 random bytes, URL-safe. */
  generateRefreshToken(): string {
    return randomBytes(48).toString('base64url');
  }

  /** Only this hash is stored, so a database leak does not expose usable refresh tokens. */
  hashRefreshToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }
}
