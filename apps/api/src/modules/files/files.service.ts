import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { AppException } from '../../common/app.exception.js';
import { AppConfig } from '../../config/app-config.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../infra/prisma/prisma.service.js';
import { StorageService, StoredObjectNotFound } from '../../infra/storage/storage.service.js';

export const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
/** Every content type the API accepts as an upload body. */
export const UPLOAD_TYPES = [...IMAGE_TYPES, 'application/pdf'] as const;
export type UploadType = (typeof UPLOAD_TYPES)[number];

const EXTENSION: Record<UploadType, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
};

/** What the first bytes of a file say it is, whatever the request claimed. */
export function sniffType(body: Buffer): UploadType | null {
  if (body.length >= 3 && body[0] === 0xff && body[1] === 0xd8 && body[2] === 0xff) return 'image/jpeg';
  if (body.length >= 8 && body.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (body.length >= 12 && body.toString('ascii', 0, 4) === 'RIFF' && body.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  if (body.length >= 5 && body.toString('ascii', 0, 5) === '%PDF-') return 'application/pdf';
  return null;
}

export interface StoredFileRef {
  id: string;
  contentType: string;
  sizeBytes: number;
  createdAt: Date;
}

/** Validates, stores and reads uploaded files. Who may see a file is decided by the caller. */
@Injectable()
export class FilesService {
  private readonly logger = new Logger('FilesService');

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(StorageService) private readonly storage: StorageService,
    @Inject(AppConfig) private readonly config: AppConfig,
  ) {}

  /**
   * Checks an upload body: it must be a file, within the size limit, and really be one of
   * the allowed kinds. The type comes from the file's own bytes, not from the request header.
   */
  check(body: unknown, allowed: readonly UploadType[]): { body: Buffer; contentType: UploadType } {
    if (!Buffer.isBuffer(body) || body.length === 0) {
      throw AppException.validation([
        { path: 'file', message: `Send the file as the request body, as ${allowed.map((type) => EXTENSION[type].toUpperCase()).join(', ')}` },
      ]);
    }
    if (body.length > this.config.maxUploadBytes) {
      throw AppException.validation([{ path: 'file', message: 'That file is too large to upload.' }]);
    }
    const contentType = sniffType(body);
    if (!contentType || !allowed.includes(contentType)) {
      throw AppException.validation([
        { path: 'file', message: `Only ${allowed.map((type) => EXTENSION[type].toUpperCase()).join(', ')} files are accepted here` },
      ]);
    }
    return { body, contentType };
  }

  /** Writes the bytes to storage, then records the file. `folder` groups keys, for example "photos". */
  async store(
    file: { body: Buffer; contentType: UploadType },
    folder: string,
    uploadedById: string,
    tx: Prisma.TransactionClient = this.prisma,
  ): Promise<StoredFileRef> {
    const id = randomUUID();
    const storageKey = `${folder}/${id.slice(0, 2)}/${id}.${EXTENSION[file.contentType]}`;
    await this.storage.put(storageKey, file.body, file.contentType);
    try {
      return await tx.storedFile.create({
        data: { id, storageKey, contentType: file.contentType, sizeBytes: file.body.length, uploadedById },
        select: { id: true, contentType: true, sizeBytes: true, createdAt: true },
      });
    } catch (error) {
      await this.discard(storageKey);
      throw error;
    }
  }

  async read(id: string): Promise<{ body: Buffer; contentType: string }> {
    const file = await this.prisma.storedFile.findUnique({ where: { id }, select: { storageKey: true, contentType: true } });
    if (!file) throw AppException.notFound('File not found');
    try {
      return { body: await this.storage.get(file.storageKey), contentType: file.contentType };
    } catch (error) {
      if (error instanceof StoredObjectNotFound) throw AppException.notFound('File not found');
      throw error;
    }
  }

  /** Removes the record, then the stored bytes. Call after the owning row no longer points at the file. */
  async remove(id: string): Promise<void> {
    const file = await this.prisma.storedFile.findUnique({ where: { id }, select: { storageKey: true } });
    if (!file) return;
    await this.prisma.storedFile.delete({ where: { id } });
    await this.discard(file.storageKey);
  }

  /** A failed clean-up leaves an unreferenced object behind; it must not fail the request. */
  private async discard(storageKey: string): Promise<void> {
    try {
      await this.storage.delete(storageKey);
    } catch (error) {
      this.logger.warn(`Could not delete stored object ${storageKey}: ${(error as Error).message}`);
    }
  }
}
