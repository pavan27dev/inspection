import { Inject, Injectable } from '@nestjs/common';
import {
  brandFieldsFor,
  DIMENSION_FIELDS,
  MATERIAL_FIELDS,
  MAX_SPACE_PICTURES,
  totalAreaOf,
  type DetailField,
  type PhotoView,
  type SpaceDetails,
  type SpaceDetailsRequest,
} from '@hi/contracts';
import { inspectionScope } from '../../common/access/scope.js';
import { AppException } from '../../common/app.exception.js';
import type { RequestUser } from '../../common/request.types.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../infra/prisma/prisma.service.js';
import { FilesService, IMAGE_TYPES } from '../files/files.service.js';

/** The details of a space as they are kept in the database. */
export interface StoredSpaceDetails {
  areas?: Array<{ length: number; width: number }>;
  dimensions?: Record<string, string>;
  materials?: Record<string, string>;
  brands?: Record<string, string>;
}

/** Keeps only the fields that exist for this kind of space, and drops the empty ones. */
function known(values: Record<string, string>, fields: DetailField[]): Record<string, string> {
  const kept: Record<string, string> = {};
  for (const { key } of fields) {
    const value = values[key]?.trim();
    if (value) kept[key] = value;
  }
  return kept;
}

/**
 * What the engineer records about a space itself: general pictures, floor area, dimensions,
 * materials and brands. It is printed at the start of the space in the report. None of it
 * enters the rating.
 */
@Injectable()
export class SpaceDetailsService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(FilesService) private readonly files: FilesService,
  ) {}

  async get(user: RequestUser, spaceId: string): Promise<SpaceDetails> {
    const space = await this.prisma.inspectionSpace.findFirst({
      where: { id: spaceId, inspection: inspectionScope(user) },
      select: {
        id: true,
        name: true,
        details: true,
        template: { select: { key: true } },
        inspection: { select: { id: true, status: true } },
        pictures: { orderBy: { createdAt: 'asc' }, select: { id: true, createdAt: true, file: { select: { sizeBytes: true } } } },
      },
    });
    if (!space) throw AppException.notFound('Space not found');
    const details = (space.details ?? {}) as StoredSpaceDetails;
    const areas = details.areas ?? [];
    return {
      spaceId: space.id,
      inspectionId: space.inspection.id,
      spaceName: space.name,
      templateKey: space.template.key,
      editable: user.role === 'ENGINEER' && space.inspection.status === 'IN_PROGRESS',
      pictures: space.pictures.map((picture): PhotoView => ({ id: picture.id, sizeBytes: picture.file.sizeBytes, createdAt: picture.createdAt.toISOString() })),
      areas,
      totalArea: totalAreaOf(areas),
      dimensions: details.dimensions ?? {},
      materials: details.materials ?? {},
      brands: details.brands ?? {},
      brandFields: brandFieldsFor(space.template.key),
    };
  }

  async save(user: RequestUser, spaceId: string, input: SpaceDetailsRequest): Promise<SpaceDetails> {
    await this.prisma.$transaction(async (tx) => {
      const space = await this.lockForEngineer(tx, user, spaceId);
      const details: StoredSpaceDetails = {
        areas: input.areas,
        dimensions: known(input.dimensions, DIMENSION_FIELDS),
        materials: known(input.materials, MATERIAL_FIELDS),
        brands: known(input.brands, brandFieldsFor(space.templateKey)),
      };
      await tx.inspectionSpace.update({ where: { id: spaceId }, data: { details: details as Prisma.InputJsonValue } });
    });
    return this.get(user, spaceId);
  }

  async addPicture(user: RequestUser, spaceId: string, body: unknown): Promise<SpaceDetails> {
    const file = this.files.check(body, IMAGE_TYPES);
    await this.prisma.$transaction(async (tx) => {
      await this.lockForEngineer(tx, user, spaceId);
      const count = await tx.spacePicture.count({ where: { spaceId } });
      if (count >= MAX_SPACE_PICTURES) {
        throw AppException.conflict(`A space takes up to ${MAX_SPACE_PICTURES} general pictures. Remove one to add another.`);
      }
      const stored = await this.files.store(file, 'space-pictures', user.id, tx);
      await tx.spacePicture.create({ data: { spaceId, fileId: stored.id, uploadedById: user.id } });
    });
    return this.get(user, spaceId);
  }

  async removePicture(user: RequestUser, pictureId: string): Promise<SpaceDetails> {
    const picture = await this.prisma.spacePicture.findFirst({
      where: { id: pictureId, space: { inspection: inspectionScope(user) } },
      select: { spaceId: true, fileId: true },
    });
    if (!picture) throw AppException.notFound('Picture not found');
    await this.prisma.$transaction(async (tx) => {
      await this.lockForEngineer(tx, user, picture.spaceId);
      await tx.spacePicture.delete({ where: { id: pictureId } });
    });
    await this.files.remove(picture.fileId);
    return this.get(user, picture.spaceId);
  }

  /** The picture itself, for anyone who may see the inspection. */
  async pictureContent(user: RequestUser, pictureId: string): Promise<{ body: Buffer; contentType: string }> {
    const picture = await this.prisma.spacePicture.findFirst({
      where: { id: pictureId, space: { inspection: inspectionScope(user) } },
      select: { fileId: true },
    });
    if (!picture) throw AppException.notFound('Picture not found');
    return this.files.read(picture.fileId);
  }

  /** Only the engineer the inspection is assigned to, and only while it is in progress. */
  private async lockForEngineer(tx: Prisma.TransactionClient, user: RequestUser, spaceId: string): Promise<{ templateKey: string }> {
    const space = await tx.inspectionSpace.findFirst({
      where: { id: spaceId, inspection: { assignments: { some: { engineerId: user.id, unassignedAt: null } } } },
      select: { inspectionId: true, template: { select: { key: true } } },
    });
    if (!space || user.role !== 'ENGINEER') throw AppException.notFound('Space not found');
    await tx.$queryRaw`SELECT id FROM inspections WHERE id = ${space.inspectionId}::uuid FOR UPDATE`;
    const inspection = await tx.inspection.findUnique({ where: { id: space.inspectionId }, select: { status: true } });
    if (inspection?.status !== 'IN_PROGRESS') throw AppException.conflict('This inspection is not open for changes.');
    return { templateKey: space.template.key };
  }
}
