import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sniffType } from '../../modules/files/files.service.js';
import { LocalStorageService, S3StorageService, StoredObjectNotFound, type S3Like } from './storage.service.js';

describe('LocalStorageService', () => {
  let directory: string;
  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'hi-storage-'));
  });
  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  it('stores, reads back and deletes a file', async () => {
    const storage = new LocalStorageService(directory);
    await storage.put('photos/ab/one.jpg', Buffer.from('image bytes'));
    expect((await storage.get('photos/ab/one.jpg')).toString()).toBe('image bytes');
    await storage.delete('photos/ab/one.jpg');
    await expect(storage.get('photos/ab/one.jpg')).rejects.toBeInstanceOf(StoredObjectNotFound);
    await expect(storage.delete('photos/ab/one.jpg')).resolves.toBeUndefined();
  });

  it('never reads or writes outside its folder', async () => {
    const storage = new LocalStorageService(directory);
    await expect(storage.put('../escape.txt', Buffer.from('x'))).rejects.toThrow(/outside the storage folder/);
    await expect(storage.get('../../etc/passwd')).rejects.toThrow(/outside the storage folder/);
    expect(await readdir(directory)).toEqual([]);
  });
});

describe('S3StorageService', () => {
  // A stand-in for the AWS client. The driver has not been run against a real bucket.
  function fakeS3() {
    const objects = new Map<string, { body: Buffer; type: string }>();
    const client: S3Like = {
      putObject: async ({ Bucket, Key, Body, ContentType }) => void objects.set(`${Bucket}/${Key}`, { body: Body, type: ContentType }),
      getObject: async ({ Bucket, Key }) => {
        const found = objects.get(`${Bucket}/${Key}`);
        if (!found) throw Object.assign(new Error('The specified key does not exist.'), { name: 'NoSuchKey' });
        return { Body: { transformToByteArray: async () => new Uint8Array(found.body) } };
      },
      deleteObject: async ({ Bucket, Key }) => void objects.delete(`${Bucket}/${Key}`),
    };
    return { client, objects };
  }

  it('puts, gets and deletes objects in its bucket', async () => {
    const { client, objects } = fakeS3();
    const storage = new S3StorageService(client, 'inspection-files');
    await storage.put('photos/ab/one.jpg', Buffer.from('image bytes'), 'image/jpeg');
    expect(objects.get('inspection-files/photos/ab/one.jpg')?.type).toBe('image/jpeg');
    expect((await storage.get('photos/ab/one.jpg')).toString()).toBe('image bytes');
    await storage.delete('photos/ab/one.jpg');
    await expect(storage.get('photos/ab/one.jpg')).rejects.toBeInstanceOf(StoredObjectNotFound);
  });
});

describe('sniffType', () => {
  it('recognises a file by its first bytes', () => {
    expect(sniffType(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0]))).toBe('image/jpeg');
    expect(sniffType(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]))).toBe('image/png');
    expect(sniffType(Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBPVP8 ')]))).toBe('image/webp');
    expect(sniffType(Buffer.from('%PDF-1.7\n'))).toBe('application/pdf');
    expect(sniffType(Buffer.from('<script>alert(1)</script>'))).toBeNull();
    expect(sniffType(Buffer.from('MZ\x90\x00'))).toBeNull();
    expect(sniffType(Buffer.alloc(0))).toBeNull();
  });
});
