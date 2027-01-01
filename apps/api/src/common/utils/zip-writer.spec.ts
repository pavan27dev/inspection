import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ZipWriter } from './zip-writer.js';

async function zipOf(files: Array<[string, Buffer]>): Promise<Buffer> {
  const chunks: Buffer[] = [];
  // eslint-disable-next-line @typescript-eslint/require-await
  const zip = new ZipWriter(async (chunk) => void chunks.push(chunk));
  for (const [name, data] of files) await zip.add(name, data, new Date('2026-12-08T10:30:00Z'));
  await zip.end();
  return Buffer.concat(chunks);
}

describe('ZipWriter', () => {
  it('writes the list of contents with every file, its size and where it starts', async () => {
    const zip = await zipOf([['a.pdf', Buffer.from('first file')], ['b.pdf', Buffer.alloc(0)], ['रिपोर्ट.txt', Buffer.from('third')]]);
    const tail = zip.length - 22;
    expect(zip.readUInt32LE(tail)).toBe(0x06054b50);
    expect(zip.readUInt16LE(tail + 10)).toBe(3);
    const directoryStart = zip.readUInt32LE(tail + 16);
    expect(zip.readUInt32LE(directoryStart)).toBe(0x02014b50);
    expect(zip.readUInt32LE(directoryStart + 24)).toBe(10);
    expect(zip.readUInt32LE(directoryStart + 42)).toBe(0);
    // Each file is stored as it is, so its bytes are found untouched in the archive.
    expect(zip.includes(Buffer.from('first file'))).toBe(true);
    expect(zip.readUInt32LE(0)).toBe(0x04034b50);
  });

  const unzip = spawnSync('unzip', ['-v']).error === undefined;
  it.skipIf(!unzip)('makes a file that an ordinary unzip tool opens, with the same bytes', async () => {
    const big = Buffer.alloc(300_000, 7);
    const folder = mkdtempSync(join(tmpdir(), 'hi-zip-'));
    writeFileSync(join(folder, 'reports.zip'), await zipOf([['B2B-000001-inspection-report-v1.pdf', big], ['note.txt', Buffer.from('hello')]]));
    expect(spawnSync('unzip', ['-t', join(folder, 'reports.zip')], { encoding: 'utf8' }).stdout).toContain('No errors detected');
    spawnSync('unzip', ['-q', join(folder, 'reports.zip'), '-d', folder]);
    expect(readFileSync(join(folder, 'B2B-000001-inspection-report-v1.pdf')).equals(big)).toBe(true);
    expect(readFileSync(join(folder, 'note.txt'), 'utf8')).toBe('hello');
  });
});
