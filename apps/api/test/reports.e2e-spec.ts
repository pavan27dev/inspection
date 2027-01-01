import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type {
  ApiErrorBody,
  ChecklistProgress,
  InspectionDetail,
  InspectionListItem,
  NotificationList,
  Paginated,
  ProjectDetail,
  QuestionView,
  ReportList,
  ReportView,
  SpaceDetail,
} from '@hi/contracts';
import { deflateSync, crc32 } from 'node:zlib';
import { findBrowser, PHOTO_MAX_PIXELS, ReportRenderer, type RenderInput, type RenderResult } from '../src/modules/reports/report-renderer.js';
import { API, authHeader, createTestApp, ensureChecklist, resetDatabase, type TestApp } from './helpers/app.js';
import { createRoles, createUser, TEST_PASSWORD } from './helpers/fixtures.js';

type Header = { Authorization: string };

// A real picture, so the browser has something to draw.
const PICTURE = readFileSync(join(import.meta.dirname, '../../web/public/icons/icon-192.png'));
const browser = findBrowser(process.env.REPORT_BROWSER_PATH);
const hasPdfToText = spawnSync('pdftotext', ['-v']).error === undefined;
if (!browser) console.warn('No Chrome, Chromium or Edge found: the tests that print a real PDF are skipped.');
if (!hasPdfToText) console.warn('pdftotext not found: the tests cannot read the text of the PDF and check less.');

/** A PNG the size of a phone photo (a smooth gradient, so the file itself stays small). */
function cameraSizePng(width: number, height: number): Buffer {
  const row = Buffer.alloc(1 + width * 3);
  const rows: Buffer[] = [];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      row[1 + x * 3] = (x * 255) / width;
      row[2 + x * 3] = (y * 255) / height;
      row[3 + x * 3] = 120;
    }
    rows.push(Buffer.from(row));
  }
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const out = Buffer.alloc(8 + body.length);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body) >>> 0, 4 + body.length);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header), chunk('IDAT', deflateSync(Buffer.concat(rows))), chunk('IEND', Buffer.alloc(0))]);
}
const hasPdfImages = spawnSync('pdfimages', ['-v']).error === undefined;

/** Finished PDFs are kept here so they can be opened and looked at after a test run. */
const KEEP = '/tmp/hi-report-samples';
mkdirSync(KEEP, { recursive: true });

