import type { ApiErrorBody, ChecklistProgress, InspectionListItem, Paginated, ProjectDetail, SpaceDetails } from '@hi/contracts';
import { API, authHeader, createTestApp, ensureChecklist, resetDatabase, type TestApp } from './helpers/app.js';
import { createRoles, createUser, TEST_PASSWORD } from './helpers/fixtures.js';

type Header = { Authorization: string };
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('a picture of the room')]);

describe('Space details: pictures, area, dimensions, materials, brands', () => {
  let t: TestApp;
  let owner: Header;
  let admin: Header;
  let arjun: Header;
  let kavya: Header;
  let inspectionId: string;
  let bedroom: string;
  let bathroom: string;
  let kitchen: string;

  const get = async <T>(path: string, as: Header, status = 200) => (await t.http().get(`${API}${path}`).set(as).expect(status)).body as T;
  const put = async <T>(path: string, as: Header, body: object, status = 200) =>
    (await t.http().put(`${API}${path}`).set(as).send(body).expect(status)).body as T;
  const picture = (spaceId: string, as: Header, body: Buffer = PNG) =>
    t.http().post(`${API}/inspection-spaces/${spaceId}/pictures`).set(as).set('Content-Type', 'image/png').send(body);
  const empty = { areas: [], dimensions: {}, materials: {}, brands: {} };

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
    ]);
    [owner, admin, arjun, kavya] = (await Promise.all(
      ['anita', 'vikram', 'arjun', 'kavya'].map((name) => authHeader(t, `${name}@example.com`, TEST_PASSWORD)),
    )) as [Header, Header, Header, Header];
    const project = (
      await t.http().post(`${API}/b2b/projects`).set(owner).send({
        name: 'Green Meadows', type: 'APARTMENT', address: '14 Lake View Road', pinCode: '560066', city: 'Bengaluru', state: 'Karnataka',
        towers: [{ name: 'Tower A', floors: 1, unitsPerFloor: 1 }], adminIds: [adminUser.id], engineerIds: [a.id, k.id],
      }).expect(201)
    ).body as ProjectDetail;
    inspectionId = (await get<Paginated<InspectionListItem>>(`/inspections?projectId=${project.id}`, owner)).data[0]!.id;
    await t.http().post(`${API}/inspections/assign`).set(owner).send({ inspectionIds: [inspectionId], engineerId: a.id }).expect(200);
    const started = (
      await t.http().post(`${API}/inspections/${inspectionId}/start`).set(arjun).send({
        spaces: [{ name: 'Bedroom 1', templateKey: 'BEDROOM' }, { name: 'Bathroom 1', templateKey: 'BATHROOM' }, { name: 'Kitchen', templateKey: 'KITCHEN' }],
      }).expect(200)
    ).body as ChecklistProgress;
    [bedroom, bathroom, kitchen] = started.spaces.map((space) => space.id) as [string, string, string];
  });

  it('starts empty and asks for the brands that fit the kind of space', async () => {
    const details = await get<SpaceDetails>(`/inspection-spaces/${bedroom}/details`, arjun);
    expect(details).toMatchObject({ spaceName: 'Bedroom 1', templateKey: 'BEDROOM', editable: true, pictures: [], areas: [], totalArea: null, dimensions: {}, materials: {}, brands: {} });
    expect(details.brandFields.map((field) => field.label)).toEqual(['Switchboard', 'Fan', 'Light', 'Windows', 'AC']);
    expect((await get<SpaceDetails>(`/inspection-spaces/${bathroom}/details`, arjun)).brandFields.map((field) => field.label)).toEqual([
      'Switchboard', 'WC', 'Faucets', 'Light', 'Exhaust fan', 'Counter top', 'Water heater',
    ]);
    expect((await get<SpaceDetails>(`/inspection-spaces/${kitchen}/details`, arjun)).brandFields.map((field) => field.label)).toEqual([
      'Switchboard', 'Light', 'Water heater', 'Exhaust fan',
    ]);
    expect((await get<SpaceDetails>(`/inspection-spaces/${bedroom}/details`, admin)).editable).toBe(false);
    await get(`/inspection-spaces/${bedroom}/details`, kavya, 404);
  });

  it('saves the area rows and adds them up, and keeps only the fields that exist', async () => {
    const ratingBefore = (await get<ChecklistProgress>(`/inspections/${inspectionId}/checklist`, arjun)).overallRating;
    const saved = await put<SpaceDetails>(`/inspection-spaces/${bathroom}/details`, arjun, {
      areas: [{ length: 1, width: 2.58 }, { length: 4.67, width: 8.67 }],
      dimensions: { doorHeight: ' 6.8 ft ', ceilingHeight: '7.5 ft', wallTileHeight: '7.5 ft', window: '' },
      materials: { flooring: 'Antiskid tiles', wallFinish: 'Ceramic tiles' },
      // A bathroom has no "fan" or "ac" field; "wc" exists only here.
      brands: { switchboard: 'Schneider Electric', wc: 'Grohe', fan: 'Havells', ac: 'Voltas', madeUp: 'x' },
    });
    expect(saved.areas).toEqual([{ length: 1, width: 2.58 }, { length: 4.67, width: 8.67 }]);
    expect(saved.totalArea).toBe(43.07);
    expect(saved.dimensions).toEqual({ doorHeight: '6.8 ft', ceilingHeight: '7.5 ft', wallTileHeight: '7.5 ft' });
    expect(saved.materials).toEqual({ flooring: 'Antiskid tiles', wallFinish: 'Ceramic tiles' });
    expect(saved.brands).toEqual({ switchboard: 'Schneider Electric', wc: 'Grohe' });
    // Seen by the reviewer; the rating is untouched.
    expect((await get<SpaceDetails>(`/inspection-spaces/${bathroom}/details`, admin)).totalArea).toBe(43.07);
    expect((await get<ChecklistProgress>(`/inspections/${inspectionId}/checklist`, arjun)).overallRating).toBe(ratingBefore);
    expect((await put<SpaceDetails>(`/inspection-spaces/${bathroom}/details`, arjun, empty)).totalArea).toBeNull();
  });

  it('refuses impossible lengths, long text and other people', async () => {
    const path = `/inspection-spaces/${bedroom}/details`;
    await put(path, arjun, { ...empty, areas: [{ length: 0, width: 3 }] }, 422);
    await put(path, arjun, { ...empty, areas: [{ length: -2, width: 3 }] }, 422);
    await put(path, arjun, { ...empty, areas: Array.from({ length: 7 }, () => ({ length: 1, width: 1 })) }, 422);
    await put(path, arjun, { ...empty, materials: { flooring: 'x'.repeat(61) } }, 422);
    await put(path, arjun, { areas: [] }, 422);
    await put(path, kavya, empty, 404);
    await put(path, admin, empty, 403);
  });

  it('takes up to four general pictures, shows them to those who may see the inspection, and removes them cleanly', async () => {
    let details = (await picture(bedroom, arjun).expect(200)).body as SpaceDetails;
    for (let n = 0; n < 3; n++) details = (await picture(bedroom, arjun).expect(200)).body as SpaceDetails;
    expect(details.pictures).toHaveLength(4);
    expect(((await picture(bedroom, arjun).expect(409)).body as ApiErrorBody).message).toBe('A space takes up to 4 general pictures. Remove one to add another.');
    await picture(bedroom, arjun, Buffer.from('<html></html>')).expect(422);
    await picture(bedroom, admin).expect(403);
    await picture(bedroom, kavya).expect(404);

    const first = details.pictures[0]!.id;
    await t.http().get(`${API}/space-pictures/${first}`).set(admin).expect(200).expect('Content-Type', 'image/png');
    await t.http().get(`${API}/space-pictures/${first}`).set(kavya).expect(404);
    await t.http().delete(`${API}/space-pictures/${first}`).set(admin).expect(403);
    const after = (await t.http().delete(`${API}/space-pictures/${first}`).set(arjun).expect(200)).body as SpaceDetails;
    expect(after.pictures).toHaveLength(3);
    expect(await t.prisma.storedFile.count()).toBe(3);
    // Removing the space takes its pictures and their files with it.
    await t.http().delete(`${API}/inspection-spaces/${bedroom}`).set(arjun).expect(200);
    expect(await t.prisma.storedFile.count()).toBe(0);
  });

  it('is closed once the inspection is submitted', async () => {
    for (const spaceId of [bedroom, bathroom, kitchen]) {
      const detail = await get<{ parameters: Array<{ questions: Array<{ id: string }> }> }>(`/inspection-spaces/${spaceId}`, arjun);
      const answers = detail.parameters.flatMap((parameter) => parameter.questions).map((question) => ({ questionId: question.id, choice: 'SATISFACTORY' }));
      await put(`/inspection-spaces/${spaceId}/answers`, arjun, { answers });
    }
    await t.http().post(`${API}/inspections/${inspectionId}/submit`).set(arjun).expect(200);
    expect((await put<ApiErrorBody>(`/inspection-spaces/${bedroom}/details`, arjun, empty, 409)).message).toBe('This inspection is not open for changes.');
    await picture(bedroom, arjun).expect(409);
    expect((await get<SpaceDetails>(`/inspection-spaces/${bedroom}/details`, arjun)).editable).toBe(false);
  });
});
