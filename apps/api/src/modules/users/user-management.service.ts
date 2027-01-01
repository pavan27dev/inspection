import { Inject, Injectable } from '@nestjs/common';
import type {
  CreateUserRequest,
  ListUsersQuery,
  ManagedRole,
  ManagedUser,
  Paginated,
  RoleKey,
  UpdateUserRequest,
  UserStatus,
} from '@hi/contracts';
import { inspectionScope } from '../../common/access/scope.js';
import { AppException } from '../../common/app.exception.js';
import type { RequestUser } from '../../common/request.types.js';
import { normalizePhone } from '../../common/utils/login-identifier.js';
import { AppConfig } from '../../config/app-config.js';
import { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../infra/prisma/prisma.service.js';
import { ActivityLogService } from '../audit/activity-log.service.js';
import { PasswordService } from '../auth/password.service.js';

const managedUserSelect = {
  id: true,
  name: true,
  email: true,
  phone: true,
  status: true,
  mustChangePassword: true,
  lastLoginAt: true,
  createdAt: true,
  role: { select: { key: true } },
  _count: { select: { projectAdmins: true, projectEngineers: true } },
} satisfies Prisma.UserSelect;

type ManagedUserRecord = Prisma.UserGetPayload<{ select: typeof managedUserSelect }>;

const ROLE_NOUN: Record<ManagedRole, string> = { ADMIN: 'Admin', ENGINEER: 'Engineer' };

/**
 * Accounts a Super Admin manages. Every method takes the role it is working on and
 * filters by it, so the Admin endpoints can never read or change an Engineer or a Super Admin.
 */
@Injectable()
export class UserManagementService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(PasswordService) private readonly passwords: PasswordService,
    @Inject(ActivityLogService) private readonly activity: ActivityLogService,
    @Inject(AppConfig) private readonly config: AppConfig,
  ) {}

  /**
   * `team` narrows the list further. An Admin's list is narrowed to the engineers who work
   * with them, see teamOf.
   */
  async list(role: ManagedRole, query: ListUsersQuery, team: Prisma.UserWhereInput = {}): Promise<Paginated<ManagedUser>> {
    const where: Prisma.UserWhereInput = { role: { key: role }, AND: [team] };
    if (query.status) where.status = query.status;
    if (query.q) {
      const digits = query.q.replace(/\D/g, '');
      where.OR = [
        { name: { contains: query.q, mode: 'insensitive' } },
        { email: { contains: query.q, mode: 'insensitive' } },
        // A typed number matches however it is spaced or prefixed.
        ...(digits.length >= 3 ? [{ phone: { contains: digits } }] : []),
      ];
    }

    const [total, rows] = await Promise.all([
      this.prisma.user.count({ where }),
      this.prisma.user.findMany({
        where,
        // Newest first; id breaks ties so pages never overlap.
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
        select: managedUserSelect,
      }),
    ]);

    return {
      data: rows.map(toManagedUser),
      meta: { page: query.page, limit: query.limit, total, totalPages: Math.max(1, Math.ceil(total / query.limit)) },
    };
  }

  async get(role: ManagedRole, id: string): Promise<ManagedUser> {
    return toManagedUser(await this.findOrThrow(role, id));
  }

  async create(role: ManagedRole, input: CreateUserRequest, actor: RequestUser, ip: string | null): Promise<ManagedUser> {
    const phone = this.requirePhone(input.phone);
    await this.assertAvailable({ email: input.email, phone });

    const roleRecord = await this.prisma.role.findUnique({ where: { key: role } });
    if (!roleRecord) throw new Error(`Role ${role} is missing. Run the seed.`);

    const passwordHash = await this.passwords.hash(input.password);
    const created = await this.guardUnique({ email: input.email, phone }, () =>
      this.prisma.user.create({
        data: {
          name: input.name,
          email: input.email,
          phone,
          passwordHash,
          roleId: roleRecord.id,
          status: 'ACTIVE',
          mustChangePassword: true,
          createdById: actor.id,
        },
        select: managedUserSelect,
      }),
    );

    await this.activity.record({
      actorId: actor.id,
      action: 'user.created',
      entityType: 'user',
      entityId: created.id,
      metadata: { role },
      ip,
    });
    return toManagedUser(created);
  }

  async update(
    role: ManagedRole,
    id: string,
    input: UpdateUserRequest,
    actor: RequestUser,
    ip: string | null,
  ): Promise<ManagedUser> {
    const existing = await this.findOrThrow(role, id);

    const data: Prisma.UserUpdateInput = {};
    const changed: string[] = [];
    if (input.name !== undefined && input.name !== existing.name) {
      data.name = input.name;
      changed.push('name');
    }
    if (input.email !== undefined && input.email !== existing.email) {
      data.email = input.email;
      changed.push('email');
    }
    if (input.phone !== undefined) {
      const phone = this.requirePhone(input.phone);
      if (phone !== existing.phone) {
        data.phone = phone;
        changed.push('phone');
      }
    }
    if (changed.length === 0) return toManagedUser(existing);

    const identifiers = { email: data.email as string | undefined, phone: data.phone as string | undefined };
    await this.assertAvailable(identifiers, id);
    const updated = await this.guardUnique(identifiers, () =>
      this.prisma.user.update({ where: { id }, data, select: managedUserSelect }),
    );

    await this.activity.record({
      actorId: actor.id,
      action: 'user.updated',
      entityType: 'user',
      entityId: id,
      metadata: { role, changed },
      ip,
    });
    return toManagedUser(updated);
  }

  /** Activates or deactivates an account. Deactivating signs the user out everywhere at once. */
  async setStatus(
    role: ManagedRole,
    id: string,
    status: 'ACTIVE' | 'DEACTIVATED',
    actor: RequestUser,
    ip: string | null,
  ): Promise<ManagedUser> {
    const existing = await this.findOrThrow(role, id);
    if (existing.status === status) return toManagedUser(existing);

    const now = new Date();
    const [updated] = await this.prisma.$transaction([
      this.prisma.user.update({ where: { id }, data: { status }, select: managedUserSelect }),
      ...(status === 'DEACTIVATED'
        ? [this.prisma.userSession.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: now } })]
        : []),
    ]);

    await this.activity.record({
      actorId: actor.id,
      action: status === 'DEACTIVATED' ? 'user.deactivated' : 'user.activated',
      entityType: 'user',
      entityId: id,
      metadata: { role },
      ip,
    });
    return toManagedUser(updated);
  }

  /**
   * Sets a new temporary password. The user is signed out everywhere and must
   * choose their own password the next time they sign in.
   */
  async resetPassword(
    role: ManagedRole,
    id: string,
    password: string,
    actor: RequestUser,
    ip: string | null,
  ): Promise<void> {
    await this.findOrThrow(role, id);
    const passwordHash = await this.passwords.hash(password);
    const now = new Date();

    await this.prisma.$transaction([
      this.prisma.user.update({ where: { id }, data: { passwordHash, mustChangePassword: true } }),
      this.prisma.userSession.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: now } }),
    ]);

    await this.activity.record({
      actorId: actor.id,
      action: 'user.password_reset',
      entityType: 'user',
      entityId: id,
      metadata: { role },
      ip,
    });
  }

  /**
   * The engineers an Admin works with: those on a project the Admin is assigned to, and those
   * currently assigned to an inspection the Admin is responsible for. An engineer outside this
   * group does not exist as far as the Admin's screens are concerned.
   */
  teamOf(admin: RequestUser): Prisma.UserWhereInput {
    return {
      OR: [
        { projectEngineers: { some: { project: { admins: { some: { userId: admin.id } } } } } },
        { assignments: { some: { unassignedAt: null, inspection: inspectionScope(admin) } } },
      ],
    };
  }

  /** An Admin sets a new temporary password for an engineer of their own team. */
  async resetPasswordAsAdmin(admin: RequestUser, id: string, password: string, ip: string | null): Promise<void> {
    const member = await this.prisma.user.findFirst({
      where: { id, role: { key: 'ENGINEER' }, AND: [this.teamOf(admin)] },
      select: { id: true },
    });
    if (!member) throw AppException.notFound('Engineer not found');
    await this.resetPassword('ENGINEER', id, password, admin, ip);
  }

  private async findOrThrow(role: ManagedRole, id: string): Promise<ManagedUserRecord> {
    const user = await this.prisma.user.findFirst({ where: { id, role: { key: role } }, select: managedUserSelect });
    if (!user) throw AppException.notFound(`${ROLE_NOUN[role]} not found`);
    return user;
  }

  private requirePhone(raw: string): string {
    const phone = normalizePhone(raw, this.config.defaultPhoneCountryCode);
    if (!phone) throw AppException.validation([{ path: 'phone', message: 'Enter a valid mobile number' }]);
    return phone;
  }

  /** Reports which of the email and phone is already used by another account, by field. */
  private async assertAvailable(identifiers: { email?: string; phone?: string }, exceptId?: string): Promise<void> {
    const conditions: Prisma.UserWhereInput[] = [];
    if (identifiers.email) conditions.push({ email: identifiers.email });
    if (identifiers.phone) conditions.push({ phone: identifiers.phone });
    if (conditions.length === 0) return;

    const clashes = await this.prisma.user.findMany({
      where: { OR: conditions, ...(exceptId ? { id: { not: exceptId } } : {}) },
      select: { email: true, phone: true },
    });
    if (clashes.length === 0) return;

    const details: Array<{ path: string; message: string }> = [];
    if (identifiers.email && clashes.some((user) => user.email === identifiers.email)) {
      details.push({ path: 'email', message: 'Another account already uses this email address' });
    }
    if (identifiers.phone && clashes.some((user) => user.phone === identifiers.phone)) {
      details.push({ path: 'phone', message: 'Another account already uses this mobile number' });
    }
    throw AppException.conflict('An account with these details already exists', details);
  }

  /** Two requests can pass assertAvailable together; the unique indexes settle it and this turns that into a 409. */
  private async guardUnique<T>(identifiers: { email?: string; phone?: string }, write: () => Promise<T>): Promise<T> {
    try {
      return await write();
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        await this.assertAvailable(identifiers);
        throw AppException.conflict('An account with these details already exists');
      }
      throw error;
    }
  }
}

function toManagedUser(user: ManagedUserRecord): ManagedUser {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    phone: user.phone,
    role: user.role.key as RoleKey,
    status: user.status as UserStatus,
    mustChangePassword: user.mustChangePassword,
    lastLoginAt: user.lastLoginAt?.toISOString() ?? null,
    createdAt: user.createdAt.toISOString(),
    assignedProjects: user._count.projectAdmins + user._count.projectEngineers,
  };
}
