import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import type {
  AiDecisionResult,
  AiSuggestionView,
  ApiErrorBody,
  AppInfo,
  BookingDetail,
  ChecklistProgress,
  InspectionDetail,
  InspectionListItem,
  Paginated,
  PhotoView,
  ProjectDetail,
  QuestionView,
  ReinspectionComparison,
  SpaceDetail,
  WaterQuality,
} from '@hi/contracts';
import { AppException } from '../src/common/app.exception.js';
import { VisionProvider, type RawSuggestion, type SuggestionRequest } from '../src/modules/ai/vision.provider.js';
import { API, authHeader, createTestApp, ensureChecklist, resetDatabase, type TestApp } from './helpers/app.js';
import { createRoles, createUser, TEST_PASSWORD } from './helpers/fixtures.js';

type Header = { Authorization: string };

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('a small picture of a cracked tile')]);
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('a meter showing 7.2')]);

/** Stands in for the AI provider: records what it was shown and answers what the test tells it to. */
class FakeVision extends VisionProvider {
  readonly name = 'fake';
  calls: SuggestionRequest[] = [];
  next: RawSuggestion | Error = { choice: 'DEFECT', defectLevel: 1, description: 'A hairline crack runs across one tile.', confidence: 'MEDIUM', imageNote: null, model: 'fake-1' };
  async suggest(request: SuggestionRequest): Promise<RawSuggestion> {
    this.calls.push(request);
    if (this.next instanceof Error) throw this.next;
    return this.next;
  }
}

async function storedFiles(): Promise<string[]> {
  const root = process.env.STORAGE_LOCAL_DIR as string;
  const entries = await readdir(root, { recursive: true, withFileTypes: true }).catch(() => []);
  return entries.filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name));
}

