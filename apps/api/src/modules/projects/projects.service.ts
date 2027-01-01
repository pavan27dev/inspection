import { Inject, Injectable } from '@nestjs/common';
import {
  STATUS_BUCKETS,
  STATUS_TO_BUCKET,
  type CreateProjectRequest,
  type EngineerPerformanceRow,
  type InspectionCounts,
  type ListProjectsQuery,
  type Paginated,
  type ProjectDetail,
  type ProjectListItem,
  type ProjectMember,
  type ProjectStatus,
  type ProjectSummary,
  type ProjectType,
  type SetProjectAdminsRequest,
  type UpdateProjectRequest,
  type UserOption,
  type UserStatus,
} from '@hi/contracts';
import { projectScope } from '../../common/access/scope.js';
import { AppException } from '../../common/app.exception.js';
import type { RequestUser } from '../../common/request.types.js';
import { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../infra/prisma/prisma.service.js';
import { ActivityLogService } from '../audit/activity-log.service.js';
import { FilesService, IMAGE_TYPES } from '../files/files.service.js';
import { NotificationsService, type NotificationEntry } from '../notifications/notifications.service.js';
import { ProjectStructureService, STRUCTURE_TX } from './project-structure.service.js';

const memberSelect = { id: true, name: true, email: true, phone: true, status: true } satisfies Prisma.UserSelect;

const projectDetailSelect = {
  id: true,
  code: true,
  name: true,
  type: true,
  location: true,
  address: true,
  pinCode: true,
  city: true,
  state: true,
  country: true,
  status: true,
  createdAt: true,
  logoFile: { select: { createdAt: true } },
  admins: {
    orderBy: { user: { name: 'asc' } },
    select: { canManageEngineers: true, user: { select: memberSelect } },
  },
  engineers: { orderBy: { user: { name: 'asc' } }, select: { user: { select: memberSelect } } },
  _count: { select: { towers: true, units: true } },
} satisfies Prisma.ProjectSelect;

type ProjectDetailRecord = Prisma.ProjectGetPayload<{ select: typeof projectDetailSelect }>;

const statusList = (statuses: readonly string[]) =>
  Prisma.join(statuses.map((status) => Prisma.sql`${status}::inspection_status`));

const emptyCounts = (): InspectionCounts => ({
  total: 0,
  pending: 0,
  inProgress: 0,
  completed: 0,
  reinspection: 0,
  cancelled: 0,
});

@Injectable()
export class ProjectsService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(ProjectStructureService) private readonly structure: ProjectStructureService,
    @Inject(NotificationsService) private readonly notifications: NotificationsService,
    @Inject(ActivityLogService) private readonly activity: ActivityLogService,
    @Inject(FilesService) private readonly files: FilesService,
  ) {}

  /** Replaces the project's logo. The previous image is deleted. */
  async setLogo(id: string, body: unknown, actor: RequestUser, ip: string | null): Promise<ProjectDetail> {
    const file = this.files.check(body, IMAGE_TYPES);
    const project = await this.prisma.project.findUnique({ where: { id }, select: { logoFileId: true } });
    if (!project) throw AppException.notFound('Project not found');

    const stored = await this.files.store(file, 'logos', actor.id);
    await this.prisma.project.update({ where: { id }, data: { logoFileId: stored.id } });
    if (project.logoFileId) await this.files.remove(project.logoFileId);

    await this.activity.record({ actorId: actor.id, action: 'project.logo_changed', entityType: 'project', entityId: id, projectId: id, ip });
    return this.get(actor, id);
  }

  async removeLogo(id: string, actor: RequestUser, ip: string | null): Promise<ProjectDetail> {
    const project = await this.prisma.project.findUnique({ where: { id }, select: { logoFileId: true } });
    if (!project) throw AppException.notFound('Project not found');
    if (project.logoFileId) {
      await this.prisma.project.update({ where: { id }, data: { logoFileId: null } });
      await this.files.remove(project.logoFileId);
      await this.activity.record({ actorId: actor.id, action: 'project.logo_removed', entityType: 'project', entityId: id, projectId: id, ip });
    }
    return this.get(actor, id);
  }

  async logo(user: RequestUser, id: string): Promise<{ body: Buffer; contentType: string }> {
    const project = await this.prisma.project.findFirst({
      where: { AND: [{ id }, projectScope(user)] },
      select: { logoFileId: true },
    });
    if (!project?.logoFileId) throw AppException.notFound('This project has no logo');
    return this.files.read(project.logoFileId);
  }

  async list(user: RequestUser, query: ListProjectsQuery): Promise<Paginated<ProjectListItem>> {
    const filters: Prisma.ProjectWhereInput[] = [projectScope(user)];
    if (query.status) filters.push({ status: query.status });
    if (query.q) {
      filters.push({
        OR: [
          { name: { contains: query.q, mode: 'insensitive' } },
          { code: { contains: query.q, mode: 'insensitive' } },
          { city: { contains: query.q, mode: 'insensitive' } },
          { location: { contains: query.q, mode: 'insensitive' } },
        ],
      });
    }
    const where: Prisma.ProjectWhereInput = { AND: filters };

    const [total, rows] = await Promise.all([
      this.prisma.project.count({ where }),
      this.prisma.project.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
        select: {
          id: true,
          code: true,
          name: true,
          city: true,
          type: true,
          status: true,
          createdAt: true,
          _count: { select: { towers: true, units: true } },
        },
      }),
    ]);

    const counts = new Map<string, { inspections: number; completed: number; pending: number }>();
    if (rows.length > 0) {
      const ids = Prisma.join(rows.map((row) => Prisma.sql`${row.id}::uuid`));
      const grouped = await this.prisma.$queryRaw<
        Array<{ projectId: string; inspections: number; completed: number; pending: number }>
      >(Prisma.sql`
        SELECT
          un.project_id AS "projectId",
          COUNT(*) FILTER (WHERE i.status NOT IN (${statusList(STATUS_BUCKETS.cancelled)}))::int AS "inspections",
          COUNT(*) FILTER (WHERE i.status IN (${statusList(STATUS_BUCKETS.completed)}))::int AS "completed",
          COUNT(*) FILTER (WHERE i.status IN (${statusList(STATUS_BUCKETS.pending)}))::int AS "pending"
        FROM inspections i
        JOIN units un ON un.id = i.unit_id
        WHERE un.project_id IN (${ids})
        GROUP BY un.project_id
      `);
      for (const row of grouped) counts.set(row.projectId, row);
    }

    return {
      data: rows.map((row) => ({
        id: row.id,
        code: row.code,
        name: row.name,
        city: row.city,
        type: row.type as ProjectType,
        status: row.status as ProjectStatus,
        towers: row._count.towers,
        units: row._count.units,
        inspections: counts.get(row.id)?.inspections ?? 0,
        completedInspections: counts.get(row.id)?.completed ?? 0,
        pendingInspections: counts.get(row.id)?.pending ?? 0,
        createdAt: row.createdAt.toISOString(),
      })),
      meta: { page: query.page, limit: query.limit, total, totalPages: Math.max(1, Math.ceil(total / query.limit)) },
    };
  }

  async get(user: RequestUser, id: string): Promise<ProjectDetail> {
    const project = await this.prisma.project.findFirst({
      where: { AND: [{ id }, projectScope(user)] },
      select: projectDetailSelect,
    });
    if (!project) throw AppException.notFound('Project not found');
    return toProjectDetail(project, user);
  }

  /** Onboards a project in one transaction: details, team, towers, floors, units and their inspections. */
  async create(input: CreateProjectRequest, actor: RequestUser, ip: string | null): Promise<ProjectDetail> {
    const project = await this.prisma.$transaction(async (tx) => {
      await this.assertMembers(tx, input.adminIds, 'ADMIN', 'adminIds');
      await this.assertMembers(tx, input.engineerIds, 'ENGINEER', 'engineerIds');

      const [{ code }] = await tx.$queryRaw<[{ code: string }]>`
        SELECT 'PRJ-' || lpad(nextval('project_code_seq')::text, 4, '0') AS code
      `;
      const created = await tx.project.create({
        data: {
          code,
          name: input.name,
          type: input.type,
          location: input.location ?? null,
          address: input.address,
          pinCode: input.pinCode,
          city: input.city,
          state: input.state,
          country: input.country,
          createdById: actor.id,
        },
        select: { id: true, name: true },
      });

      if (input.adminIds.length > 0) {
        await tx.projectAdmin.createMany({
          data: input.adminIds.map((userId) => ({ projectId: created.id, userId, assignedById: actor.id })),
        });
      }
      if (input.engineerIds.length > 0) {
        await tx.projectEngineer.createMany({
          data: input.engineerIds.map((userId) => ({ projectId: created.id, userId, assignedById: actor.id })),
        });
      }
      for (const [index, tower] of input.towers.entries()) {
        await this.structure.createTower(tx, created.id, tower, index, actor.id);
      }

      await this.notifications.create(
        tx,
        [...input.adminIds, ...input.engineerIds].map((userId) => this.addedToProject(userId, created)),
      );
      return created;
    }, STRUCTURE_TX);

    await this.activity.record({
      actorId: actor.id,
      action: 'project.created',
      entityType: 'project',
      entityId: project.id,
      projectId: project.id,
      metadata: { towers: input.towers.length, admins: input.adminIds.length, engineers: input.engineerIds.length },
      ip,
    });
    return this.get(actor, project.id);
  }

  async update(id: string, input: UpdateProjectRequest, actor: RequestUser, ip: string | null): Promise<ProjectDetail> {
    const existing = await this.prisma.project.findUnique({ where: { id }, select: { id: true } });
    if (!existing) throw AppException.notFound('Project not found');

    await this.prisma.project.update({
      where: { id },
      data: {
        name: input.name,
        type: input.type,
        // An empty optional field clears the stored value.
        location: 'location' in input ? (input.location ?? null) : undefined,
        address: input.address,
        pinCode: input.pinCode,
        city: input.city,
        state: input.state,
        country: input.country,
        status: input.status,
      },
    });

    await this.activity.record({
      actorId: actor.id,
      action: 'project.updated',
      entityType: 'project',
      entityId: id,
      projectId: id,
      metadata: { changed: Object.keys(input) },
      ip,
    });
    return this.get(actor, id);
  }

  /**
   * Deletes a project that has no history yet. Once any of its inspections has been
   * assigned or worked on the project can only be archived, so reports are never lost.
   */
  async remove(id: string, actor: RequestUser, ip: string | null): Promise<void> {
    const project = await this.prisma.project.findUnique({ where: { id }, select: { name: true, code: true, logoFileId: true } });
    if (!project) throw AppException.notFound('Project not found');

    await this.prisma.$transaction(async (tx) => {
      const touched = await tx.inspection.count({ where: { unit: { projectId: id }, status: { not: 'NOT_ASSIGNED' } } });
      if (touched > 0) {
        throw AppException.conflict(
          `${project.name} has ${touched} ${touched === 1 ? 'inspection' : 'inspections'} that have been assigned or worked on, so it cannot be deleted. Archive it instead.`,
        );
      }
      await tx.inspection.deleteMany({ where: { unit: { projectId: id } } });
      await tx.project.delete({ where: { id } });
    }, STRUCTURE_TX);
    if (project.logoFileId) await this.files.remove(project.logoFileId);

    await this.activity.record({
      actorId: actor.id,
      action: 'project.deleted',
      entityType: 'project',
      entityId: id,
      metadata: { name: project.name, code: project.code },
      ip,
    });
  }

  /** Replaces the list of Admins on a project. */
  async setAdmins(id: string, input: SetProjectAdminsRequest, actor: RequestUser, ip: string | null): Promise<ProjectDetail> {
    const summary = await this.prisma.$transaction(async (tx) => {
      const project = await tx.project.findUnique({
        where: { id },
        select: { id: true, name: true, admins: { select: { userId: true, canManageEngineers: true } } },
      });
      if (!project) throw AppException.notFound('Project not found');

      const wanted = new Map(input.admins.map((admin) => [admin.userId, admin.canManageEngineers]));
      const current = new Map(project.admins.map((admin) => [admin.userId, admin.canManageEngineers]));
      const added = [...wanted.keys()].filter((userId) => !current.has(userId));
      const removed = [...current.keys()].filter((userId) => !wanted.has(userId));
      const changed = [...wanted].filter(([userId, flag]) => current.has(userId) && current.get(userId) !== flag);

      await this.assertMembers(tx, added, 'ADMIN', 'admins');
      if (removed.length > 0) {
        await tx.projectAdmin.deleteMany({ where: { projectId: id, userId: { in: removed } } });
      }
      if (added.length > 0) {
        await tx.projectAdmin.createMany({
          data: added.map((userId) => ({
            projectId: id,
            userId,
            canManageEngineers: wanted.get(userId) ?? false,
            assignedById: actor.id,
          })),
        });
      }
      for (const [userId, canManageEngineers] of changed) {
        await tx.projectAdmin.update({
          where: { projectId_userId: { projectId: id, userId } },
          data: { canManageEngineers },
        });
      }
      await this.notifications.create(
        tx,
        added.map((userId) => this.addedToProject(userId, project)),
      );
      return { added: added.length, removed: removed.length, changed: changed.length };
    });

    await this.activity.record({
      actorId: actor.id,
      action: 'project.admins_changed',
      entityType: 'project',
      entityId: id,
      projectId: id,
      metadata: summary,
      ip,
    });
    return this.get(actor, id);
  }

  /**
   * Replaces the list of Engineers on a project. Allowed for a Super Admin, and for an
   * Admin of this project who has been given permission to manage its engineers.
   */
  async setEngineers(id: string, engineerIds: string[], actor: RequestUser, ip: string | null): Promise<ProjectDetail> {
    const summary = await this.prisma.$transaction(async (tx) => {
      const project = await tx.project.findFirst({
        where: { AND: [{ id }, projectScope(actor)] },
        select: {
          id: true,
          name: true,
          engineers: { select: { userId: true, user: { select: { name: true } } } },
          admins: { where: { userId: actor.id }, select: { canManageEngineers: true } },
        },
      });
      if (!project) throw AppException.notFound('Project not found');
      if (actor.role !== 'SUPER_ADMIN' && !project.admins[0]?.canManageEngineers) {
        throw AppException.forbidden('You do not have permission to manage engineers on this project');
      }

      const current = new Set(project.engineers.map((engineer) => engineer.userId));
      const wanted = new Set(engineerIds);
      const added = engineerIds.filter((userId) => !current.has(userId));
      const removed = project.engineers.filter((engineer) => !wanted.has(engineer.userId));

      await this.assertMembers(tx, added, 'ENGINEER', 'engineerIds');

      if (removed.length > 0) {
        // An engineer with open work on this project has to be replaced on it first.
        const busy = await tx.inspectionAssignment.groupBy({
          by: ['engineerId'],
          where: {
            engineerId: { in: removed.map((engineer) => engineer.userId) },
            unassignedAt: null,
            inspection: { unit: { projectId: id }, status: { notIn: ['COMPLETED', 'REINSPECTION_REQUIRED', 'CANCELLED'] } },
          },
          _count: { _all: true },
        });
        if (busy.length > 0) {
          const names = busy
            .map((row) => {
              const name = removed.find((engineer) => engineer.userId === row.engineerId)?.user.name ?? 'An engineer';
              return `${name} (${row._count._all})`;
            })
            .join(', ');
          throw AppException.conflict(
            `Reassign their open inspections on this project before removing: ${names}.`,
          );
        }
        await tx.projectEngineer.deleteMany({
          where: { projectId: id, userId: { in: removed.map((engineer) => engineer.userId) } },
        });
      }
      if (added.length > 0) {
        await tx.projectEngineer.createMany({
          data: added.map((userId) => ({ projectId: id, userId, assignedById: actor.id })),
        });
      }
      await this.notifications.create(
        tx,
        added.map((userId) => this.addedToProject(userId, project)),
      );
      return { added: added.length, removed: removed.length };
    });

    await this.activity.record({
      actorId: actor.id,
      action: 'project.engineers_changed',
      entityType: 'project',
      entityId: id,
      projectId: id,
      metadata: summary,
      ip,
    });
    return this.get(actor, id);
  }

  async summary(user: RequestUser, id: string): Promise<ProjectSummary> {
    const project = await this.prisma.project.findFirst({
      where: { AND: [{ id }, projectScope(user)] },
      select: { id: true, _count: { select: { towers: true, units: true } } },
    });
    if (!project) throw AppException.notFound('Project not found');

    const inProject: Prisma.InspectionWhereInput = { unit: { projectId: id } };
    const [byStatus, reinspections, reportsGenerated, reportsPending, rating, engineerPerformance] = await Promise.all([
      this.prisma.inspection.groupBy({ by: ['status'], where: inProject, _count: { _all: true } }),
      this.prisma.inspection.count({ where: { ...inProject, kind: 'REINSPECTION' } }),
      this.prisma.inspectionReport.count({ where: { inspection: inProject, status: 'READY' } }),
      this.prisma.inspectionReport.count({ where: { inspection: inProject, status: { in: ['QUEUED', 'PROCESSING'] } } }),
      this.prisma.inspection.aggregate({
        where: { ...inProject, status: { in: [...STATUS_BUCKETS.completed] } },
        _avg: { overallRating: true },
      }),
      this.prisma.$queryRaw<EngineerPerformanceRow[]>(Prisma.sql`
        SELECT
          u.id AS "engineerId",
          u.name AS "name",
          COUNT(i.id) FILTER (WHERE i.status NOT IN (${statusList(STATUS_BUCKETS.cancelled)}))::int AS "assigned",
          COUNT(i.id) FILTER (WHERE i.status IN (${statusList(STATUS_BUCKETS.inProgress)}))::int AS "inProgress",
          COUNT(i.id) FILTER (WHERE i.status IN (${statusList(STATUS_BUCKETS.completed)}))::int AS "completed",
          (AVG(i.overall_rating) FILTER (WHERE i.status IN (${statusList(STATUS_BUCKETS.completed)})))::float8 AS "averageRating"
        FROM project_engineers pe
        JOIN users u ON u.id = pe.user_id
        LEFT JOIN inspection_assignments a ON a.engineer_id = u.id AND a.unassigned_at IS NULL
        LEFT JOIN inspections i ON i.id = a.inspection_id
          AND i.unit_id IN (SELECT un.id FROM units un WHERE un.project_id = ${id}::uuid)
        WHERE pe.project_id = ${id}::uuid
        GROUP BY u.id, u.name
        ORDER BY "completed" DESC, "assigned" DESC, u.name ASC
      `),
    ]);

    const inspections = emptyCounts();
    for (const row of byStatus) {
      inspections.total += row._count._all;
      inspections[STATUS_TO_BUCKET[row.status]] += row._count._all;
    }

    return {
      towers: project._count.towers,
      units: project._count.units,
      inspections,
      reinspections,
      reportsGenerated,
      reportsPending,
      averageRating: rating._avg.overallRating === null ? null : Number(rating._avg.overallRating),
      engineerPerformance,
    };
  }

  /** Active accounts of one role, for the pickers in the project forms. */
  async userOptions(role: 'ADMIN' | 'ENGINEER'): Promise<UserOption[]> {
    return this.prisma.user.findMany({
      where: { role: { key: role }, status: 'ACTIVE' },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      select: { id: true, name: true, email: true, phone: true },
    });
  }

  /** Every id must be an active account of the given role. */
  private async assertMembers(
    tx: Prisma.TransactionClient,
    ids: string[],
    role: 'ADMIN' | 'ENGINEER',
    path: string,
  ): Promise<void> {
    if (ids.length === 0) return;
    const found = await tx.user.count({ where: { id: { in: ids }, role: { key: role }, status: 'ACTIVE' } });
    if (found !== ids.length) {
      const noun = role === 'ADMIN' ? 'Admins' : 'Engineers';
      throw AppException.validation([
        { path, message: `One or more of the selected ${noun} is not an active ${noun.slice(0, -1)} account` },
      ]);
    }
  }

  private addedToProject(userId: string, project: { id: string; name: string }): NotificationEntry {
    return {
      userId,
      type: 'PROJECT_ASSIGNED',
      title: 'Added to a project',
      body: `You have been added to ${project.name}.`,
      entityType: 'project',
      entityId: project.id,
    };
  }
}

