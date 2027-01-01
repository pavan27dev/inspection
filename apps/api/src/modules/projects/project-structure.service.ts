import { Inject, Injectable } from '@nestjs/common';
import {
  MAX_UNITS_PER_REQUEST,
  type InspectionStatus,
  type ProjectStructure,
  type TowerInput,
  type TowerNode,
  type UnitNode,
  type UpdateUnitRequest,
} from '@hi/contracts';
import { projectScope } from '../../common/access/scope.js';
import { AppException } from '../../common/app.exception.js';
import type { RequestUser } from '../../common/request.types.js';
import { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../infra/prisma/prisma.service.js';
import { ActivityLogService } from '../audit/activity-log.service.js';

const INSERT_CHUNK = 1000;
/** Building a large tower writes thousands of rows in one transaction. */
export const STRUCTURE_TX = { timeout: 60_000, maxWait: 10_000 } as const;

/** 101, 102 ... on floor 1; 1201, 1202 ... on floor 12. */
export const defaultUnitNumber = (floorNumber: number, position: number) =>
  `${floorNumber}${String(position).padStart(2, '0')}`;

const unitSelect = {
  id: true,
  unitNumber: true,
  unitType: true,
  bedrooms: true,
  bathrooms: true,
  sizeSqft: true,
  inspections: { orderBy: { sequenceNo: 'desc' }, take: 1, select: { status: true } },
} satisfies Prisma.UnitSelect;

type UnitRecord = Prisma.UnitGetPayload<{ select: typeof unitSelect }>;

const toUnitNode = (unit: UnitRecord): UnitNode => ({
  id: unit.id,
  unitNumber: unit.unitNumber,
  unitType: unit.unitType,
  bedrooms: unit.bedrooms,
  bathrooms: unit.bathrooms,
  sizeSqft: unit.sizeSqft,
  inspectionStatus: (unit.inspections[0]?.status as InspectionStatus | undefined) ?? null,
});

/** Unit numbers sort the way people read them: 2, 10, 101, 102A. */
const byUnitNumber = (a: { unitNumber: string }, b: { unitNumber: string }) =>
  a.unitNumber.localeCompare(b.unitNumber, 'en', { numeric: true, sensitivity: 'base' });

/**
 * Towers, floors and units of a project. Every unit gets its inspection the moment
 * it is created, so progress tables and dashboards read from inspections alone.
 */
@Injectable()
export class ProjectStructureService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(ActivityLogService) private readonly activity: ActivityLogService,
  ) {}

  async get(user: RequestUser, projectId: string): Promise<ProjectStructure> {
    const project = await this.prisma.project.findFirst({
      where: { AND: [{ id: projectId }, projectScope(user)] },
      select: {
        id: true,
        towers: {
          orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
          select: {
            id: true,
            name: true,
            floors: {
              orderBy: { floorNumber: 'asc' },
              select: { id: true, floorNumber: true, units: { select: unitSelect } },
            },
          },
        },
      },
    });
    if (!project) throw AppException.notFound('Project not found');

    return {
      projectId: project.id,
      towers: project.towers.map(
        (tower): TowerNode => ({
          id: tower.id,
          name: tower.name,
          floors: tower.floors.map((floor) => ({
            id: floor.id,
            floorNumber: floor.floorNumber,
            units: floor.units.map(toUnitNode).sort(byUnitNumber),
          })),
        }),
      ),
    };
  }

  /** Creates a tower with its floors, units and one unassigned inspection per unit. */
  async createTower(
    tx: Prisma.TransactionClient,
    projectId: string,
    input: TowerInput,
    sortOrder: number,
    actorId: string,
  ): Promise<{ id: string; units: number }> {
    const tower = await tx.tower.create({ data: { projectId, name: input.name, sortOrder }, select: { id: true } });
    const floors = await tx.floor.createManyAndReturn({
      data: Array.from({ length: input.floors }, (_, index) => ({ towerId: tower.id, floorNumber: index + 1 })),
      select: { id: true, floorNumber: true },
    });

    const units = floors.flatMap((floor) =>
      Array.from({ length: input.unitsPerFloor }, (_, index) => ({
        projectId,
        floorId: floor.id,
        unitNumber: defaultUnitNumber(floor.floorNumber, index + 1),
      })),
    );
    for (let start = 0; start < units.length; start += INSERT_CHUNK) {
      await tx.unit.createMany({ data: units.slice(start, start + INSERT_CHUNK) });
    }
    await this.ensureInspections(tx, projectId, actorId);
    return { id: tower.id, units: units.length };
  }

  /** Gives every unit of the project that has no inspection yet its first one. */
  async ensureInspections(tx: Prisma.TransactionClient, projectId: string, actorId: string): Promise<void> {
    await tx.$executeRaw`
      INSERT INTO inspections (code, source, unit_id, created_by_id, updated_at)
      SELECT
        'B2B-' || lpad(nextval('b2b_inspection_code_seq')::text, 6, '0'),
        'B2B'::inspection_source,
        u.id,
        ${actorId}::uuid,
        CURRENT_TIMESTAMP
      FROM units u
      WHERE u.project_id = ${projectId}::uuid
        AND NOT EXISTS (SELECT 1 FROM inspections i WHERE i.unit_id = u.id)
    `;
  }

  async addTower(projectId: string, input: TowerInput, actor: RequestUser, ip: string | null): Promise<ProjectStructure> {
    await this.prisma.$transaction(async (tx) => {
      const project = await tx.project.findUnique({
        where: { id: projectId },
        select: { id: true, towers: { select: { name: true, sortOrder: true } }, _count: { select: { units: true } } },
      });
      if (!project) throw AppException.notFound('Project not found');
      this.assertTowerNameFree(project.towers, input.name);
      this.assertRoom(input.floors * input.unitsPerFloor);
      const nextOrder = project.towers.reduce((max, tower) => Math.max(max, tower.sortOrder + 1), 0);
      await this.createTower(tx, projectId, input, nextOrder, actor.id);
    }, STRUCTURE_TX);

    await this.activity.record({
      actorId: actor.id,
      action: 'project.tower_added',
      entityType: 'project',
      entityId: projectId,
      projectId,
      metadata: { name: input.name, floors: input.floors, unitsPerFloor: input.unitsPerFloor },
      ip,
    });
    return this.get(actor, projectId);
  }

  async renameTower(towerId: string, name: string, actor: RequestUser, ip: string | null): Promise<ProjectStructure> {
    const tower = await this.prisma.tower.findUnique({
      where: { id: towerId },
      select: { id: true, name: true, projectId: true, project: { select: { towers: { select: { id: true, name: true } } } } },
    });
    if (!tower) throw AppException.notFound('Tower not found');
    if (tower.name !== name) {
      this.assertTowerNameFree(
        tower.project.towers.filter((other) => other.id !== towerId),
        name,
      );
      await this.prisma.tower.update({ where: { id: towerId }, data: { name } });
      await this.activity.record({
        actorId: actor.id,
        action: 'project.tower_renamed',
        entityType: 'tower',
        entityId: towerId,
        projectId: tower.projectId,
        metadata: { from: tower.name, to: name },
        ip,
      });
    }
    return this.get(actor, tower.projectId);
  }

  async deleteTower(towerId: string, actor: RequestUser, ip: string | null): Promise<ProjectStructure> {
    const tower = await this.prisma.tower.findUnique({ where: { id: towerId }, select: { name: true, projectId: true } });
    if (!tower) throw AppException.notFound('Tower not found');

    await this.prisma.$transaction(async (tx) => {
      // "Tower A" already says what it is; a tower named "A" needs the word.
      const label = /tower|block|wing|row|phase/i.test(tower.name) ? tower.name : `Tower ${tower.name}`;
      await this.removeUnits(tx, { floor: { towerId } }, label);
      await tx.tower.delete({ where: { id: towerId } });
    }, STRUCTURE_TX);

    await this.activity.record({
      actorId: actor.id,
      action: 'project.tower_deleted',
      entityType: 'tower',
      entityId: towerId,
      projectId: tower.projectId,
      metadata: { name: tower.name },
      ip,
    });
    return this.get(actor, tower.projectId);
  }

  /** Adds the next floor on top of the tower, with `units` units. */
  async addFloor(towerId: string, units: number, actor: RequestUser, ip: string | null): Promise<ProjectStructure> {
    const projectId = await this.prisma.$transaction(async (tx) => {
      const tower = await tx.tower.findUnique({
        where: { id: towerId },
        select: { projectId: true, floors: { orderBy: { floorNumber: 'desc' }, take: 1, select: { floorNumber: true } } },
      });
      if (!tower) throw AppException.notFound('Tower not found');
      this.assertRoom(units);

      const floorNumber = (tower.floors[0]?.floorNumber ?? 0) + 1;
      const floor = await tx.floor.create({ data: { towerId, floorNumber }, select: { id: true } });
      await tx.unit.createMany({
        data: Array.from({ length: units }, (_, index) => ({
          projectId: tower.projectId,
          floorId: floor.id,
          unitNumber: defaultUnitNumber(floorNumber, index + 1),
        })),
      });
      await this.ensureInspections(tx, tower.projectId, actor.id);
      return tower.projectId;
    }, STRUCTURE_TX);

    await this.activity.record({
      actorId: actor.id,
      action: 'project.floor_added',
      entityType: 'tower',
      entityId: towerId,
      projectId,
      metadata: { units },
      ip,
    });
    return this.get(actor, projectId);
  }

  async deleteFloor(floorId: string, actor: RequestUser, ip: string | null): Promise<ProjectStructure> {
    const floor = await this.prisma.floor.findUnique({
      where: { id: floorId },
      select: { floorNumber: true, tower: { select: { name: true, projectId: true } } },
    });
    if (!floor) throw AppException.notFound('Floor not found');

    await this.prisma.$transaction(async (tx) => {
      await this.removeUnits(tx, { floorId }, `Floor ${floor.floorNumber}`);
      await tx.floor.delete({ where: { id: floorId } });
    }, STRUCTURE_TX);

    await this.activity.record({
      actorId: actor.id,
      action: 'project.floor_deleted',
      entityType: 'floor',
      entityId: floorId,
      projectId: floor.tower.projectId,
      metadata: { tower: floor.tower.name, floorNumber: floor.floorNumber },
      ip,
    });
    return this.get(actor, floor.tower.projectId);
  }

  /** Adds one unit to a floor. Without a number it takes the next free one on that floor. */
  async addUnit(
    floorId: string,
    unitNumber: string | undefined,
    actor: RequestUser,
    ip: string | null,
  ): Promise<ProjectStructure> {
    const created = await this.prisma.$transaction(async (tx) => {
      const floor = await tx.floor.findUnique({
        where: { id: floorId },
        select: { floorNumber: true, tower: { select: { projectId: true } }, units: { select: { unitNumber: true } } },
      });
      if (!floor) throw AppException.notFound('Floor not found');

      const taken = new Set(floor.units.map((unit) => unit.unitNumber.toLowerCase()));
      let number = unitNumber;
      if (number === undefined) {
        let position = floor.units.length + 1;
        while (taken.has(defaultUnitNumber(floor.floorNumber, position).toLowerCase())) position++;
        number = defaultUnitNumber(floor.floorNumber, position);
      } else if (taken.has(number.toLowerCase())) {
        throw AppException.conflict('This floor already has a unit with that number', [
          { path: 'unitNumber', message: 'This floor already has a unit with that number' },
        ]);
      }

      const projectId = floor.tower.projectId;
      const unit = await tx.unit.create({ data: { projectId, floorId, unitNumber: number }, select: { id: true } });
      await this.ensureInspections(tx, projectId, actor.id);
      return { projectId, unitId: unit.id, unitNumber: number };
    });

    await this.activity.record({
      actorId: actor.id,
      action: 'project.unit_added',
      entityType: 'unit',
      entityId: created.unitId,
      projectId: created.projectId,
      metadata: { unitNumber: created.unitNumber },
      ip,
    });
    return this.get(actor, created.projectId);
  }

  async updateUnit(unitId: string, input: UpdateUnitRequest, actor: RequestUser, ip: string | null): Promise<UnitNode> {
    const unit = await this.prisma.unit.findUnique({
      where: { id: unitId },
      select: { id: true, projectId: true, floorId: true, unitNumber: true },
    });
    if (!unit) throw AppException.notFound('Unit not found');

    if (input.unitNumber !== undefined && input.unitNumber.toLowerCase() !== unit.unitNumber.toLowerCase()) {
      const clash = await this.prisma.unit.findFirst({
        where: { floorId: unit.floorId, id: { not: unitId }, unitNumber: { equals: input.unitNumber, mode: 'insensitive' } },
        select: { id: true },
      });
      if (clash) {
        throw AppException.conflict('This floor already has a unit with that number', [
          { path: 'unitNumber', message: 'This floor already has a unit with that number' },
        ]);
      }
    }

    const updated = await this.prisma.unit.update({
      where: { id: unitId },
      data: {
        unitNumber: input.unitNumber,
        unitType: input.unitType,
        bedrooms: input.bedrooms,
        bathrooms: input.bathrooms,
        sizeSqft: input.sizeSqft,
      },
      select: unitSelect,
    });

    await this.activity.record({
      actorId: actor.id,
      action: 'project.unit_updated',
      entityType: 'unit',
      entityId: unitId,
      projectId: unit.projectId,
      metadata: { changed: Object.keys(input) },
      ip,
    });
    return toUnitNode(updated);
  }

  async deleteUnit(unitId: string, actor: RequestUser, ip: string | null): Promise<ProjectStructure> {
    const unit = await this.prisma.unit.findUnique({ where: { id: unitId }, select: { projectId: true, unitNumber: true } });
    if (!unit) throw AppException.notFound('Unit not found');

    await this.prisma.$transaction((tx) => this.removeUnits(tx, { id: unitId }, `Unit ${unit.unitNumber}`));

    await this.activity.record({
      actorId: actor.id,
      action: 'project.unit_deleted',
      entityType: 'unit',
      entityId: unitId,
      projectId: unit.projectId,
      metadata: { unitNumber: unit.unitNumber },
      ip,
    });
    return this.get(actor, unit.projectId);
  }

  /**
   * Deletes units and their inspections, but only while none of those inspections
   * has been assigned, worked on or cancelled. Anything with history stays.
   */
  async removeUnits(tx: Prisma.TransactionClient, where: Prisma.UnitWhereInput, label: string): Promise<void> {
    const touched = await tx.inspection.count({ where: { unit: where, status: { not: 'NOT_ASSIGNED' } } });
    if (touched > 0) {
      throw AppException.conflict(
        `${label} cannot be deleted: ${touched} ${touched === 1 ? 'inspection has' : 'inspections have'} already been assigned or worked on.`,
      );
    }
    await tx.inspection.deleteMany({ where: { unit: where } });
    await tx.unit.deleteMany({ where });
  }

  private assertTowerNameFree(towers: Array<{ name: string }>, name: string): void {
    if (towers.some((tower) => tower.name.toLowerCase() === name.toLowerCase())) {
      throw AppException.conflict('This project already has a tower with that name', [
        { path: 'name', message: 'This project already has a tower with that name' },
      ]);
    }
  }

  private assertRoom(newUnits: number): void {
    if (newUnits > MAX_UNITS_PER_REQUEST) {
      throw AppException.validation([
        { path: 'floors', message: `At most ${MAX_UNITS_PER_REQUEST} units can be created at once` },
      ]);
    }
  }
}
