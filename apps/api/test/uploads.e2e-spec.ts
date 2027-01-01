import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import type {
  ApiErrorBody,
  BookingDetail,
  ChecklistProgress,
  InspectionDetail,
  InspectionListItem,
  Paginated,
  PhotoView,
  ProjectDetail,
  SpaceDetail,
} from '@hi/contracts';
import { API, authHeader, createTestApp, ensureChecklist, resetDatabase, type TestApp } from './helpers/app.js';
import { createRoles, createUser, TEST_PASSWORD } from './helpers/fixtures.js';

type Header = { Authorization: string };

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('a small picture of a cracked tile')]);
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('logo pixels')]);
const PDF = Buffer.from('%PDF-1.7\nfloor plan\n%%EOF');
const NOT_AN_IMAGE = Buffer.from('<html><script>alert(1)</script></html>');

/** Every file currently in the test storage folder. */
async function storedFiles(): Promise<string[]> {
  const root = process.env.STORAGE_LOCAL_DIR as string;
  const entries = await readdir(root, { recursive: true, withFileTypes: true }).catch(() => []);
  return entries.filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name));
}

describe('Uploads', () => {
  let t: TestApp;
  let owner: Header;
  let admin: Header;
  let outsider: Header;
  let arjun: Header;
  let kavya: Header;
  let ids: { admin: string; arjun: string; kavya: string };
  let project: ProjectDetail;
  let inspectionId: string;

  const send = (method: 'post' | 'put', path: string, as: Header, body: Buffer, type = 'image/jpeg') =>
    t.http()[method](`${API}${path}`).set(as).set('Content-Type', type).send(body);
  const binary = (path: string, as: Header) =>
    t.http().get(`${API}${path}`).set(as).buffer(true).parse((res, done) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => done(null, Buffer.concat(chunks)));
    });

  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(async () => {
    await t.close();
  });

  beforeEach(async () => {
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
    ids = { admin: adminUser.id, arjun: a.id, kavya: k.id };
    [owner, admin, outsider, arjun, kavya] = (await Promise.all(
      ['anita', 'vikram', 'meera', 'arjun', 'kavya'].map((name) => authHeader(t, `${name}@example.com`, TEST_PASSWORD)),
    )) as [Header, Header, Header, Header, Header];

    project = (
      await t.http().post(`${API}/b2b/projects`).set(owner).send({
        name: 'Green Meadows', type: 'APARTMENT', address: '14 Lake View Road, Whitefield', pinCode: '560066',
        city: 'Bengaluru', state: 'Karnataka', towers: [{ name: 'Tower A', floors: 1, unitsPerFloor: 1 }],
        adminIds: [ids.admin], engineerIds: [ids.arjun, ids.kavya],
      }).expect(201)
    ).body as ProjectDetail;
    const rows = ((await t.http().get(`${API}/inspections`).query({ projectId: project.id }).set(owner).expect(200)).body as Paginated<InspectionListItem>).data;
    inspectionId = rows[0]!.id;
    await t.http().post(`${API}/inspections/assign`).set(owner).send({ inspectionIds: [inspectionId], engineerId: ids.arjun }).expect(200);
  });

  describe('photos on a question', () => {
    let spaceId: string;
    let questionId: string;
    let photosPath: string;

    beforeEach(async () => {
      const started = (
        await t.http().post(`${API}/inspections/${inspectionId}/start`).set(arjun).send({ spaces: [{ name: 'Kitchen', templateKey: 'KITCHEN' }, { name: 'Balcony', templateKey: 'EXTERNAL' }] }).expect(200)
      ).body as ChecklistProgress;
      spaceId = started.spaces[0]!.id;
      const detail = (await t.http().get(`${API}/inspection-spaces/${spaceId}`).set(arjun).expect(200)).body as SpaceDetail;
      questionId = detail.parameters[0]!.questions[0]!.id;
      photosPath = `/inspection-spaces/${spaceId}/questions/${questionId}/photos`;
    });

    it('stores a photo, lists it on the question and serves it back to those who may see the inspection', async () => {
      const photo = (await send('post', photosPath, arjun, JPEG).expect(201)).body as PhotoView;
      expect(photo.sizeBytes).toBe(JPEG.length);

      const detail = (await t.http().get(`${API}/inspection-spaces/${spaceId}`).set(admin).expect(200)).body as SpaceDetail;
      expect(detail.parameters[0]!.questions[0]!.photos).toEqual([photo]);
      expect(detail.parameters[0]!.questions[1]!.photos).toEqual([]);

      for (const viewer of [arjun, admin, owner]) {
        const response = await binary(`/inspection-photos/${photo.id}`, viewer).expect(200);
        expect(response.headers['content-type']).toBe('image/jpeg');
        expect(response.headers['cache-control']).toBe('private, max-age=3600');
        expect((response.body as Buffer).equals(JPEG)).toBe(true);
      }
      await t.http().get(`${API}/inspection-photos/${photo.id}`).set(kavya).expect(404);
      await t.http().get(`${API}/inspection-photos/${photo.id}`).set(outsider).expect(404);
      await t.http().get(`${API}/inspection-photos/${photo.id}`).expect(401);
    });

    it('accepts only real images within the size limit, from the assigned engineer', async () => {
      // The type is read from the file, not from the header the browser sends.
      const disguised = await send('post', photosPath, arjun, NOT_AN_IMAGE, 'image/jpeg').expect(422);
      expect((disguised.body as ApiErrorBody).details![0]!.message).toBe('Only JPG, PNG, WEBP files are accepted here');
      await send('post', photosPath, arjun, PDF, 'application/pdf').expect(422);
      await t.http().post(`${API}${photosPath}`).set(arjun).send({ file: 'not a file' }).expect(422);
      await send('post', photosPath, arjun, Buffer.concat([JPEG, Buffer.alloc(1_200_000)])).expect(413);

      await send('post', photosPath, kavya, JPEG).expect(404);
      await send('post', photosPath, admin, JPEG).expect(403);
      await send('post', `/inspection-spaces/${spaceId}/questions/7b0f5d7e-2f0f-4c0a-9d5a-3f0e6f3d2a11/photos`, arjun, JPEG).expect(404);
      expect(await t.prisma.storedFile.count()).toBe(0);
      expect(await storedFiles()).toEqual([]);
    });

    it('stores a photo once when the phone sends it again', async () => {
      const clientId = '0b6f3c0e-6f0e-4a57-9a43-0f4a1f1d9c11';
      const first = (await send('post', photosPath, arjun, PNG, 'image/png').set('X-Client-Id', clientId).expect(201)).body as PhotoView;
      const again = (await send('post', photosPath, arjun, PNG, 'image/png').set('X-Client-Id', clientId).expect(201)).body as PhotoView;
      expect(again.id).toBe(first.id);
      expect(await t.prisma.inspectionPhoto.count()).toBe(1);
      expect(await storedFiles()).toHaveLength(1);
    });

    it('limits a question to six photos and removes a photo with its file', async () => {
      const photos: PhotoView[] = [];
      for (let n = 0; n < 6; n++) photos.push((await send('post', photosPath, arjun, JPEG).expect(201)).body as PhotoView);
      const seventh = await send('post', photosPath, arjun, JPEG).expect(409);
      expect((seventh.body as ApiErrorBody).message).toMatch(/at most 6 photos/);

      await t.http().delete(`${API}/inspection-photos/${photos[0]!.id}`).set(kavya).expect(404);
      await t.http().delete(`${API}/inspection-photos/${photos[0]!.id}`).set(admin).expect(403);
      await t.http().delete(`${API}/inspection-photos/${photos[0]!.id}`).set(arjun).expect(204);
      await t.http().get(`${API}/inspection-photos/${photos[0]!.id}`).set(arjun).expect(404);
      expect(await storedFiles()).toHaveLength(5);
      await send('post', photosPath, arjun, JPEG).expect(201);
    });

    it('deletes a space’s photos with the space, and closes uploads once the inspection is submitted', async () => {
      await send('post', photosPath, arjun, JPEG).expect(201);
      const progress = (await t.http().get(`${API}/inspections/${inspectionId}/checklist`).set(arjun).expect(200)).body as ChecklistProgress;
      const balcony = progress.spaces[1]!;
      const balconyDetail = (await t.http().get(`${API}/inspection-spaces/${balcony.id}`).set(arjun).expect(200)).body as SpaceDetail;
      const balconyQuestions = balconyDetail.parameters.flatMap((parameter) => parameter.questions);
      const balconyPhotos = `/inspection-spaces/${balcony.id}/questions/${balconyQuestions[0]!.id}/photos`;
      const kept = (await send('post', balconyPhotos, arjun, PNG, 'image/png').set('X-Client-Id', '0b6f3c0e-6f0e-4a57-9a43-0f4a1f1d9c22').expect(201)).body as PhotoView;
      expect(await storedFiles()).toHaveLength(2);

      await t.http().delete(`${API}/inspection-spaces/${spaceId}`).set(arjun).expect(200);
      expect(await storedFiles()).toHaveLength(1);
      expect(await t.prisma.storedFile.count()).toBe(1);

      await t.http().put(`${API}/inspection-spaces/${balcony.id}/answers`).set(arjun).send({ answers: balconyQuestions.map((question) => ({ questionId: question.id, choice: 'SATISFACTORY' })) }).expect(200);
      await t.http().post(`${API}/inspections/${inspectionId}/submit`).set(arjun).expect(200);
      await send('post', balconyPhotos, arjun, JPEG).expect(409);
      await t.http().delete(`${API}/inspection-photos/${kept.id}`).set(arjun).expect(409);
      // A retry of a photo that already arrived still answers with that photo.
      const retry = (await send('post', balconyPhotos, arjun, PNG, 'image/png').set('X-Client-Id', '0b6f3c0e-6f0e-4a57-9a43-0f4a1f1d9c22').expect(201)).body as PhotoView;
      expect(retry.id).toBe(kept.id);
    });
  });

  describe('project logo', () => {
    it('is uploaded and replaced by a Super Admin, and seen by the project’s Admin', async () => {
      expect(project.logoUpdatedAt).toBeNull();
      await t.http().get(`${API}/b2b/projects/${project.id}/logo`).set(owner).expect(404);

      const withLogo = (await send('put', `/b2b/projects/${project.id}/logo`, owner, PNG, 'image/png').expect(200)).body as ProjectDetail;
      expect(withLogo.logoUpdatedAt).not.toBeNull();
      const response = await binary(`/b2b/projects/${project.id}/logo`, admin).expect(200);
      expect(response.headers['content-type']).toBe('image/png');
      expect((response.body as Buffer).equals(PNG)).toBe(true);

      await send('put', `/b2b/projects/${project.id}/logo`, owner, JPEG).expect(200);
      expect((await binary(`/b2b/projects/${project.id}/logo`, owner).expect(200)).headers['content-type']).toBe('image/jpeg');
      // The replaced image is gone from storage.
      expect(await storedFiles()).toHaveLength(1);

      await send('put', `/b2b/projects/${project.id}/logo`, admin, PNG, 'image/png').expect(403);
      await send('put', `/b2b/projects/${project.id}/logo`, owner, PDF, 'application/pdf').expect(422);
      await t.http().get(`${API}/b2b/projects/${project.id}/logo`).set(outsider).expect(404);
      await t.http().get(`${API}/b2b/projects/${project.id}/logo`).set(arjun).expect(403);

      const removed = (await t.http().delete(`${API}/b2b/projects/${project.id}/logo`).set(owner).expect(200)).body as ProjectDetail;
      expect(removed.logoUpdatedAt).toBeNull();
      expect(await storedFiles()).toEqual([]);
    });

    it('goes with the project when the project is deleted', async () => {
      const empty = (
        await t.http().post(`${API}/b2b/projects`).set(owner).send({ name: 'Palm Grove', type: 'VILLA', address: '2 Palm Avenue, Sarjapur', pinCode: '562125', city: 'Bengaluru', state: 'Karnataka' }).expect(201)
      ).body as ProjectDetail;
      await send('put', `/b2b/projects/${empty.id}/logo`, owner, PNG, 'image/png').expect(200);
      await t.http().delete(`${API}/b2b/projects/${empty.id}`).set(owner).expect(204);
      expect(await t.prisma.storedFile.count()).toBe(0);
      expect(await storedFiles()).toEqual([]);
    });
  });

  it('keeps a booking’s floor plan for its managers and its engineer', async () => {
    const booked = (
      await t.http().post(`${API}/b2c/bookings`).set(owner).send({
        customerName: 'Priya Nair', customerPhone: '9845012345', address: '12 Main Road, Indiranagar', state: 'Karnataka', city: 'Bengaluru',
        pinCode: '560038', propertyType: 'BHK_2', sizeSqft: 1150, inspectionDate: '2099-03-15', inspectionTime: '10:30', assignedAdminId: ids.admin,
      }).expect(201)
    ).body as InspectionDetail;
    const path = `/b2c/bookings/${booked.b2c!.bookingId}/floor-plan`;
    expect(booked.floorPlan).toBeNull();

    const withPlan = (await send('put', path, admin, PDF, 'application/pdf').expect(200)).body as BookingDetail;
    expect(withPlan.floorPlan).toMatchObject({ contentType: 'application/pdf', sizeBytes: PDF.length });

    // The engineer reaches it only once the inspection is theirs.
    await t.http().get(`${API}${path}`).set(arjun).expect(404);
    await t.http().post(`${API}/inspections/assign`).set(owner).send({ inspectionIds: [booked.id], engineerId: ids.arjun }).expect(200);
    const response = await binary(path, arjun).expect(200);
    expect(response.headers['content-type']).toBe('application/pdf');
    expect((response.body as Buffer).equals(PDF)).toBe(true);
    const detail = (await t.http().get(`${API}/inspections/${booked.id}`).set(arjun).expect(200)).body as InspectionDetail;
    expect(detail.floorPlan).toMatchObject({ contentType: 'application/pdf' });

    await t.http().get(`${API}${path}`).set(kavya).expect(404);
    await t.http().get(`${API}${path}`).set(outsider).expect(404);
    await send('put', path, arjun, PDF, 'application/pdf').expect(403);
    await send('put', path, outsider, PDF, 'application/pdf').expect(404);
    await send('put', path, admin, NOT_AN_IMAGE, 'application/pdf').expect(422);

    await send('put', path, owner, JPEG).expect(200);
    expect(await storedFiles()).toHaveLength(1);
    const cleared = (await t.http().delete(`${API}${path}`).set(admin).expect(200)).body as BookingDetail;
    expect(cleared.floorPlan).toBeNull();
    expect(await storedFiles()).toEqual([]);
  });
});