function toMember(
  user: { id: string; name: string; email: string; phone: string | null; status: string },
  canManageEngineers: boolean,
): ProjectMember {
  return {
    userId: user.id,
    name: user.name,
    email: user.email,
    phone: user.phone,
    status: user.status as UserStatus,
    canManageEngineers,
  };
}

function toProjectDetail(project: ProjectDetailRecord, user: RequestUser): ProjectDetail {
  const isSuperAdmin = user.role === 'SUPER_ADMIN';
  const ownAdminRow = project.admins.find((admin) => admin.user.id === user.id);
  return {
    id: project.id,
    code: project.code,
    name: project.name,
    type: project.type as ProjectType,
    location: project.location ?? undefined,
    address: project.address,
    pinCode: project.pinCode,
    city: project.city,
    state: project.state,
    country: project.country,
    status: project.status as ProjectStatus,
    createdAt: project.createdAt.toISOString(),
    logoUpdatedAt: project.logoFile?.createdAt.toISOString() ?? null,
    towers: project._count.towers,
    units: project._count.units,
    admins: project.admins.map((admin) => toMember(admin.user, admin.canManageEngineers)),
    engineers: project.engineers.map((engineer) => toMember(engineer.user, false)),
    permissions: {
      manageProject: isSuperAdmin,
      manageEngineers: isSuperAdmin || (user.role === 'ADMIN' && ownAdminRow?.canManageEngineers === true),
      assignInspections: isSuperAdmin || user.role === 'ADMIN',
    },
  };
}
