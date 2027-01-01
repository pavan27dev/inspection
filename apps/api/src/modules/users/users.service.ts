import { Inject, Injectable } from '@nestjs/common';
import type { AuthUser, RoleKey } from '@hi/contracts';
import type { LoginIdentifier } from '../../common/utils/login-identifier.js';
import { PrismaService } from '../../infra/prisma/prisma.service.js';

const withRole = { role: { select: { key: true } } } as const;

export type UserWithRole = NonNullable<Awaited<ReturnType<UsersService['findById']>>>;

@Injectable()
export class UsersService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  findById(id: string) {
    return this.prisma.user.findUnique({ where: { id }, include: withRole });
  }

  findByLoginIdentifier(identifier: Exclude<LoginIdentifier, { kind: 'invalid' }>) {
    return this.prisma.user.findUnique({
      where: identifier.kind === 'email' ? { email: identifier.value } : { phone: identifier.value },
      include: withRole,
    });
  }

  async markLoggedIn(id: string, at: Date): Promise<void> {
    await this.prisma.user.update({ where: { id }, data: { lastLoginAt: at } });
  }

  /** The user fields that are safe to send to the browser. Never includes the password hash. */
  toAuthUser(user: UserWithRole): AuthUser {
    return {
      id: user.id,
      name: user.name,
      email: user.email,
      phone: user.phone,
      role: user.role.key as RoleKey,
      mustChangePassword: user.mustChangePassword,
    };
  }
}
