import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type {
  ApiErrorBody,
  ChecklistInfo,
  ChecklistProgress,
  InspectionDetail,
  InspectionListItem,
  Paginated,
  ProjectDetail,
  SaveAnswersResult,
  SpaceDetail,
  SuperAdminDashboard,
} from '@hi/contracts';
import { API, authHeader, createTestApp, ensureChecklist, resetDatabase, type TestApp } from './helpers/app.js';
import { createRoles, createUser, TEST_PASSWORD } from './helpers/fixtures.js';

interface ExcelSheet {
  sheet: string;
  templateKey: string;
  answers: string[];
  scores: Array<number | null>;
  maxScores: Array<number | null>;
  sheetActual: number;
  sheetMax: number;
  sheetRating: number;
}
const excel = JSON.parse(
  readFileSync(join(import.meta.dirname, '..', 'src', 'modules', 'scoring', 'excel-cases.json'), 'utf8'),
) as { sheets: ExcelSheet[] };

type Header = { Authorization: string };

describe('Carrying out an inspection', () => {
  let t: TestApp;
  let owner: Header;
  let admin: Header;
  let arjun: Header;
  let kavya: Header;
  let ids: { admin: string; arjun: string; kavya: string };
  let inspectionId: string;

  const get = async <T>(path: string, as: Header) => (await t.http().get(`${API}${path}`).set(as).expect(200)).body as T;
  const progress = (as: Header = arjun) => get<ChecklistProgress>(`/inspections/${inspectionId}/checklist`, as);
  const start = (as: Header = arjun, body: Record<string, unknown> = {}) =>
    t.http().post(`${API}/inspections/${inspectionId}/start`).set(as).send(body);
  const save = (spaceId: string, answers: Array<Record<string, unknown>>, as: Header = arjun) =>
    t.http().put(`${API}/inspection-spaces/${spaceId}/answers`).set(as).send({ answers });
  const space = (spaceId: string, as: Header = arjun) => get<SpaceDetail>(`/inspection-spaces/${spaceId}`, as);
  const questionsOf = (detail: SpaceDetail) => detail.parameters.flatMap((parameter) => parameter.questions);

  /** Turns a row of the spreadsheet cases into the request the app accepts. */
  const fromExcel = (code: string, questionId: string) =>
    code === ''
      ? null
      : code === 'S'
        ? { questionId, choice: 'SATISFACTORY' }
        : code === 'O'
          ? { questionId, choice: 'OTHERS' }
          : code === 'N'
            ? { questionId, choice: 'NOT_APPLICABLE' }
            : { questionId, choice: 'DEFECT', defectLevel: Number(code) };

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
    [owner, admin, arjun, kavya] = await Promise.all(
      ['anita', 'vikram', 'arjun', 'kavya'].map((name) => authHeader(t, `${name}@example.com`, TEST_PASSWORD)),
    ) as [Header, Header, Header, Header];

    const project = (
      await t
        .http()
        .post(`${API}/b2b/projects`)
        .set(owner)
        .send({
          name: 'Green Meadows',
          type: 'APARTMENT',
          address: '14 Lake View Road, Whitefield',
          pinCode: '560066',
          city: 'Bengaluru',
          state: 'Karnataka',
          towers: [{ name: 'Tower A', floors: 1, unitsPerFloor: 2 }],
          adminIds: [ids.admin],
          engineerIds: [ids.arjun, ids.kavya],
        })
        .expect(201)
    ).body as ProjectDetail;
    const rows = (await get<Paginated<InspectionListItem>>(`/inspections?projectId=${project.id}`, owner)).data;
    inspectionId = rows[0]!.id;
    await t.http().post(`${API}/inspections/assign`).set(owner).send({ inspectionIds: [inspectionId], engineerId: ids.arjun }).expect(200);
  });

  it('offers the workbook’s five checklists and nine default spaces', async () => {
    const info = await get<ChecklistInfo>('/checklists/current', arjun);
    expect(info.versionNo).toBe(1);
    expect(info.templates).toEqual([
      { key: 'BEDROOM', name: 'Bedroom', questionCount: 219 },
      { key: 'BATHROOM', name: 'Bathroom', questionCount: 207 },
      { key: 'KITCHEN', name: 'Kitchen', questionCount: 241 },
      { key: 'COMMON_AREA', name: 'Common area', questionCount: 224 },
      { key: 'EXTERNAL', name: 'External', questionCount: 153 },
    ]);
    expect(info.defaultSpaces.map((item) => item.name)).toEqual([
      'Bedroom 1', 'Bedroom 2', 'Bedroom 3', 'Bathroom 1', 'Bathroom 2', 'Kitchen',
      'Common Area (Living)', 'Common Area (Utility)', 'External (Utility)',
    ]);
  });

  describe('starting', () => {
    it('lets only the assigned engineer start, once', async () => {
      expect((await progress()).permissions).toEqual({ start: true, edit: false, editSpaces: false, submit: false, review: false });
      await start(kavya).expect(404);
      await start(admin).expect(403);
      await start(owner).expect(403);

      const started = (await start().expect(200)).body as ChecklistProgress;
      expect(started.status).toBe('IN_PROGRESS');
      expect(started.checklist).toEqual({ versionNo: 1, name: 'Home Inspection Scoring Algorithm - 5 Star Rating' });
      expect(started.spaces).toHaveLength(9);
      expect(started.questionCount).toBe(1913);
      expect(started.answeredCount).toBe(0);
      // A blank space holds its full maximum and no score, exactly like a blank sheet.
      expect(started.spaces[0]).toMatchObject({ name: 'Bedroom 1', templateKey: 'BEDROOM', questionCount: 219, answeredCount: 0, actualScore: 0, rating: 0 });
      expect(started.spaces[0]!.maxScore).toBeGreaterThan(100);
      expect(started.overallRating).toBe(0);
      expect(started.permissions).toEqual({ start: false, edit: true, editSpaces: true, submit: false, review: false });

      await start().expect(409);
      const detail = await get<InspectionDetail>(`/inspections/${inspectionId}`, owner);
      expect(detail.status).toBe('IN_PROGRESS');
      expect(detail.startedAt).not.toBeNull();
      // Once work has started the engineer is fixed.
      await t.http().post(`${API}/inspections/assign`).set(owner).send({ inspectionIds: [inspectionId], engineerId: ids.kavya }).expect(409);
    });

    it('starts with the spaces the engineer chooses', async () => {
      const chosen = [
        { name: 'Master bedroom', templateKey: 'BEDROOM' },
        { name: 'Store room', templateKey: 'BEDROOM' },
        { name: 'Balcony', templateKey: 'EXTERNAL' },
      ];
      const started = (await start(arjun, { spaces: chosen }).expect(200)).body as ChecklistProgress;
      expect(started.spaces.map((item) => [item.name, item.questionCount])).toEqual([
        ['Master bedroom', 219], ['Store room', 219], ['Balcony', 153],
      ]);
    });

    it('refuses an unknown checklist, duplicate names and an empty list', async () => {
      await start(arjun, { spaces: [{ name: 'Garage', templateKey: 'GARAGE' }] }).expect(422);
      await start(arjun, { spaces: [{ name: 'Bedroom', templateKey: 'BEDROOM' }, { name: 'bedroom', templateKey: 'BEDROOM' }] }).expect(422);
      await start(arjun, { spaces: [] }).expect(422);
      expect((await progress()).status).toBe('ASSIGNED');
    });
  });

  describe('answering', () => {
    let bedroom: SpaceDetail;
    beforeEach(async () => {
      const started = (await start().expect(200)).body as ChecklistProgress;
      bedroom = await space(started.spaces[0]!.id);
    });

    it('scores each answer on the server by the workbook’s rule', async () => {
      const questions = questionsOf(bedroom);
      const significant4 = questions.find((q) => q.severity === 'SIGNIFICANT' && q.levels.length === 4)!;
      const moderate3 = questions.find((q) => q.severity === 'MODERATE' && q.levels.length === 3)!;
      const aesthetic = questions.find((q) => q.severity === 'AESTHETIC')!;
      const other = questions.find((q) => q.severity === 'SIGNIFICANT' && q.id !== significant4.id)!;

      const result = (
        await save(bedroom.id, [
          // A score sent by a client is ignored.
          { questionId: significant4.id, choice: 'DEFECT', defectLevel: 1, remarks: ' Hollow near the door ', score: 99, maxScore: 99 },
          { questionId: moderate3.id, choice: 'DEFECT', defectLevel: 3 },
          { questionId: aesthetic.id, choice: 'OTHERS' },
          { questionId: other.id, choice: 'NOT_APPLICABLE' },
        ]).expect(200)
      ).body as SaveAnswersResult;

      expect(result.answers.map((item) => item.answer)).toEqual([
        { questionId: significant4.id, choice: 'DEFECT', defectLevel: 1, remarks: 'Hollow near the door', score: 0.375, maxScore: 1 },
        { questionId: moderate3.id, choice: 'DEFECT', defectLevel: 3, remarks: null, score: 0, maxScore: 0.5 },
        { questionId: aesthetic.id, choice: 'OTHERS', defectLevel: null, remarks: null, score: 0.15, maxScore: 0.3 },
        { questionId: other.id, choice: 'NOT_APPLICABLE', defectLevel: null, remarks: null, score: null, maxScore: null },
      ]);
      // Not applicable leaves the maximum: one Significant question fewer than a blank space.
      expect(result.space).toMatchObject({ answeredCount: 4, defectCount: 3, actualScore: 0.525, maxScore: bedroom.maxScore - 1 });
      expect(result.space.rating).toBeCloseTo((0.525 / (bedroom.maxScore - 1)) * 5, 6);

      // Changing an answer without sending remarks keeps them; clearing removes the answer.
      const changed = (
        await save(bedroom.id, [
          { questionId: significant4.id, choice: 'SATISFACTORY' },
          { questionId: aesthetic.id, choice: null },
        ]).expect(200)
      ).body as SaveAnswersResult;
      expect(changed.answers[0]!.answer).toMatchObject({ choice: 'SATISFACTORY', remarks: 'Hollow near the door', score: 1 });
      expect(changed.answers[1]!.answer).toBeNull();
      expect(changed.space).toMatchObject({ answeredCount: 3, defectCount: 1, actualScore: 1 });
    });

    it('refuses answers that do not fit the question', async () => {
      const questions = questionsOf(bedroom);
      const oneLevel = questions.find((q) => q.levels.length === 1)!;
      const bathroom = await space((await progress()).spaces[3]!.id);
      const foreign = questionsOf(bathroom).find((q) => !questions.some((mine) => mine.id === q.id))!;

      const tooHigh = await save(bedroom.id, [{ questionId: oneLevel.id, choice: 'DEFECT', defectLevel: 2 }]).expect(422);
      expect((tooHigh.body as ApiErrorBody).details![0]).toEqual({ path: 'answers.0.defectLevel', message: 'This question has 1 defect level' });
      await save(bedroom.id, [{ questionId: oneLevel.id, choice: 'DEFECT' }]).expect(422);
      await save(bedroom.id, [{ questionId: oneLevel.id, choice: 'SATISFACTORY', defectLevel: 1 }]).expect(422);
      await save(bedroom.id, [{ questionId: oneLevel.id, choice: 'FINE' }]).expect(422);
      await save(bedroom.id, [{ questionId: foreign.id, choice: 'SATISFACTORY' }]).expect(422);
      await save(bedroom.id, [{ questionId: oneLevel.id, choice: 'SATISFACTORY' }, { questionId: oneLevel.id, choice: 'OTHERS' }]).expect(422);
      await save(bedroom.id, []).expect(422);
      expect((await space(bedroom.id)).answeredCount).toBe(0);
    });

    it('keeps one engineer’s inspection closed to everyone else’s edits', async () => {
      const [question] = questionsOf(bedroom);
      const body = [{ questionId: question!.id, choice: 'SATISFACTORY' }];
      await save(bedroom.id, body, kavya).expect(404);
      await t.http().get(`${API}/inspection-spaces/${bedroom.id}`).set(kavya).expect(404);
      await t.http().get(`${API}/inspections/${inspectionId}/checklist`).set(kavya).expect(404);
      await save(bedroom.id, body, admin).expect(403);
      await save(bedroom.id, body, owner).expect(403);
      await t.http().post(`${API}/inspections/${inspectionId}/submit`).set(admin).expect(403);

      // The managing Admin and the Super Admin can read; an Admin who is not on the project cannot.
      expect((await space(bedroom.id, admin)).editable).toBe(false);
      const outsider = await authHeader(t, 'meera@example.com', TEST_PASSWORD);
      await t.http().get(`${API}/inspection-spaces/${bedroom.id}`).set(outsider).expect(404);
      await t.http().post(`${API}/inspections/${inspectionId}/approve`).set(outsider).expect(404);
    });

    it('adds, renames and removes spaces, and recalculates the property rating', async () => {
      const [question] = questionsOf(bedroom);
      await save(bedroom.id, [{ questionId: question!.id, choice: 'SATISFACTORY' }]).expect(200);

      const added = (
        await t.http().post(`${API}/inspections/${inspectionId}/spaces`).set(arjun).send({ name: 'Balcony', templateKey: 'EXTERNAL' }).expect(201)
      ).body as ChecklistProgress;
      expect(added.spaces).toHaveLength(10);
      expect(added.spaces[9]).toMatchObject({ name: 'Balcony', questionCount: 153, rating: 0 });
      await t.http().post(`${API}/inspections/${inspectionId}/spaces`).set(arjun).send({ name: 'balcony', templateKey: 'EXTERNAL' }).expect(409);
      await t.http().post(`${API}/inspections/${inspectionId}/spaces`).set(arjun).send({ name: 'Garage', templateKey: 'NOPE' }).expect(422);

      const balconyId = added.spaces[9]!.id;
      const renamed = (await t.http().put(`${API}/inspection-spaces/${balconyId}`).set(arjun).send({ name: 'Front balcony' }).expect(200)).body as ChecklistProgress;
      expect(renamed.spaces[9]!.name).toBe('Front balcony');
      await t.http().put(`${API}/inspection-spaces/${balconyId}`).set(arjun).send({ name: 'Kitchen' }).expect(409);

      // Ten spaces, one of them with a small rating: the overall is their plain average.
      const firstRating = (await progress()).spaces[0]!.rating!;
      expect(renamed.overallRating).toBeCloseTo(firstRating / 10, 3);
      const afterRemoval = (await t.http().delete(`${API}/inspection-spaces/${balconyId}`).set(arjun).expect(200)).body as ChecklistProgress;
      expect(afterRemoval.spaces).toHaveLength(9);
      expect(afterRemoval.overallRating).toBeCloseTo(firstRating / 9, 3);
      await t.http().delete(`${API}/inspection-spaces/${balconyId}`).set(kavya).expect(404);
    });
  });

  it('reproduces the spreadsheet’s ratings for all nine sheets, then goes through review', async () => {
    const started = (await start().expect(200)).body as ChecklistProgress;
    const blanks: Array<{ spaceId: string; questionId: string }> = [];
    const expectedRatings: number[] = [];

    for (const [index, sheet] of excel.sheets.entries()) {
      const summary = started.spaces[index]!;
      expect(summary.templateKey).toBe(sheet.templateKey);
      const questions = questionsOf(await space(summary.id));
      expect(questions).toHaveLength(sheet.answers.length);

      const answers = sheet.answers.flatMap((code, row) => {
        const answer = fromExcel(code, questions[row]!.id);
        if (!answer) blanks.push({ spaceId: summary.id, questionId: questions[row]!.id });
        return answer ? [answer] : [];
      });
      let result: SaveAnswersResult | undefined;
      for (let from = 0; from < answers.length; from += 300) {
        result = (await save(summary.id, answers.slice(from, from + 300)).expect(200)).body as SaveAnswersResult;
      }

      // The workbook's External sheet leaves its last question out of its totals; the app counts all 153.
      const actual = sheet.scores.reduce<number>((sum, value) => sum + (value ?? 0), 0);
      const max = sheet.maxScores.reduce<number>((sum, value) => sum + (value ?? 0), 0);
      if (sheet.sheet !== 'External(Utility)') {
        expect(actual).toBeCloseTo(sheet.sheetActual, 8);
        expect(max).toBeCloseTo(sheet.sheetMax, 8);
      }
      expect(result!.space.actualScore).toBeCloseTo(actual, 4);
      expect(result!.space.maxScore).toBeCloseTo(max, 4);
      expect(result!.space.rating).toBeCloseTo((actual / max) * 5, 6);
      if (sheet.sheet !== 'External(Utility)') expect(result!.space.rating).toBeCloseTo(sheet.sheetRating, 6);
      expectedRatings.push((actual / max) * 5);
    }

    const filled = await progress();
    expect(filled.overallRating).toBeCloseTo(expectedRatings.reduce((sum, value) => sum + value, 0) / 9, 3);
    expect(filled.permissions.submit).toBe(false);

    // Submission waits for every question.
    const early = await t.http().post(`${API}/inspections/${inspectionId}/submit`).set(arjun).expect(409);
    expect((early.body as ApiErrorBody).message).toContain(`${blanks.length} questions are not answered yet`);
    expect((early.body as ApiErrorBody).details).toHaveLength(9);

    for (const spaceId of new Set(blanks.map((blank) => blank.spaceId))) {
      await save(spaceId, blanks.filter((blank) => blank.spaceId === spaceId).map(({ questionId }) => ({ questionId, choice: 'NOT_APPLICABLE' }))).expect(200);
    }
    const ready = await progress();
    expect(ready.answeredCount).toBe(1913);
    expect(ready.permissions.submit).toBe(true);

    const submitted = (await t.http().post(`${API}/inspections/${inspectionId}/submit`).set(arjun).expect(200)).body as ChecklistProgress;
    expect(submitted.status).toBe('SUBMITTED');
    expect(submitted.permissions).toEqual({ start: false, edit: false, editSpaces: false, submit: false, review: false });
    expect(await t.prisma.notification.count({ where: { userId: ids.admin, type: 'INSPECTION_SUBMITTED' } })).toBe(1);
    // A submitted inspection is closed to the engineer.
    await save(submitted.spaces[0]!.id, [{ questionId: blanks[0]!.questionId, choice: 'SATISFACTORY' }]).expect(409);
    await t.http().post(`${API}/inspections/${inspectionId}/submit`).set(arjun).expect(409);

    // Review: the engineer cannot approve their own work; the Admin sends it back with a reason.
    await t.http().post(`${API}/inspections/${inspectionId}/approve`).set(arjun).expect(403);
    expect((await progress(admin)).permissions.review).toBe(true);
    await t.http().post(`${API}/inspections/${inspectionId}/return`).set(admin).send({ note: 'no' }).expect(422);
    const returned = (
      await t.http().post(`${API}/inspections/${inspectionId}/return`).set(admin).send({ note: 'Bathroom 2: recheck the door clearance.' }).expect(200)
    ).body as ChecklistProgress;
    expect(returned.status).toBe('IN_PROGRESS');
    expect((await progress()).returnNote).toBe('Bathroom 2: recheck the door clearance.');
    expect(await t.prisma.notification.count({ where: { userId: ids.arjun, type: 'INSPECTION_RETURNED' } })).toBe(1);

    await save(blanks[0]!.spaceId, [{ questionId: blanks[0]!.questionId, choice: 'SATISFACTORY' }]).expect(200);
    await t.http().post(`${API}/inspections/${inspectionId}/submit`).set(arjun).expect(200);
    const approved = (await t.http().post(`${API}/inspections/${inspectionId}/approve`).set(owner).expect(200)).body as ChecklistProgress;
    expect(approved).toMatchObject({ status: 'COMPLETED', reviewedBy: 'Anita Desai', returnNote: null });
    await t.http().post(`${API}/inspections/${inspectionId}/approve`).set(owner).expect(409);
    expect(await t.prisma.notification.count({ where: { userId: ids.arjun, type: 'INSPECTION_COMPLETED' } })).toBe(1);

    // The completed rating reaches the inspection, the engineer's list and the dashboard.
    const detail = await get<InspectionDetail>(`/inspections/${inspectionId}`, arjun);
    expect(detail.status).toBe('COMPLETED');
    expect(detail.completedAt).not.toBeNull();
    expect(detail.overallRating).toBe(approved.overallRating);
    const dashboard = await get<SuperAdminDashboard>('/super-admin/dashboard', owner);
    expect(dashboard.totals.completedInspections).toBe(1);
    expect(dashboard.completedInspections[0]).toMatchObject({ id: inspectionId, overallRating: approved.overallRating });
    expect(dashboard.engineerPerformance.find((row) => row.engineerId === ids.arjun)).toMatchObject({ completed: 1, averageRating: approved.overallRating });
  }, 120_000);
});