/** The text of each page, with runs of spaces collapsed. */
function pagesOf(pdf: Buffer, name: string): string[] {
  const path = join(KEEP, `${name}.pdf`);
  writeFileSync(path, pdf);
  if (!hasPdfToText) return [];
  return execFileSync('pdftotext', ['-layout', path, '-'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    .split('\f')
    .filter((page) => page.trim() !== '')
    .map((page) => page.replace(/[ \t]+/g, ' '));
}
const firstLine = (page: string) => page.split('\n').map((line) => line.trim()).find((line) => line !== '') ?? '';
const lastLine = (page: string) => page.split('\n').map((line) => line.trim()).filter((line) => line !== '').at(-1) ?? '';

interface World {
  t: TestApp;
  owner: Header;
  admin: Header;
  outsider: Header;
  arjun: Header;
  kavya: Header;
  ids: { admin: string; arjun: string; kavya: string };
  projectId: string;
  inspectionId: string;
  spaceId: string;
  questions: QuestionView[];
}

function helpers(world: () => World) {
  const http = () => world().t.http();
  const get = async <T>(path: string, as: Header, status = 200) => (await http().get(`${API}${path}`).set(as).expect(status)).body as T;
  const post = async <T>(path: string, as: Header, body?: object, status = 200) =>
    (await http().post(`${API}${path}`).set(as).send(body).expect(status)).body as T;
  const put = async <T>(path: string, as: Header, body: object, status = 200) =>
    (await http().put(`${API}${path}`).set(as).send(body).expect(status)).body as T;
  const upload = (method: 'post' | 'put', path: string, as: Header) =>
    http()[method](`${API}${path}`).set(as).set('Content-Type', 'image/png').send(PICTURE);
  const pdf = async (path: string, as: Header) => {
    const response = await http().get(`${API}${path}`).set(as).buffer(true).parse((res, done) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => done(null, Buffer.concat(chunks)));
    }).expect(200);
    return { body: response.body as Buffer, headers: response.headers };
  };
  const allQuestions = (detail: SpaceDetail) => detail.parameters.flatMap((parameter) => parameter.questions);
  async function answerRest(spaceId: string, as: Header) {
    const open = allQuestions(await get<SpaceDetail>(`/inspection-spaces/${spaceId}`, as)).filter((question) => question.answer === null);
    for (let from = 0; from < open.length; from += 300) {
      await put(`/inspection-spaces/${spaceId}/answers`, as, { answers: open.slice(from, from + 300).map((question) => ({ questionId: question.id, choice: 'SATISFACTORY' })) });
    }
  }
  /** Waits until the newest report of an inspection is finished, one way or the other. */
  async function finished(inspectionId: string, as: Header): Promise<ReportView> {
    for (let tries = 0; tries < 240; tries++) {
      const report = await get<ReportView | null>(`/reports/${inspectionId}/status`, as);
      if (report && (report.status === 'READY' || report.status === 'FAILED')) return report;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    throw new Error('The report was not finished within a minute');
  }
  return { get, post, put, upload, pdf, allQuestions, answerRest, finished };
}

async function setUp(t: TestApp): Promise<World> {
  await resetDatabase(t.prisma);
  await ensureChecklist(t.prisma);
  const roles = await createRoles(t.prisma);
  await createUser(t.prisma, roles.SUPER_ADMIN, { name: 'Anita Desai', email: 'anita@example.com' });
  const [adminUser, a, k] = await Promise.all([
    createUser(t.prisma, roles.ADMIN, { name: 'Vikram Shah', email: 'vikram@example.com' }),
    createUser(t.prisma, roles.ENGINEER, { name: 'Arjun Rao', email: 'arjun@example.com' }),
    createUser(t.prisma, roles.ENGINEER, { name: 'Kavya Menon', email: 'kavya@example.com' }),
    createUser(t.prisma, roles.ADMIN, { name: 'Meera Iyer', email: 'meera@example.com' }),
  ]);
  const [owner, admin, outsider, arjun, kavya] = (await Promise.all(
    ['anita', 'vikram', 'meera', 'arjun', 'kavya'].map((name) => authHeader(t, `${name}@example.com`, TEST_PASSWORD)),
  )) as [Header, Header, Header, Header, Header];
  const world = { t, owner, admin, outsider, arjun, kavya, ids: { admin: adminUser.id, arjun: a.id, kavya: k.id } } as World;
  const { get, post, put, upload, allQuestions, answerRest } = helpers(() => world);

  const project = await post<ProjectDetail>('/b2b/projects', owner, {
    name: 'Green Meadows', type: 'APARTMENT', address: '14 Lake View Road, Whitefield', pinCode: '560066', city: 'Bengaluru', state: 'Karnataka',
    towers: [{ name: 'Tower A', floors: 1, unitsPerFloor: 1 }], adminIds: [world.ids.admin], engineerIds: [world.ids.arjun, world.ids.kavya],
  }, 201);
  world.projectId = project.id;
  await upload('put', `/b2b/projects/${project.id}/logo`, owner).expect(200);
  world.inspectionId = (await get<Paginated<InspectionListItem>>(`/inspections?projectId=${project.id}`, owner)).data[0]!.id;
  await post('/inspections/assign', owner, { inspectionIds: [world.inspectionId], engineerId: world.ids.arjun });
  const started = await post<ChecklistProgress>(`/inspections/${world.inspectionId}/start`, arjun, {
    spaces: [{ name: 'Balcony', templateKey: 'EXTERNAL' }, { name: 'Master bedroom', templateKey: 'BEDROOM' }],
  });
  world.spaceId = started.spaces[0]!.id;
  world.questions = allQuestions(await get<SpaceDetail>(`/inspection-spaces/${world.spaceId}`, arjun));
  const [crack, stain] = world.questions.filter((question) => question.levels.length >= 2) as [QuestionView, QuestionView];
  await put(`/inspection-spaces/${world.spaceId}/answers`, arjun, {
    answers: [
      { questionId: crack.id, choice: 'DEFECT', defectLevel: 2, remarks: 'Crack by the door <b>near the sill</b>' },
      { questionId: stain.id, choice: 'OTHERS', remarks: 'Damp stain on the north wall' },
    ],
  });
  await upload('post', `/inspection-spaces/${world.spaceId}/questions/${crack.id}/photos`, arjun).expect(201);
  await upload('post', `/inspection-spaces/${world.spaceId}/questions/${crack.id}/photos`, arjun).expect(201);
  // The balcony's own details: four general pictures, its area, and some measurements.
  for (let n = 0; n < 4; n++) await upload('post', `/inspection-spaces/${world.spaceId}/pictures`, arjun).expect(200);
  await put(`/inspection-spaces/${world.spaceId}/details`, arjun, {
    areas: [{ length: 1, width: 7.67 }, { length: 9.75, width: 4.33 }],
    dimensions: { flooring: '2.0 X 2.0 ft', railingHeight: '4.0 ft' },
    materials: { flooring: 'Antiskid tiles', railing: 'Mild steel' },
    brands: { switchboard: 'Schneider' },
  });
  await put(`/inspections/${world.inspectionId}/water/ph`, arjun, { value: 7.2 });
  await put(`/inspections/${world.inspectionId}/water/tds`, arjun, { value: 412 });
  await upload('put', `/inspections/${world.inspectionId}/water/ph/image`, arjun).expect(200);
  for (const space of started.spaces) await answerRest(space.id, arjun);
  await post(`/inspections/${world.inspectionId}/submit`, arjun);
  return world;
}

describe('Reports', () => {
  let world: World;
  const h = helpers(() => world);

  describe.skipIf(!browser)('printed with a real browser', () => {
    let t: TestApp;
    beforeAll(async () => {
      t = await createTestApp();
    });
    afterAll(async () => {
      await t.close();
    });
    beforeEach(async () => {
      world = await setUp(t);
    });

    it('can be created once the engineer has submitted, by the office that manages the inspection', async () => {
      const { admin, owner, arjun, outsider, inspectionId } = world;
      // Submitted and not yet approved: the report can already be created.
      expect(await h.get<ReportList>(`/reports/${inspectionId}`, admin)).toMatchObject({ inspectionCode: 'B2B-000001', canGenerate: true, blockedReason: null, reports: [] });
      // Sent back to the engineer: not while it is being worked on again.
      await h.post(`/inspections/${inspectionId}/return`, admin, { note: 'Please recheck the balcony tiles' });
      const notYet = 'A report can be created once the engineer has submitted the inspection.';
      expect(await h.get<ReportList>(`/reports/${inspectionId}`, admin)).toMatchObject({ canGenerate: false, blockedReason: notYet });
      expect((await h.post<ApiErrorBody>(`/reports/generate/${inspectionId}`, admin, undefined, 409)).message).toBe(notYet);
      await h.post(`/inspections/${inspectionId}/submit`, arjun);
      expect(await h.get<ReportList>(`/reports/${inspectionId}`, owner)).toMatchObject({ canGenerate: true, blockedReason: null });
      await h.post(`/reports/generate/${inspectionId}`, arjun, undefined, 403);
      await h.post(`/reports/generate/${inspectionId}`, outsider, undefined, 404);
      await h.get(`/reports/${inspectionId}`, outsider, 404);
      expect(await h.get<ReportList>(`/reports/${inspectionId}`, arjun)).toMatchObject({ canGenerate: false, blockedReason: null });
    });

    it('queues the report, prints it in the background and tells the person who asked', async () => {
      const { admin, inspectionId } = world;
      await h.post(`/inspections/${inspectionId}/approve`, admin);
      const queued = await h.post<ReportView>(`/reports/generate/${inspectionId}`, admin, undefined, 202);
      expect(queued).toMatchObject({ versionNo: 1, requestedBy: 'Vikram Shah', generatedAt: null, error: null });
      expect(['QUEUED', 'PROCESSING']).toContain(queued.status);
      // Asking again while it is being created does not start a second one.
      expect((await h.post<ReportView>(`/reports/generate/${inspectionId}`, admin, undefined, 202)).id).toBe(queued.id);

      const ready = await h.finished(inspectionId, admin);
      expect(ready).toMatchObject({ id: queued.id, status: 'READY', versionNo: 1, error: null });
      expect(ready.pageCount).toBeGreaterThanOrEqual(5);
      expect(ready.sizeBytes).toBeGreaterThan(10_000);
      expect(ready.generatedAt).not.toBeNull();
      expect((await h.get<InspectionDetail>(`/inspections/${inspectionId}`, admin)).reportStatus).toBe('READY');
      expect((await h.get<NotificationList>('/notifications', admin)).data[0]).toMatchObject({ type: 'REPORT_READY', entityId: inspectionId });
      expect(await h.get<ReportList>(`/reports/${inspectionId}`, admin)).toMatchObject({ canGenerate: true, reports: [{ id: queued.id }] });
    });

    it('is an A4 PDF whose pages carry the header from the second page onwards', async () => {
      const { admin, inspectionId } = world;
      await h.post(`/inspections/${inspectionId}/approve`, admin);
      await h.post(`/reports/generate/${inspectionId}`, admin, undefined, 202);
      const ready = await h.finished(inspectionId, admin);
      const { body, headers } = await h.pdf(`/reports/${inspectionId}/download`, admin);
      expect(headers['content-type']).toBe('application/pdf');
      expect(headers['content-disposition']).toBe('attachment; filename="B2B-000001-inspection-report-v1.pdf"');
      expect(body.subarray(0, 5).toString()).toBe('%PDF-');
      expect(body.length).toBe(ready.sizeBytes);

      const pages = pagesOf(body, 'b2b');
      if (!hasPdfToText) return;
      expect(pages).toHaveLength(ready.pageCount!);
      const header = 'B2B | Green Meadows, Tower A, Unit 101 | Inspection Report';
      // The cover: the title and the property, and no page header or page number.
      expect(pages[0]).toContain('Home Inspection Report');
      expect(pages[0]).toContain('Green Meadows');
      expect(pages[0]).toContain('Tower A, Unit 101');
      expect(pages[0]).not.toContain(header);
      expect(pages[0]).not.toMatch(/Page \d+ of \d+/);
      // Every other page: the header first, the page number last.
      pages.slice(1).forEach((page, index) => {
        expect(firstLine(page)).toBe(header);
        expect(lastLine(page)).toBe(`B2B-000001, report version 1 Page ${index + 2} of ${pages.length}`);
      });

      const text = pages.join('\n');
      for (const expected of [
        'Summary', 'Space by space', 'Flooring', 'Photo 1 of 2', 'Water quality', 'Full checklist', 'Sign-off',
        'Balcony', 'Master bedroom', 'Damp stain on the north wall', 'Arjun Rao', 'Vikram Shah', '7.2', '412 ppm',
        'Significant 1, Moderate 0.5, Aesthetic 0.3',
      ]) {
        expect(text).toContain(expected);
      }
      // The balcony opens with what the engineer recorded about it; the bedroom, with nothing recorded, does not.
      for (const expected of ['General pictures', 'Dimension (ft x ft)', '9.75 x 4.33 ft', '49.89 sq ft', 'Railing height', '4.0 ft', 'Antiskid tiles', 'Mild steel', 'Schneider', 'NA']) {
        expect(text).toContain(expected);
      }
      expect(text.match(/General pictures/g)).toHaveLength(1);
      // Text typed by a person is printed as text, never as markup.
      expect(text).toContain('Crack by the door <b>near the sill</b>');
      // The rating on the cover is the inspection's own.
      const { overallRating } = await h.get<InspectionDetail>(`/inspections/${inspectionId}`, admin);
      expect(pages[0]).toContain(overallRating!.toFixed(1));
    });

    it.skipIf(!hasPdfImages)('redraws camera-size photos at print size, so the file stays small', async () => {
      const { admin, arjun, inspectionId, spaceId, questions } = world;
      const big = cameraSizePng(1600, 1200);
      expect(big.length).toBeLessThan(900_000);
      // The inspection is still with the reviewer here; send it back so the engineer can add a photo.
      await h.post(`/inspections/${inspectionId}/return`, admin, { note: 'Please add a wider photo of the crack' });
      const crack = questions.filter((question) => question.levels.length >= 2)[0]!;
      await world.t.http().post(`${API}/inspection-spaces/${spaceId}/questions/${crack.id}/photos`).set(arjun).set('Content-Type', 'image/png').send(big).expect(201);
      await h.post(`/inspections/${inspectionId}/submit`, arjun);
      await h.post(`/inspections/${inspectionId}/approve`, admin);
      await h.post(`/reports/generate/${inspectionId}`, admin, undefined, 202);
      expect((await h.finished(inspectionId, admin)).status).toBe('READY');
      const { body } = await h.pdf(`/reports/${inspectionId}/download`, admin);
      writeFileSync(join(KEEP, 'big-photo.pdf'), body);
      const widths = execFileSync('pdfimages', ['-list', join(KEEP, 'big-photo.pdf')], { encoding: 'utf8' })
        .split('\n')
        .slice(2)
        .map((line) => Number(line.trim().split(/\s+/)[3]))
        .filter((width) => Number.isFinite(width));
      // Three small pictures, the logo, the water picture and the big one, none wider than the print size.
      expect(widths.length).toBeGreaterThanOrEqual(4);
      expect(Math.max(...widths)).toBe(PHOTO_MAX_PIXELS);
      expect(body.length).toBeLessThan(600_000);
    });

    it('can be opened by the assigned engineer but not by another engineer', async () => {
      const { admin, arjun, kavya, inspectionId } = world;
      await h.post(`/inspections/${inspectionId}/approve`, admin);
      await h.post(`/reports/generate/${inspectionId}`, admin, undefined, 202);
      await h.finished(inspectionId, admin);
      expect((await h.pdf(`/reports/${inspectionId}/download`, arjun)).body.subarray(0, 5).toString()).toBe('%PDF-');
      expect((await h.get<ReportList>(`/reports/${inspectionId}`, arjun)).reports).toHaveLength(1);
      await h.get(`/reports/${inspectionId}`, kavya, 404);
      await h.get(`/reports/${inspectionId}/download`, kavya, 404);
      await h.get(`/reports/${inspectionId}/download?version=7`, admin, 404);
      await h.get(`/reports/${inspectionId}/download?version=abc`, admin, 404);
    });

    it('keeps each version as it was printed, even when the project is renamed afterwards', async () => {
      const { admin, owner, inspectionId, projectId } = world;
      await h.post(`/inspections/${inspectionId}/approve`, admin);
      await h.post(`/reports/generate/${inspectionId}`, admin, undefined, 202);
      await h.finished(inspectionId, admin);
      await h.put(`/b2b/projects/${projectId}`, owner, { name: 'Green Meadows Phase 2' });
      const second = await h.post<ReportView>(`/reports/generate/${inspectionId}`, owner, undefined, 202);
      expect(second.versionNo).toBe(2);
      await h.finished(inspectionId, admin);
      expect((await h.get<ReportList>(`/reports/${inspectionId}`, admin)).reports.map((report) => [report.versionNo, report.status, report.requestedBy])).toEqual([
        [2, 'READY', 'Anita Desai'], [1, 'READY', 'Vikram Shah'],
      ]);
      const newest = await h.pdf(`/reports/${inspectionId}/download`, admin);
      expect(newest.headers['content-disposition']).toContain('v2.pdf');
      if (!hasPdfToText) return;
      const first = pagesOf((await h.pdf(`/reports/${inspectionId}/download?version=1`, admin)).body, 'b2b-v1');
      expect(firstLine(first[1]!)).toBe('B2B | Green Meadows, Tower A, Unit 101 | Inspection Report');
      expect(firstLine(pagesOf(newest.body, 'b2b-v2')[1]!)).toBe('B2B | Green Meadows Phase 2, Tower A, Unit 101 | Inspection Report');
    });

    it('prints the comparison in a re-inspection report', async () => {
      const { admin, kavya, ids, inspectionId, questions } = world;
      await h.post(`/inspections/${inspectionId}/approve`, admin);
      const again = await h.post<InspectionDetail>(`/inspections/${inspectionId}/reinspection`, admin, { note: 'Builder reports the balcony is fixed' }, 201);
      await h.post('/inspections/assign', admin, { inspectionIds: [again.id], engineerId: ids.kavya });
      const started = await h.post<ChecklistProgress>(`/inspections/${again.id}/start`, kavya, {});
      const crack = questions.filter((question) => question.levels.length >= 2)[0]!;
      await h.put(`/inspection-spaces/${started.spaces[0]!.id}/answers`, kavya, { answers: [{ questionId: crack.id, choice: 'SATISFACTORY', remarks: 'Tile replaced' }] });
      await h.post(`/inspections/${again.id}/submit`, kavya);
      await h.post(`/inspections/${again.id}/approve`, admin);
      await h.post(`/reports/generate/${again.id}`, admin, undefined, 202);
      expect((await h.finished(again.id, admin)).status).toBe('READY');
      // The first inspection, now Completed again, can be reported too.
      await h.post(`/reports/generate/${inspectionId}`, admin, undefined, 202);
      expect((await h.finished(inspectionId, admin)).status).toBe('READY');
      if (!hasPdfToText) return;
      const pages = pagesOf((await h.pdf(`/reports/${again.id}/download`, admin)).body, 'b2b-reinspection');
      const text = pages.join('\n');
      expect(pages[0]).toContain('Home Re-inspection Report');
      expect(pages[0]).toContain('B2B-000001');
      expect(firstLine(pages[1]!)).toBe('B2B | Green Meadows, Tower A, Unit 101 | Inspection Report');
      for (const expected of ['Compared with B2B-000001', 'Fixed', 'Still open', 'Tile replaced', 'Builder reports the balcony is fixed', 'Kavya Menon']) {
        expect(text).toContain(expected);
      }
      expect(lastLine(pages[1]!)).toBe(`B2B-000001-R1, report version 1 Page 2 of ${pages.length}`);
    });

    it('names the flat in the header of a B2C report', async () => {
      const { owner, admin, arjun, ids } = world;
      const booked = await h.post<InspectionDetail>('/b2c/bookings', owner, {
        customerName: 'Priya Nair', customerPhone: '9845012345', address: '12 Main Road, Indiranagar', projectName: 'Lake View Residency', unitNumber: '304',
        state: 'Karnataka', city: 'Bengaluru', pinCode: '560038', propertyType: 'BHK_2', sizeSqft: 1150,
        inspectionDate: '2099-01-22', inspectionTime: '10:30', assignedAdminId: ids.admin,
      }, 201);
      await h.post('/inspections/assign', admin, { inspectionIds: [booked.id], engineerId: ids.arjun });
      const started = await h.post<ChecklistProgress>(`/inspections/${booked.id}/start`, arjun, { spaces: [{ name: 'Balcony', templateKey: 'EXTERNAL' }] });
      await h.answerRest(started.spaces[0]!.id, arjun);
      await h.post(`/inspections/${booked.id}/submit`, arjun);
      await h.post(`/inspections/${booked.id}/approve`, admin);
      await h.post(`/reports/generate/${booked.id}`, admin, undefined, 202);
      expect((await h.finished(booked.id, admin)).status).toBe('READY');
      if (!hasPdfToText) return;
      const pages = pagesOf((await h.pdf(`/reports/${booked.id}/download`, admin)).body, 'b2c');
      expect(firstLine(pages[1]!)).toBe('B2C | Lake View Residency, Flat 304 | Inspection Report');
      expect(pages[0]).toContain('Priya Nair');
      expect(pages[0]).toContain('Lake View Residency');
      expect(pages.join('\n')).toContain('No issues recorded in this space.');
      // No readings were taken, so there is no water section.
      expect(pages.join('\n')).not.toContain('Water quality');
    });
  });

  describe.skipIf(!browser)('created without being asked for', () => {
    let t: TestApp;
    beforeAll(async () => {
      process.env.REPORT_AUTO_CREATE = 'on';
      t = await createTestApp();
      process.env.REPORT_AUTO_CREATE = 'off';
    });
    afterAll(async () => {
      await t.close();
    });

    it('is created when the engineer submits, and again when the office approves', async () => {
      world = await setUp(t);
      const { admin, arjun, inspectionId } = world;
      // setUp ended with the engineer submitting: version 1 is already on its way.
      const first = await h.finished(inspectionId, arjun);
      expect(first).toMatchObject({ status: 'READY', versionNo: 1, requestedBy: 'Arjun Rao' });
      expect((await h.get<NotificationList>('/notifications', arjun)).data[0]).toMatchObject({ type: 'REPORT_READY', entityId: inspectionId });
      const submitted = pagesOf((await h.pdf(`/reports/${inspectionId}/download`, arjun)).body, 'auto-submitted');

      await h.post(`/inspections/${inspectionId}/approve`, admin);
      let second = await h.finished(inspectionId, admin);
      for (let tries = 0; second.versionNo === 1 && tries < 40; tries++) {
        await new Promise((resolve) => setTimeout(resolve, 250));
        second = await h.finished(inspectionId, admin);
      }
      expect(second).toMatchObject({ status: 'READY', versionNo: 2, requestedBy: 'Vikram Shah' });
      const approved = pagesOf((await h.pdf(`/reports/${inspectionId}/download`, admin)).body, 'auto-approved');
      if (!hasPdfToText) return;
      // Before approval the report says so; afterwards it names the reviewer.
      expect(submitted[0]).toContain('Not yet reviewed');
      expect(submitted.join('\n')).toContain('waiting for review');
      expect(approved[0]).toContain('Vikram Shah');
      expect(approved.join('\n')).not.toContain('Not yet reviewed');
    });

    it('shows the approval even when the office approves before the first report has been printed', async () => {
      world = await setUp(t);
      const { admin, inspectionId } = world;
      // No waiting: the report from the submission is still in the queue or being printed.
      await h.post(`/inspections/${inspectionId}/approve`, admin);
      let list = await h.get<ReportList>(`/reports/${inspectionId}`, admin);
      for (let tries = 0; tries < 240 && list.reports.some((report) => report.status === 'QUEUED' || report.status === 'PROCESSING'); tries++) {
        await new Promise((resolve) => setTimeout(resolve, 250));
        list = await h.get<ReportList>(`/reports/${inspectionId}`, admin);
      }
      // Either the waiting report was given the approved state, or a second version followed it.
      expect(list.reports[0]).toMatchObject({ status: 'READY', requestedBy: 'Vikram Shah' });
      expect(list.reports.every((report) => report.status === 'READY')).toBe(true);
      const newest = pagesOf((await h.pdf(`/reports/${inspectionId}/download`, admin)).body, 'auto-approved-at-once');
      if (!hasPdfToText) return;
      expect(newest[0]).toContain('Vikram Shah');
      expect(newest.join('\n')).not.toContain('Not yet reviewed');
    });
  });

  describe('when printing fails or is not set up', () => {
    class BrokenRenderer extends ReportRenderer {
      unavailableReason: string | null = null;
      calls = 0;
      // eslint-disable-next-line @typescript-eslint/require-await
      async render(_input: RenderInput): Promise<RenderResult> {
        this.calls++;
        throw new Error('The browser crashed: details only an administrator should see');
      }
      async close(): Promise<void> {}
    }
    const renderer = new BrokenRenderer();
    let t: TestApp;
    beforeAll(async () => {
      t = await createTestApp({ renderer });
    });
    afterAll(async () => {
      await t.close();
    });
    beforeEach(async () => {
      renderer.unavailableReason = null;
      renderer.calls = 0;
      world = await setUp(t);
      await h.post(`/inspections/${world.inspectionId}/approve`, world.admin);
    });

    it('tries three times, then marks the report failed in plain words and lets it be tried again', async () => {
      const { admin, inspectionId } = world;
      await h.post(`/reports/generate/${inspectionId}`, admin, undefined, 202);
      const failed = await h.finished(inspectionId, admin);
      expect(renderer.calls).toBe(3);
      expect(failed).toMatchObject({ status: 'FAILED', pageCount: null, sizeBytes: null });
      expect(failed.error).toBe('The report could not be created. Try again; if it keeps failing, tell your administrator.');
      expect(JSON.stringify(await h.get<ReportList>(`/reports/${inspectionId}`, admin))).not.toContain('crashed');
      expect((await h.get<NotificationList>('/notifications', admin)).data[0]).toMatchObject({ type: 'REPORT_FAILED' });
      await h.get(`/reports/${inspectionId}/download`, admin, 404);
      expect((await h.get<ReportList>(`/reports/${inspectionId}`, admin)).canGenerate).toBe(true);
      expect((await h.post<ReportView>(`/reports/generate/${inspectionId}`, admin, undefined, 202)).versionNo).toBe(2);
      await h.finished(inspectionId, admin);
    });

    it('says so when no browser is installed, with the technical reason only for the Super Admin', async () => {
      const { admin, owner, inspectionId } = world;
      renderer.unavailableReason = 'Reports cannot be created: Chrome, Chromium or Edge was not found on the server. Install one, or set REPORT_BROWSER_PATH.';
      expect(await h.get<ReportList>(`/reports/${inspectionId}`, owner)).toMatchObject({ canGenerate: false, blockedReason: renderer.unavailableReason });
      expect(await h.get<ReportList>(`/reports/${inspectionId}`, admin)).toMatchObject({
        canGenerate: false, blockedReason: 'Report creation is not set up on the server. Tell your administrator.',
      });
      expect((await h.post<ApiErrorBody>(`/reports/generate/${inspectionId}`, admin, undefined, 503)).code).toBe('SERVICE_UNAVAILABLE');
      expect(await world.t.prisma.inspectionReport.count()).toBe(0);
    });
  });
});