describe('Water quality, AI suggestions and re-inspection', () => {
  let t: TestApp;
  const vision = new FakeVision();
  let owner: Header;
  let admin: Header;
  let outsider: Header;
  let arjun: Header;
  let kavya: Header;
  let ids: { admin: string; arjun: string; kavya: string };
  let inspectionId: string;
  let spaceId: string;
  let questions: QuestionView[];

  const get = async <T>(path: string, as: Header, status = 200) => (await t.http().get(`${API}${path}`).set(as).expect(status)).body as T;
  const post = async <T>(path: string, as: Header, body: object | undefined, status = 200) =>
    (await t.http().post(`${API}${path}`).set(as).send(body).expect(status)).body as T;
  const put = async <T>(path: string, as: Header, body: object, status = 200) =>
    (await t.http().put(`${API}${path}`).set(as).send(body).expect(status)).body as T;
  const upload = (method: 'post' | 'put', path: string, as: Header, body: Buffer) =>
    t.http()[method](`${API}${path}`).set(as).set('Content-Type', 'image/jpeg').send(body);
  const binary = (path: string, as: Header) =>
    t.http().get(`${API}${path}`).set(as).buffer(true).parse((res, done) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => done(null, Buffer.concat(chunks)));
    });
  const space = (id: string, as: Header) => get<SpaceDetail>(`/inspection-spaces/${id}`, as);
  const allQuestions = (detail: SpaceDetail) => detail.parameters.flatMap((parameter) => parameter.questions);

  /** Answers every unanswered question in a space as Satisfactory. */
  async function answerRest(id: string, as: Header): Promise<void> {
    const open = allQuestions(await space(id, as)).filter((question) => question.answer === null);
    for (let from = 0; from < open.length; from += 300) {
      await put(`/inspection-spaces/${id}/answers`, as, {
        answers: open.slice(from, from + 300).map((question) => ({ questionId: question.id, choice: 'SATISFACTORY' })),
      });
    }
  }

  beforeAll(async () => {
    t = await createTestApp({ vision });
  });
  afterAll(async () => {
    await t.close();
  });

  beforeEach(async () => {
    vision.calls = [];
    vision.next = { choice: 'DEFECT', defectLevel: 1, description: 'A hairline crack runs across one tile.', confidence: 'MEDIUM', imageNote: null, model: 'fake-1' };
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

    const project = await post<ProjectDetail>('/b2b/projects', owner, {
      name: 'Green Meadows', type: 'APARTMENT', address: '14 Lake View Road, Whitefield', pinCode: '560066',
      city: 'Bengaluru', state: 'Karnataka', towers: [{ name: 'Tower A', floors: 1, unitsPerFloor: 1 }],
      adminIds: [ids.admin], engineerIds: [ids.arjun, ids.kavya],
    }, 201);
    inspectionId = (await get<Paginated<InspectionListItem>>(`/inspections?projectId=${project.id}`, owner)).data[0]!.id;
    await post('/inspections/assign', owner, { inspectionIds: [inspectionId], engineerId: ids.arjun });
    const started = await post<ChecklistProgress>(`/inspections/${inspectionId}/start`, arjun, {
      spaces: [{ name: 'Balcony', templateKey: 'EXTERNAL' }, { name: 'Bedroom', templateKey: 'BEDROOM' }],
    });
    spaceId = started.spaces[0]!.id;
    questions = allQuestions(await space(spaceId, arjun));
  });

  // -------------------------------------------------------------------------
  describe('water quality', () => {
    const water = (as: Header) => get<WaterQuality>(`/inspections/${inspectionId}/water`, as);

    it('starts with four empty readings that only the assigned engineer may fill in', async () => {
      const mine = await water(arjun);
      expect(mine.readings.map((reading) => [reading.parameter, reading.label, reading.unit, reading.value, reading.image])).toEqual([
        ['PH', 'pH', null, null, null],
        ['TDS', 'TDS', 'ppm', null, null],
        ['HARDNESS', 'Hardness', 'mg/L', null, null],
        ['CHLORINE', 'Chlorine', 'mg/L', null, null],
      ]);
      expect(mine.editable).toBe(true);
      expect((await water(admin)).editable).toBe(false);
      await get(`/inspections/${inspectionId}/water`, kavya, 404);
      await get(`/inspections/${inspectionId}/water`, outsider, 404);
    });

    it('records a value and a picture, with no pass or fail and no effect on the rating', async () => {
      const before = (await get<ChecklistProgress>(`/inspections/${inspectionId}/checklist`, arjun)).overallRating;
      let result = await put<WaterQuality>(`/inspections/${inspectionId}/water/ph`, arjun, { value: 7.2 });
      expect(result.readings[0]).toMatchObject({ parameter: 'PH', value: 7.2 });
      result = await put<WaterQuality>(`/inspections/${inspectionId}/water/tds`, arjun, { value: 412 });
      expect(result.readings[1]!.value).toBe(412);
      expect(Object.keys(result.readings[0]!).sort()).toEqual(['image', 'label', 'parameter', 'unit', 'updatedAt', 'value']);

      result = (await upload('put', `/inspections/${inspectionId}/water/ph/image`, arjun, PNG).expect(200)).body as WaterQuality;
      expect(result.readings[0]!.image).toMatchObject({ contentType: 'image/png', sizeBytes: PNG.length });
      for (const viewer of [arjun, admin, owner]) {
        const response = await binary(`/inspections/${inspectionId}/water/ph/image`, viewer).expect(200);
        expect(Buffer.compare(response.body as Buffer, PNG)).toBe(0);
      }
      await binary(`/inspections/${inspectionId}/water/ph/image`, kavya).expect(404);
      await binary(`/inspections/${inspectionId}/water/tds/image`, arjun).expect(404);

      expect((await get<ChecklistProgress>(`/inspections/${inspectionId}/checklist`, arjun)).overallRating).toBe(before);
    });

    it('replaces and removes a picture without leaving files behind, and clears a value', async () => {
      await upload('put', `/inspections/${inspectionId}/water/tds/image`, arjun, PNG).expect(200);
      await upload('put', `/inspections/${inspectionId}/water/tds/image`, arjun, JPEG).expect(200);
      expect(await storedFiles()).toHaveLength(1);
      const removed = (await t.http().delete(`${API}/inspections/${inspectionId}/water/tds/image`).set(arjun).expect(200)).body as WaterQuality;
      expect(removed.readings[1]!.image).toBeNull();
      expect(await storedFiles()).toHaveLength(0);

      await put(`/inspections/${inspectionId}/water/tds`, arjun, { value: 300 });
      expect((await put<WaterQuality>(`/inspections/${inspectionId}/water/tds`, arjun, { value: null })).readings[1]!.value).toBeNull();
    });

    it('refuses impossible values, unknown readings, other people and files that are not images', async () => {
      const path = `/inspections/${inspectionId}/water`;
      expect((await put<ApiErrorBody>(`${path}/ph`, arjun, { value: 15 }, 422)).details?.[0]?.message).toBe('pH is a number from 0 to 14');
      await put(`${path}/tds`, arjun, { value: -1 }, 422);
      await put(`${path}/tds`, arjun, { value: 'high' }, 422);
      await put(`${path}/turbidity`, arjun, { value: 1 }, 404);
      await put(`${path}/tds`, kavya, { value: 1 }, 404);
      await put(`${path}/tds`, admin, { value: 1 }, 403);
      await upload('put', `${path}/tds/image`, arjun, Buffer.from('<html></html>')).expect(422);
      await upload('put', `${path}/tds/image`, admin, PNG).expect(403);
    });

    it('is closed once the inspection is submitted, and still readable', async () => {
      await put(`/inspections/${inspectionId}/water/ph`, arjun, { value: 6.9 });
      for (const item of (await get<ChecklistProgress>(`/inspections/${inspectionId}/checklist`, arjun)).spaces) await answerRest(item.id, arjun);
      await post(`/inspections/${inspectionId}/submit`, arjun, undefined);
      expect((await put<ApiErrorBody>(`/inspections/${inspectionId}/water/ph`, arjun, { value: 7 }, 409)).message).toBe('This inspection is not open for changes.');
      const after = await get<WaterQuality>(`/inspections/${inspectionId}/water`, admin);
      expect(after.readings[0]!.value).toBe(6.9);
      expect((await get<WaterQuality>(`/inspections/${inspectionId}/water`, arjun)).editable).toBe(false);
    });
  });

  // -------------------------------------------------------------------------
  describe('AI suggestions', () => {
    let photo: PhotoView;
    let question: QuestionView;

    beforeEach(async () => {
      question = questions.find((item) => item.levels.length >= 2)!;
      photo = (await upload('post', `/inspection-spaces/${spaceId}/questions/${question.id}/photos`, arjun, JPEG).expect(201)).body as PhotoView;
    });
    const answerOf = async () => allQuestions(await space(spaceId, arjun)).find((item) => item.id === question.id)!;

    it('says whether suggestions are switched on', async () => {
      expect((await get<AppInfo>('/app-info', arjun)).aiSuggestions).toBe(true);
    });

    it('shows the AI the photo and the question, stores a pending suggestion and answers nothing', async () => {
      const ratingBefore = (await space(spaceId, arjun)).rating;
      const suggestion = await post<AiSuggestionView>(`/inspection-photos/${photo.id}/suggestion`, arjun, undefined);
      expect(suggestion).toMatchObject({
        photoId: photo.id, choice: 'DEFECT', defectLevel: 1, label: question.levels[0],
        description: 'A hairline crack runs across one tile.', confidence: 'MEDIUM', imageNote: null, decision: 'PENDING', decidedAt: null,
      });
      expect(vision.calls).toHaveLength(1);
      expect(Buffer.compare(vision.calls[0]!.image, JPEG)).toBe(0);
      expect(vision.calls[0]).toMatchObject({ contentType: 'image/jpeg', spaceName: 'Balcony', question: { text: question.text, levels: question.levels } });

      const shown = await answerOf();
      expect(shown.answer).toBeNull();
      expect(shown.photos[0]!.suggestion).toEqual(suggestion);
      expect((await space(spaceId, arjun)).rating).toBe(ratingBefore);
      // The reviewer sees the suggestion too.
      expect(allQuestions(await space(spaceId, admin)).find((item) => item.id === question.id)!.photos[0]!.suggestion?.id).toBe(suggestion.id);
    });

    it('saves the suggested answer only when the engineer accepts it, and records who decided', async () => {
      const suggestion = await post<AiSuggestionView>(`/inspection-photos/${photo.id}/suggestion`, arjun, undefined);
      const result = await post<AiDecisionResult>(`/ai-suggestions/${suggestion.id}/decision`, arjun, { decision: 'ACCEPTED' });
      expect(result.suggestion).toMatchObject({ decision: 'ACCEPTED' });
      expect(result.suggestion.decidedAt).not.toBeNull();
      expect(result.saved!.answers[0]!.answer).toMatchObject({ choice: 'DEFECT', defectLevel: 1, remarks: 'A hairline crack runs across one tile.' });
      expect(result.saved!.answers[0]!.answer!.score).not.toBeNull();
      expect((await answerOf()).answer).toMatchObject({ choice: 'DEFECT', defectLevel: 1 });

      const row = await t.prisma.aiSuggestion.findUniqueOrThrow({ where: { id: suggestion.id } });
      expect(row).toMatchObject({ decision: 'ACCEPTED', decidedById: ids.arjun, requestedById: ids.arjun, provider: 'fake', model: 'fake-1' });
      expect((await post<ApiErrorBody>(`/ai-suggestions/${suggestion.id}/decision`, arjun, { decision: 'REJECTED' }, 409)).message).toBe('This suggestion has already been decided.');
    });

    it('saves the engineer’s own answer when they edit the suggestion', async () => {
      const suggestion = await post<AiSuggestionView>(`/inspection-photos/${photo.id}/suggestion`, arjun, undefined);
      await post(`/ai-suggestions/${suggestion.id}/decision`, arjun, { decision: 'EDITED' }, 422);
      await post(`/ai-suggestions/${suggestion.id}/decision`, arjun, { decision: 'EDITED', choice: 'DEFECT' }, 422);
      const result = await post<AiDecisionResult>(`/ai-suggestions/${suggestion.id}/decision`, arjun, {
        decision: 'EDITED', choice: 'DEFECT', defectLevel: 2, remarks: 'Two tiles cracked near the door',
      });
      expect(result.suggestion.decision).toBe('EDITED');
      expect((await answerOf()).answer).toMatchObject({ choice: 'DEFECT', defectLevel: 2, remarks: 'Two tiles cracked near the door' });
    });

    it('changes nothing when the engineer rejects the suggestion', async () => {
      await put(`/inspection-spaces/${spaceId}/answers`, arjun, { answers: [{ questionId: question.id, choice: 'SATISFACTORY' }] });
      const suggestion = await post<AiSuggestionView>(`/inspection-photos/${photo.id}/suggestion`, arjun, undefined);
      const result = await post<AiDecisionResult>(`/ai-suggestions/${suggestion.id}/decision`, arjun, { decision: 'REJECTED' });
      expect(result).toMatchObject({ suggestion: { decision: 'REJECTED' }, saved: null });
      expect((await answerOf()).answer).toMatchObject({ choice: 'SATISFACTORY', remarks: null });
    });

    it('has nothing to accept when the AI could not tell', async () => {
      vision.next = { choice: null, defectLevel: null, description: 'The photo shows a ceiling, not the floor.', confidence: 'LOW', imageNote: 'The photo does not show what the question asks about.', model: 'fake-1' };
      const suggestion = await post<AiSuggestionView>(`/inspection-photos/${photo.id}/suggestion`, arjun, undefined);
      expect(suggestion).toMatchObject({ choice: null, label: 'Could not tell from this photo', imageNote: 'The photo does not show what the question asks about.' });
      await post(`/ai-suggestions/${suggestion.id}/decision`, arjun, { decision: 'ACCEPTED' }, 409);
      expect((await answerOf()).answer).toBeNull();
    });

    it('is only for the assigned engineer, and stops after three tries on one photo', async () => {
      await post(`/inspection-photos/${photo.id}/suggestion`, kavya, undefined, 404);
      await post(`/inspection-photos/${photo.id}/suggestion`, admin, undefined, 403);
      await post(`/inspection-photos/${photo.id}/suggestion`, owner, undefined, 403);
      const first = await post<AiSuggestionView>(`/inspection-photos/${photo.id}/suggestion`, arjun, undefined);
      await post(`/ai-suggestions/${first.id}/decision`, kavya, { decision: 'ACCEPTED' }, 404);
      await post(`/ai-suggestions/${first.id}/decision`, admin, { decision: 'ACCEPTED' }, 403);
      await post(`/inspection-photos/${photo.id}/suggestion`, arjun, undefined);
      await post(`/inspection-photos/${photo.id}/suggestion`, arjun, undefined);
      expect((await post<ApiErrorBody>(`/inspection-photos/${photo.id}/suggestion`, arjun, undefined, 409)).message).toContain('already been checked 3 times');
      expect(vision.calls).toHaveLength(3);
    });

    it('reports a provider failure as temporary and stores nothing', async () => {
      vision.next = AppException.unavailable('The AI service is busy. Try again in a moment.');
      const error = await post<ApiErrorBody>(`/inspection-photos/${photo.id}/suggestion`, arjun, undefined, 503);
      expect(error).toMatchObject({ code: 'SERVICE_UNAVAILABLE', message: 'The AI service is busy. Try again in a moment.' });
      expect(await t.prisma.aiSuggestion.count()).toBe(0);
    });

    it('cannot change an answer after the inspection is submitted', async () => {
      const suggestion = await post<AiSuggestionView>(`/inspection-photos/${photo.id}/suggestion`, arjun, undefined);
      for (const item of (await get<ChecklistProgress>(`/inspections/${inspectionId}/checklist`, arjun)).spaces) await answerRest(item.id, arjun);
      await post(`/inspections/${inspectionId}/submit`, arjun, undefined);
      await post(`/ai-suggestions/${suggestion.id}/decision`, arjun, { decision: 'ACCEPTED' }, 409);
      await post(`/inspection-photos/${photo.id}/suggestion`, arjun, undefined, 409);
      expect((await answerOf()).answer).toMatchObject({ choice: 'SATISFACTORY' });
    });
  });

  // -------------------------------------------------------------------------
  describe('re-inspection', () => {
    let crack: QuestionView;
    let stain: QuestionView;
    let fine: QuestionView;
    let crackPhoto: PhotoView;

    /** Arjun records two defects (one with a photo), answers the rest, submits; the admin approves. */
    async function complete(): Promise<void> {
      [crack, stain, fine] = questions.filter((item) => item.levels.length >= 2) as [QuestionView, QuestionView, QuestionView];
      await put(`/inspection-spaces/${spaceId}/answers`, arjun, {
        answers: [
          { questionId: crack.id, choice: 'DEFECT', defectLevel: 2, remarks: 'Crack by the door' },
          { questionId: stain.id, choice: 'OTHERS', remarks: 'Damp stain on the wall' },
        ],
      });
      crackPhoto = (await upload('post', `/inspection-spaces/${spaceId}/questions/${crack.id}/photos`, arjun, JPEG).expect(201)).body as PhotoView;
      for (const item of (await get<ChecklistProgress>(`/inspections/${inspectionId}/checklist`, arjun)).spaces) await answerRest(item.id, arjun);
      await post(`/inspections/${inspectionId}/submit`, arjun, undefined);
      await post(`/inspections/${inspectionId}/approve`, admin, undefined);
    }
    const detail = (id: string, as: Header) => get<InspectionDetail>(`/inspections/${id}`, as);
    const request = (id: string, as: Header, status = 201) =>
      post<InspectionDetail>(`/inspections/${id}/reinspection`, as, { note: 'Builder reports the balcony defects are fixed' }, status);

    it('can be requested only on a completed inspection, by the office that manages it', async () => {
      expect((await request(inspectionId, admin, 409) as unknown as ApiErrorBody).message).toBe('A re-inspection can be requested once the inspection is completed.');
      expect((await detail(inspectionId, admin)).permissions.requestReinspection).toBe(false);
      await complete();
      expect((await detail(inspectionId, admin)).permissions.requestReinspection).toBe(true);
      await request(inspectionId, arjun, 403);
      await request(inspectionId, outsider, 404);
      await post(`/inspections/${inspectionId}/reinspection`, admin, { note: 'no' }, 422);
    });

    it('creates a linked inspection and marks the first one, which cannot then be cancelled or asked again', async () => {
      await complete();
      const again = await request(inspectionId, admin);
      expect(again).toMatchObject({
        code: 'B2B-000001-R1', kind: 'REINSPECTION', status: 'NOT_ASSIGNED', source: 'B2B',
        requestNote: 'Builder reports the balcony defects are fixed',
        previousInspection: { id: inspectionId, code: 'B2B-000001', status: 'REINSPECTION_REQUIRED' },
        nextInspection: null,
      });
      expect(again.b2b?.unitNumber).toBe('101');
      expect(again.permissions).toMatchObject({ assign: true, cancel: true, requestReinspection: false });

      const first = await detail(inspectionId, admin);
      expect(first).toMatchObject({ status: 'REINSPECTION_REQUIRED', nextInspection: { id: again.id, code: 'B2B-000001-R1' } });
      expect(first.overallRating).not.toBeNull();
      expect(first.permissions).toMatchObject({ cancel: false, requestReinspection: false, assign: false });
      await post(`/inspections/${inspectionId}/cancel`, admin, undefined, 409);
      expect((await request(inspectionId, admin, 409) as unknown as ApiErrorBody).message).toBe('A re-inspection has already been requested for this inspection.');
    });

    describe('carried out by another engineer', () => {
      let againId: string;
      let againSpaceId: string;

      beforeEach(async () => {
        await complete();
        againId = (await request(inspectionId, admin)).id;
        await post('/inspections/assign', admin, { inspectionIds: [againId], engineerId: ids.kavya });
        const started = await post<ChecklistProgress>(`/inspections/${againId}/start`, kavya, {});
        againSpaceId = started.spaces.find((item) => item.name === 'Balcony')!.id;
      });

      it('starts as a copy of the first inspection, with the same spaces, answers and rating', async () => {
        const first = await get<ChecklistProgress>(`/inspections/${inspectionId}/checklist`, admin);
        const again = await get<ChecklistProgress>(`/inspections/${againId}/checklist`, kavya);
        expect(again).toMatchObject({
          kind: 'REINSPECTION', status: 'IN_PROGRESS',
          previous: { id: inspectionId, code: 'B2B-000001', spaceCount: 2, defectCount: 2 },
          questionCount: first.questionCount, answeredCount: first.questionCount, overallRating: first.overallRating,
          permissions: { edit: true, editSpaces: false, submit: true },
        });
        expect(again.spaces.map((item) => [item.name, item.rating, item.defectCount])).toEqual(first.spaces.map((item) => [item.name, item.rating, item.defectCount]));
        expect(again.checklist).toEqual(first.checklist);
        expect(first.kind).toBe('INITIAL');

        // The same spaces are kept so the two can be compared.
        await post(`/inspections/${againId}/spaces`, kavya, { name: 'Store', templateKey: 'BEDROOM' }, 409);
        await put(`/inspection-spaces/${againSpaceId}`, kavya, { name: 'Terrace' }, 409);
        await t.http().delete(`${API}/inspection-spaces/${againSpaceId}`).set(kavya).expect(409);
      });

      it('shows what was recorded last time on each earlier defect, with its photos', async () => {
        const balcony = await space(againSpaceId, kavya);
        expect(balcony.recheckCount).toBe(2);
        const byId = new Map(allQuestions(balcony).map((item) => [item.id, item]));
        expect(byId.get(crack.id)!.previous).toMatchObject({ choice: 'DEFECT', defectLevel: 2, label: crack.levels[1], remarks: 'Crack by the door' });
        expect(byId.get(crack.id)!.previous!.photos.map((item) => item.id)).toEqual([crackPhoto.id]);
        expect(byId.get(stain.id)!.previous).toMatchObject({ choice: 'OTHERS', label: 'Others', remarks: 'Damp stain on the wall', photos: [] });
        expect(byId.get(fine.id)!.previous).toBeNull();
        expect(byId.get(crack.id)!.answer).toMatchObject({ choice: 'DEFECT', defectLevel: 2, remarks: 'Crack by the door' });
        expect(byId.get(crack.id)!.photos).toEqual([]);

        // Kavya was never assigned to the first inspection, but sees its photos through the re-inspection.
        const response = await binary(`/inspection-photos/${crackPhoto.id}`, kavya).expect(200);
        expect(Buffer.compare(response.body as Buffer, JPEG)).toBe(0);
        await get(`/inspections/${inspectionId}`, kavya, 404);
        // In the first inspection there is nothing "previous".
        expect((await space(spaceId, admin)).recheckCount).toBe(0);
      });

      it('compares the two and leaves the first inspection untouched', async () => {
        const firstBefore = await space(spaceId, admin);
        await put(`/inspection-spaces/${againSpaceId}/answers`, kavya, {
          answers: [
            { questionId: crack.id, choice: 'SATISFACTORY', remarks: 'Tile replaced' },
            { questionId: fine.id, choice: 'DEFECT', defectLevel: 1, remarks: 'New chip on the edge' },
          ],
        });
        const comparison = await get<ReinspectionComparison>(`/inspections/${againId}/comparison`, admin);
        expect(comparison.totals).toEqual({ previousDefects: 2, resolved: 1, open: 1, changed: 0, added: 1 });
        expect(comparison.previous).toMatchObject({ id: inspectionId, code: 'B2B-000001' });
        const balcony = comparison.spaces.find((item) => item.name === 'Balcony')!;
        const outcomes = new Map(balcony.items.map((item) => [item.questionId, item]));
        expect(outcomes.get(crack.id)).toMatchObject({ outcome: 'RESOLVED', previous: { label: crack.levels[1], remarks: 'Crack by the door' }, current: { label: 'Satisfactory', remarks: 'Tile replaced' } });
        expect(outcomes.get(stain.id)).toMatchObject({ outcome: 'OPEN' });
        expect(outcomes.get(fine.id)).toMatchObject({ outcome: 'NEW', previous: null, current: { label: fine.levels[0] } });
        expect(comparison.spaces.find((item) => item.name === 'Bedroom')!.items).toEqual([]);
        expect(balcony.previousRating).toBe(firstBefore.rating);
        expect(balcony.rating).not.toBe(firstBefore.rating);

        expect(await space(spaceId, admin)).toEqual(firstBefore);
        await get(`/inspections/${againId}/comparison`, kavya);
        await get(`/inspections/${againId}/comparison`, arjun, 404);
        await get(`/inspections/${inspectionId}/comparison`, admin, 409);

        // A changed defect level counts as changed, not as fixed.
        await put(`/inspection-spaces/${againSpaceId}/answers`, kavya, { answers: [{ questionId: stain.id, choice: 'DEFECT', defectLevel: 1 }] });
        expect((await get<ReinspectionComparison>(`/inspections/${againId}/comparison`, admin)).totals).toMatchObject({ open: 0, changed: 1 });
      });

      it('closes the request when it is approved, and the next request goes on the latest inspection', async () => {
        await put(`/inspection-spaces/${againSpaceId}/answers`, kavya, { answers: [{ questionId: crack.id, choice: 'SATISFACTORY' }] });
        await post(`/inspections/${againId}/submit`, kavya, undefined);
        expect((await detail(inspectionId, admin)).status).toBe('REINSPECTION_REQUIRED');
        await post(`/inspections/${againId}/approve`, admin, undefined);

        const first = await detail(inspectionId, admin);
        const again = await detail(againId, admin);
        expect(first).toMatchObject({ status: 'COMPLETED', permissions: { requestReinspection: false } });
        expect(again).toMatchObject({ status: 'COMPLETED', permissions: { requestReinspection: true } });
        expect(again.overallRating).toBeGreaterThan(first.overallRating!);
        expect((await request(inspectionId, admin, 409) as unknown as ApiErrorBody).message).toBe('This home was inspected again as B2B-000001-R1. Request the re-inspection there.');
        expect((await request(againId, admin)).code).toBe('B2B-000001-R2');
        expect((await detail(againId, admin)).status).toBe('REINSPECTION_REQUIRED');
      });

      it('withdraws the request when the re-inspection is cancelled', async () => {
        const cancelled = await post<InspectionDetail>(`/inspections/${againId}/cancel`, admin, undefined);
        expect(cancelled).toMatchObject({ status: 'CANCELLED', permissions: { restore: false } });
        expect(await detail(inspectionId, admin)).toMatchObject({ status: 'COMPLETED', nextInspection: null, permissions: { requestReinspection: true } });
        expect((await post<ApiErrorBody>(`/inspections/${againId}/restore`, admin, undefined, 409)).message).toBe('A cancelled re-inspection cannot be restored. Request a new re-inspection instead.');
        expect((await request(inspectionId, admin)).code).toBe('B2B-000001-R2');
      });
    });

    it('works for a B2C booking without touching the booking', async () => {
      const booked = await post<InspectionDetail>('/b2c/bookings', owner, {
        customerName: 'Priya Nair', customerPhone: '9845012345', address: '12 Main Road, Indiranagar', state: 'Karnataka', city: 'Bengaluru',
        pinCode: '560038', propertyType: 'BHK_2', sizeSqft: 1150, inspectionDate: '2099-01-22', inspectionTime: '10:30', assignedAdminId: ids.admin,
      }, 201);
      const b2cId = booked.id;
      const booking = { id: booked.b2c!.bookingId };
      await post('/inspections/assign', admin, { inspectionIds: [b2cId], engineerId: ids.arjun });
      const started = await post<ChecklistProgress>(`/inspections/${b2cId}/start`, arjun, { spaces: [{ name: 'Balcony', templateKey: 'EXTERNAL' }] });
      await answerRest(started.spaces[0]!.id, arjun);
      await post(`/inspections/${b2cId}/submit`, arjun, undefined);
      await post(`/inspections/${b2cId}/approve`, admin, undefined);

      const again = await request(b2cId, admin);
      expect(again).toMatchObject({ code: 'B2C01-R1', source: 'B2C', kind: 'REINSPECTION', permissions: { edit: false } });
      // Scheduling the re-inspection leaves the booking's own date alone.
      await post('/inspections/assign', admin, { inspectionIds: [again.id], engineerId: ids.kavya, date: '2099-03-01', time: '09:00' });
      expect(await get<BookingDetail>(`/b2c/bookings/${booking.id}`, admin)).toMatchObject({ inspectionDate: '2099-01-22', inspectionTime: '10:30' });
      await post(`/inspections/${again.id}/cancel`, admin, undefined);
      expect(await get<BookingDetail>(`/b2c/bookings/${booking.id}`, admin)).toMatchObject({ status: 'ACTIVE' });
      expect((await detail(b2cId, admin)).status).toBe('COMPLETED');
    });
  });
});

describe('AI suggestions without a provider', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await createTestApp();
    await resetDatabase(t.prisma);
  });
  afterAll(async () => {
    await t.close();
  });

  it('are switched off: the app says so and a request is refused', async () => {
    const roles = await createRoles(t.prisma);
    await createUser(t.prisma, roles.ENGINEER, { name: 'Arjun Rao', email: 'arjun@example.com' });
    const arjun = await authHeader(t, 'arjun@example.com', TEST_PASSWORD);
    expect(((await t.http().get(`${API}/app-info`).set(arjun).expect(200)).body as AppInfo).aiSuggestions).toBe(false);
    const error = (await t.http().post(`${API}/inspection-photos/6b0e2e62-58a5-4c53-9a43-3f2f1c1f7a10/suggestion`).set(arjun).expect(409)).body as ApiErrorBody;
    expect(error.message).toBe('AI suggestions are not set up.');
  });
});
