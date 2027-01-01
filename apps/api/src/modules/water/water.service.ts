import { Inject, Injectable } from '@nestjs/common';
import {
  WATER_PARAMETERS,
  WATER_PARAMETER_LABELS,
  WATER_PARAMETER_UNITS,
  type WaterParameter,
  type WaterQuality,
} from '@hi/contracts';
import { inspectionScope } from '../../common/access/scope.js';
import { AppException } from '../../common/app.exception.js';
import type { RequestUser } from '../../common/request.types.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../infra/prisma/prisma.service.js';
import { FilesService, IMAGE_TYPES } from '../files/files.service.js';

/**
 * Water quality readings of an inspection: for each parameter a value and a picture of the
 * meter or test kit. Readings are recorded as taken. Nothing here judges them: there are
 * no limits and no pass or fail, and they do not enter the star rating.
 */
@Injectable()
export class WaterService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(FilesService) private readonly files: FilesService,
  ) {}

  async get(user: RequestUser, inspectionId: string): Promise<WaterQuality> {
    const inspection = await this.prisma.inspection.findFirst({
      where: { AND: [{ id: inspectionId }, inspectionScope(user)] },
      select: {
        status: true,
        waterReadings: {
          select: {
            parameter: true,
            value: true,
            updatedAt: true,
            imageFile: { select: { contentType: true, sizeBytes: true, createdAt: true } },
          },
        },
      },
    });
    if (!inspection) throw AppException.notFound('Inspection not found');
    const recorded = new Map(inspection.waterReadings.map((reading) => [reading.parameter as WaterParameter, reading]));
    return {
      inspectionId,
      readings: WATER_PARAMETERS.map((parameter) => {
        const reading = recorded.get(parameter);
        return {
          parameter,
          label: WATER_PARAMETER_LABELS[parameter],
          unit: WATER_PARAMETER_UNITS[parameter],
          value: reading?.value == null ? null : Number(reading.value),
          image: reading?.imageFile
            ? {
                contentType: reading.imageFile.contentType,
                sizeBytes: reading.imageFile.sizeBytes,
                uploadedAt: reading.imageFile.createdAt.toISOString(),
              }
            : null,
          updatedAt: reading ? reading.updatedAt.toISOString() : null,
        };
      }),
      editable: user.role === 'ENGINEER' && inspection.status === 'IN_PROGRESS',
    };
  }

  async setValue(user: RequestUser, inspectionId: string, parameter: WaterParameter, value: number | null): Promise<WaterQuality> {
    // pH is a scale from 0 to 14: anything outside it is a typing slip, not a reading.
    if (parameter === 'PH' && value !== null && value > 14) {
      throw AppException.validation([{ path: 'value', message: 'pH is a number from 0 to 14' }]);
    }
    await this.prisma.$transaction(async (tx) => {
      await this.lockForEngineer(tx, user, inspectionId);
      await tx.waterReading.upsert({
        where: { inspectionId_parameter: { inspectionId, parameter } },
        create: { inspectionId, parameter, value, recordedById: user.id },
        update: { value, recordedById: user.id },
      });
    });
    return this.get(user, inspectionId);
  }

  async setImage(user: RequestUser, inspectionId: string, parameter: WaterParameter, body: unknown): Promise<WaterQuality> {
    const file = this.files.check(body, IMAGE_TYPES);
    const replaced = await this.prisma.$transaction(async (tx) => {
      await this.lockForEngineer(tx, user, inspectionId);
      const existing = await tx.waterReading.findUnique({
        where: { inspectionId_parameter: { inspectionId, parameter } },
        select: { imageFileId: true },
      });
      const stored = await this.files.store(file, 'water', user.id, tx);
      await tx.waterReading.upsert({
        where: { inspectionId_parameter: { inspectionId, parameter } },
        create: { inspectionId, parameter, imageFileId: stored.id, recordedById: user.id },
        update: { imageFileId: stored.id, recordedById: user.id },
      });
      return existing?.imageFileId ?? null;
    });
    if (replaced) await this.files.remove(replaced);
    return this.get(user, inspectionId);
  }

  async removeImage(user: RequestUser, inspectionId: string, parameter: WaterParameter): Promise<WaterQuality> {
    const removed = await this.prisma.$transaction(async (tx) => {
      await this.lockForEngineer(tx, user, inspectionId);
      const existing = await tx.waterReading.findUnique({
        where: { inspectionId_parameter: { inspectionId, parameter } },
        select: { imageFileId: true },
      });
      if (!existing?.imageFileId) return null;
      await tx.waterReading.update({
        where: { inspectionId_parameter: { inspectionId, parameter } },
        data: { imageFileId: null, recordedById: user.id },
      });
      return existing.imageFileId;
    });
    if (removed) await this.files.remove(removed);
    return this.get(user, inspectionId);
  }

  /** The picture itself, for anyone who may see the inspection. */
  async image(user: RequestUser, inspectionId: string, parameter: WaterParameter): Promise<{ body: Buffer; contentType: string }> {
    const reading = await this.prisma.waterReading.findFirst({
      where: { inspectionId, parameter, inspection: inspectionScope(user) },
      select: { imageFileId: true },
    });
    if (!reading?.imageFileId) throw AppException.notFound('Image not found');
    return this.files.read(reading.imageFileId);
  }

  /** Only the engineer the inspection is assigned to, and only while it is in progress. */
  private async lockForEngineer(tx: Prisma.TransactionClient, user: RequestUser, inspectionId: string): Promise<void> {
    await tx.$queryRaw`SELECT id FROM inspections WHERE id = ${inspectionId}::uuid FOR UPDATE`;
    const inspection = await tx.inspection.findFirst({
      where: { id: inspectionId, assignments: { some: { engineerId: user.id, unassignedAt: null } } },
      select: { status: true },
    });
    if (!inspection || user.role !== 'ENGINEER') throw AppException.notFound('Inspection not found');
    if (inspection.status !== 'IN_PROGRESS') {
      throw AppException.conflict(
        inspection.status === 'ASSIGNED' ? 'Start the inspection first.' : 'This inspection is not open for changes.',
      );
    }
  }
}
