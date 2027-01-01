import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import ExcelJS from 'exceljs';
import type {
  AdminDashboard,
  AnalyticsView,
  ApiErrorBody,
  ChecklistProgress,
  ChecklistVersionList,
  InspectionDetail,
  InspectionListItem,
  ManagedUser,
  NotificationList,
  Paginated,
  ProjectDetail,
  ReportDeliveryList,
  ReportRow,
  ReportView,
  SettingsView,
  SpaceDetail,
} from '@hi/contracts';
import { SPREADSHEET_TYPE } from '@hi/contracts';
import { MailProvider, type MailMessage } from '../src/modules/messaging/mail.provider.js';
import { MessageWorker } from '../src/modules/messaging/message-worker.js';
import { ReminderService } from '../src/modules/notifications/reminder.service.js';
import { ReportRenderer, type RenderInput, type RenderResult } from '../src/modules/reports/report-renderer.js';
import { API, authHeader, createTestApp, ensureChecklist, resetDatabase, type TestApp } from './helpers/app.js';
import { createRoles, createUser, TEST_PASSWORD } from './helpers/fixtures.js';

type Header = { Authorization: string };

/** Stands in for the email service: keeps what it was asked to send, and can be told to refuse. */
class FakeMail extends MailProvider {
  unavailableReason: string | null = null;
  sender = 'Inspections <reports@example.com>';
  sent: MailMessage[] = [];
  refuse = false;
  // eslint-disable-next-line @typescript-eslint/require-await
  async send(message: MailMessage): Promise<void> {
    if (this.refuse) throw new Error('550 mailbox unavailable: details only an administrator should see');
    this.sent.push(message);
  }
}

/** Stands in for the browser that prints reports. */
class StubRenderer extends ReportRenderer {
  unavailableReason: string | null = null;
  html = '';
  // eslint-disable-next-line @typescript-eslint/require-await
  async render(input: RenderInput): Promise<RenderResult> {
    this.html = input.html;
    return { pdf: Buffer.from('%PDF-1.4\n% a stand-in for the printed report\n%%EOF\n'), pageCount: 3 };
  }
  async close(): Promise<void> {}
}

interface World {
  owner: Header;
  vikram: Header;
  meera: Header;
  arjun: Header;
  kavya: Header;
  ids: { owner: string; vikram: string; meera: string; arjun: string; kavya: string };
  greenId: string;
  blueId: string;
  /** Green Meadows: unit 101 is approved with one defect, unit 102 has no engineer yet. */
  doneId: string;
  openId: string;
  /** Blue Ridge, managed by Meera. */
  blueInspectionId: string;
  /** A booking managed by Vikram. */
  b2cId: string;
  /** The checklist parameter of the one defect recorded in unit 101. */
  defectParameter: string;
}

describe('Analytics, notifications by email, settings and report sharing', () => {
  const mail = new FakeMail();
  const renderer = new StubRenderer();
  let t: TestApp;
  let world: World;

  const get = async <T>(path: string, as: Header, status = 200) => (await t.http().get(`${API}${path}`).set(as).expect(status)).body as T;
  const post = async <T>(path: string, as: Header, body?: object, status = 200) =>
    (await t.http().post(`${API}${path}`).set(as).send(body).expect(status)).body as T;
  const put = async <T>(path: string, as: Header, body: object, status = 200) =>
    (await t.http().put(`${API}${path}`).set(as).send(body).expect(status)).body as T;
  const questionsOf = (detail: SpaceDetail) => detail.parameters.flatMap((parameter) => parameter.questions);
  const drain = () => t.app.get(MessageWorker).drain();

  async function finished(inspectionId: string, as: Header): Promise<ReportView> {
    for (let tries = 0; tries < 120; tries++) {
      const report = await get<ReportView | null>(`/reports/${inspectionId}/status`, as);
      if (report && (report.status === 'READY' || report.status === 'FAILED')) return report;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error('The report was not finished in time');
  }

  /** Assigns, inspects one space with one defect, submits and approves. */
  async function inspectAndApprove(inspectionId: string, engineer: Header, engineerId: string, reviewer: Header): Promise<string> {
    await post('/inspections/assign', world.owner, { inspectionIds: [inspectionId], engineerId });
    const started = await post<ChecklistProgress>(`/inspections/${inspectionId}/start`, engineer, { spaces: [{ name: 'Balcony', templateKey: 'EXTERNAL' }] });
    const spaceId = started.spaces[0]!.id;
    const detail = await get<SpaceDetail>(`/inspection-spaces/${spaceId}`, engineer);
    const questions = questionsOf(detail);
    const defect = questions.find((question) => question.levels.length >= 2)!;
    const parameter = detail.parameters.find((group) => group.questions.some((question) => question.id === defect.id))!;
    await put(`/inspection-spaces/${spaceId}/answers`, engineer, {
      answers: questions.map((question) =>
        question.id === defect.id ? { questionId: question.id, choice: 'DEFECT', defectLevel: 1, remarks: 'Hairline crack' } : { questionId: question.id, choice: 'SATISFACTORY' },
      ),
    });
    await post(`/inspections/${inspectionId}/submit`, engineer);
    await post(`/inspections/${inspectionId}/approve`, reviewer, undefined);
    return parameter.name;
  }

  beforeAll(async () => {
    t = await createTestApp({ mail, renderer });
    t.app.get(MessageWorker).retryStepSeconds = 0;
  });
  afterAll(async () => {
    await t.close();
  });

  beforeEach(async () => {
    await resetDatabase(t.prisma);
    await ensureChecklist(t.prisma);
    mail.sent = [];
    mail.refuse = false;
    mail.unavailableReason = null;
    const roles = await createRoles(t.prisma);
    const [o, v, m, a, k] = await Promise.all([
      createUser(t.prisma, roles.SUPER_ADMIN, { name: 'Anita Desai', email: 'anita@example.com' }),
      createUser(t.prisma, roles.ADMIN, { name: 'Vikram Shah', email: 'vikram@example.com' }),
      createUser(t.prisma, roles.ADMIN, { name: 'Meera Iyer', email: 'meera@example.com' }),
      createUser(t.prisma, roles.ENGINEER, { name: 'Arjun Rao', email: 'arjun@example.com', phone: '+919845000001' }),
      createUser(t.prisma, roles.ENGINEER, { name: 'Kavya Menon', email: 'kavya@example.com' }),
    ]);
    const [owner, vikram, meera, arjun, kavya] = (await Promise.all(
      ['anita', 'vikram', 'meera', 'arjun', 'kavya'].map((name) => authHeader(t, `${name}@example.com`, TEST_PASSWORD)),
    )) as [Header, Header, Header, Header, Header];
    world = { owner, vikram, meera, arjun, kavya, ids: { owner: o.id, vikram: v.id, meera: m.id, arjun: a.id, kavya: k.id } } as World;

    const address = { address: '14 Lake View Road', pinCode: '560066', city: 'Bengaluru', state: 'Karnataka' };
    const green = await post<ProjectDetail>('/b2b/projects', owner, {
      name: 'Green Meadows', type: 'APARTMENT', ...address, towers: [{ name: 'Tower A', floors: 1, unitsPerFloor: 2 }], adminIds: [v.id], engineerIds: [a.id],
    }, 201);
    const blue = await post<ProjectDetail>('/b2b/projects', owner, {
      name: 'Blue Ridge', type: 'APARTMENT', ...address, towers: [{ name: 'Tower B', floors: 1, unitsPerFloor: 1 }], adminIds: [m.id], engineerIds: [k.id],
    }, 201);
    world.greenId = green.id;
    world.blueId = blue.id;
    const greenList = (await get<Paginated<InspectionListItem>>(`/inspections?projectId=${green.id}`, owner)).data.sort((x, y) => x.code.localeCompare(y.code));
    world.doneId = greenList[0]!.id;
    world.openId = greenList[1]!.id;
    world.blueInspectionId = (await get<Paginated<InspectionListItem>>(`/inspections?projectId=${blue.id}`, owner)).data[0]!.id;
    world.b2cId = (
      await post<InspectionDetail>('/b2c/bookings', owner, {
        customerName: 'Priya Nair', customerPhone: '9845012345', customerEmail: 'priya@example.org', address: '12 Main Road, Indiranagar', state: 'Karnataka', city: 'Bengaluru',
        pinCode: '560038', propertyType: 'BHK_2', sizeSqft: 1150, inspectionDate: '2099-01-22', inspectionTime: '10:30', assignedAdminId: v.id,
      }, 201)
    ).id;
    world.defectParameter = await inspectAndApprove(world.doneId, arjun, a.id, vikram);
    await drain();
    mail.sent = [];
  });

  describe('analytics', () => {
    it('gives the Super Admin the whole platform, with defects and ratings from approved inspections', async () => {
      const view = await get<AnalyticsView>('/analytics', world.owner);
      expect(view.totals).toMatchObject({ inspections: 4, completed: 1, pending: 3, inProgress: 0, cancelled: 0, completionPercent: 25, reportsCreated: 0 });
      expect(view.bySource.B2B.total).toBe(3);
      expect(view.bySource.B2C.total).toBe(1);
      expect(view.totals.averageRating).toBeGreaterThan(4);
      expect(view.totals.averageRating).toBeLessThanOrEqual(5);
      expect(view.totals.defects.significant + view.totals.defects.moderate + view.totals.defects.aesthetic).toBe(1);
      expect(view.defectCategories).toHaveLength(1);
      expect(view.defectCategories[0]).toMatchObject({ parameter: world.defectParameter, total: 1 });
      expect(view.ratingBands.map((band) => band.count)).toEqual([0, 0, 0, 0, 1]);
      expect(view.projectPerformance.map((row) => row.name).sort()).toEqual(['Blue Ridge', 'Green Meadows']);
      expect(view.projects.map((project) => project.name)).toEqual(['Blue Ridge', 'Green Meadows']);
      expect(view.monthlyTrend).toHaveLength(12);
      // Every engineer is listed for the Super Admin, the idle one included.
      expect(view.engineerPerformance.map((row) => [row.name, row.completed])).toEqual([['Arjun Rao', 1], ['Kavya Menon', 0]]);
    });

    it('limits an Admin to their own projects and bookings, whatever they ask for', async () => {
      const mine = await get<AnalyticsView>('/analytics', world.vikram);
      expect(mine.totals).toMatchObject({ inspections: 3, completed: 1, pending: 2 });
      expect(mine.projectPerformance.map((row) => row.name)).toEqual(['Green Meadows']);
      expect(mine.projects.map((project) => project.name)).toEqual(['Green Meadows']);
      expect(mine.engineerPerformance.map((row) => row.name)).toEqual(['Arjun Rao']);

      const theirs = await get<AnalyticsView>('/analytics', world.meera);
      expect(theirs.totals).toMatchObject({ inspections: 1, completed: 0 });
      expect(theirs.totals.defects).toEqual({ significant: 0, moderate: 0, aesthetic: 0 });
      expect(theirs.defectCategories).toEqual([]);

      // Asking for someone else's project by id shows nothing rather than that project.
      const peek = await get<AnalyticsView>(`/analytics?projectId=${world.greenId}`, world.meera);
      expect(peek.totals.inspections).toBe(0);
      expect(peek.projectPerformance).toEqual([]);
      expect(peek.totals.defects).toEqual({ significant: 0, moderate: 0, aesthetic: 0 });
    });

    it('filters by kind of inspection, by project and by period', async () => {
      const b2c = await get<AnalyticsView>('/analytics?source=B2C', world.owner);
      expect(b2c.totals.inspections).toBe(1);
      expect(b2c.projectPerformance).toEqual([]);
      const green = await get<AnalyticsView>(`/analytics?projectId=${world.greenId}`, world.owner);
      expect(green.totals).toMatchObject({ inspections: 2, completed: 1, completionPercent: 50 });
      const far = await get<AnalyticsView>('/analytics?range=custom&from=2099-01-01&to=2099-01-31', world.owner);
      expect(far.totals.inspections).toBe(1);
      expect(far.totals.defects).toEqual({ significant: 0, moderate: 0, aesthetic: 0 });
      const bad = await get<ApiErrorBody>('/analytics?range=custom&from=2099-02-01&to=2099-01-01', world.owner, 422);
      expect(bad.code).toBe('VALIDATION_FAILED');
    });

    it('is closed to engineers and to people who are not signed in', async () => {
      await get('/analytics', world.arjun, 403);
      await get('/admin/dashboard', world.arjun, 403);
      await t.http().get(`${API}/analytics`).expect(401);
    });
  });

  describe("the Admin's home screen", () => {
    it('shows what needs attention on their projects, tower by tower', async () => {
      const home = await get<AdminDashboard>('/admin/dashboard', world.vikram);
      expect(home.totals).toMatchObject({ projects: 1, bookings: 1, inspections: 3, unassigned: 2, assigned: 0, awaitingReview: 0, completed: 1, openReinspections: 0 });
      expect(home.unassigned.map((row) => row.code).sort()).toEqual(['B2B-000002', 'B2C01']);
      expect(home.projects).toHaveLength(1);
      expect(home.projects[0]).toMatchObject({ name: 'Green Meadows', totalUnits: 2, completed: 1, completionPercent: 50 });
      expect(home.projects[0]!.towers).toEqual([expect.objectContaining({ name: 'Tower A', units: 2, inspected: 2, completed: 1, inProgress: 0 })]);
      expect(home.upcomingBookings.map((row) => row.code)).toEqual(['B2C01']);

      // A submitted inspection moves to "awaiting review"; a requested re-inspection is counted as open.
      await post('/inspections/assign', world.vikram, { inspectionIds: [world.openId], engineerId: world.ids.arjun });
      const started = await post<ChecklistProgress>(`/inspections/${world.openId}/start`, world.arjun, { spaces: [{ name: 'Balcony', templateKey: 'EXTERNAL' }] });
      const questions = questionsOf(await get<SpaceDetail>(`/inspection-spaces/${started.spaces[0]!.id}`, world.arjun));
      await put(`/inspection-spaces/${started.spaces[0]!.id}/answers`, world.arjun, { answers: questions.map((question) => ({ questionId: question.id, choice: 'SATISFACTORY' })) });
      await post(`/inspections/${world.openId}/submit`, world.arjun);
      await post(`/inspections/${world.doneId}/reinspection`, world.vikram, { note: 'Check the crack again after repair' }, 201);
      const later = await get<AdminDashboard>('/admin/dashboard', world.vikram);
      expect(later.totals).toMatchObject({ awaitingReview: 1, openReinspections: 1 });
      expect(later.toReview.map((row) => row.code)).toEqual(['B2B-000002']);
      // Unit 101 is back in play: its newest inspection is the re-inspection, which has not started.
      expect(later.projects[0]!.towers[0]).toMatchObject({ completed: 0, inProgress: 1 });
    });

    it('is only for Admins, and each Admin sees their own', async () => {
      await get('/admin/dashboard', world.owner, 403);
      const other = await get<AdminDashboard>('/admin/dashboard', world.meera);
      expect(other.totals).toMatchObject({ projects: 1, bookings: 0, inspections: 1 });
      expect(other.projects.map((project) => project.name)).toEqual(['Blue Ridge']);
    });
  });

  describe("an Admin's engineers", () => {
    it('lists the engineers who work with the Admin and lets the Admin set a new temporary password', async () => {
      const team = await get<Paginated<ManagedUser>>('/admin/engineers', world.vikram);
      expect(team.data.map((user) => user.name)).toEqual(['Arjun Rao']);
      expect(JSON.stringify(team)).not.toMatch(/passwordHash|password_hash|\$2[aby]\$/);

      await post(`/admin/engineers/${world.ids.arjun}/reset-password`, world.vikram, { password: 'Fresh-Start-Monsoon-42' }, 204);
      // The old password stops working and the session Arjun had open can no longer read anything.
      await t.http().post(`${API}/auth/login`).send({ identifier: 'arjun@example.com', password: TEST_PASSWORD }).expect(401);
      expect((await get<ApiErrorBody>('/notifications', world.arjun, 403)).code).toBe('PASSWORD_CHANGE_REQUIRED');
      const signedIn = await t.http().post(`${API}/auth/login`).send({ identifier: 'arjun@example.com', password: 'Fresh-Start-Monsoon-42' }).expect(200);
      expect(signedIn.body.user.mustChangePassword).toBe(true);
    });

    it('does not reach engineers outside the team, Admins, or the Super Admin', async () => {
      const body = { password: 'Fresh-Start-Monsoon-42' };
      await post(`/admin/engineers/${world.ids.kavya}/reset-password`, world.vikram, body, 404);
      await post(`/admin/engineers/${world.ids.meera}/reset-password`, world.vikram, body, 404);
      await post(`/admin/engineers/${world.ids.owner}/reset-password`, world.vikram, body, 404);
      await get('/admin/engineers', world.arjun, 403);
      await post(`/admin/engineers/${world.ids.kavya}/reset-password`, world.arjun, body, 403);
      // Nothing changed for Kavya.
      await t.http().post(`${API}/auth/login`).send({ identifier: 'kavya@example.com', password: TEST_PASSWORD }).expect(200);
    });
  });

  describe('settings', () => {
    it('start from defaults, are saved by the Super Admin only, and say whether email and SMS are connected', async () => {
      const first = await get<SettingsView>('/settings', world.owner);
      expect(first.settings).toMatchObject({ companyName: 'Home Inspection', reminderTime: '08:00', remindersEnabled: true, emailNotifications: true });
      expect(first.email).toEqual({ connected: true, reason: null, sender: 'Inspections <reports@example.com>' });
      expect(first.sms).toMatchObject({ connected: false, sender: null });
      expect(first.updatedAt).toBeNull();

      const saved = await put<SettingsView>('/settings', world.owner, {
        ...first.settings, companyName: 'Sharp Eye Inspections', contactPhone: '+91 80 4000 1234', contactEmail: 'care@sharpeye.example', website: '', reminderTime: '07:30',
      });
      expect(saved.settings).toMatchObject({ companyName: 'Sharp Eye Inspections', contactPhone: '+91 80 4000 1234', website: null, reminderTime: '07:30' });
      expect(saved.updatedBy).toBe('Anita Desai');

      const bad = await put<ApiErrorBody>('/settings', world.owner, { ...first.settings, reminderTime: '25:00', contactEmail: 'not-an-address' }, 422);
      expect(bad.details?.map((detail) => detail.path).sort()).toEqual(['contactEmail', 'reminderTime']);
      await get('/settings', world.vikram, 403);
      await put('/settings', world.vikram, first.settings, 403);
      await get('/settings', world.arjun, 403);
    });

    it('prints the company name and contact details from Settings on new reports', async () => {
      const current = (await get<SettingsView>('/settings', world.owner)).settings;
      await put('/settings', world.owner, { ...current, companyName: 'Sharp Eye Inspections', contactPhone: '+91 80 4000 1234', website: 'sharpeye.example' });
      await post(`/reports/generate/${world.doneId}`, world.owner, undefined, 202);
      expect((await finished(world.doneId, world.owner)).status).toBe('READY');
      expect(renderer.html).toContain('Sharp Eye Inspections');
      expect(renderer.html).toContain('+91 80 4000 1234');
      expect(renderer.html).toContain('sharpeye.example');
    });

    it('sends a test email at once and reports plainly when the service refuses', async () => {
      await post('/settings/test-email', world.owner, { to: 'anita@example.com' }, 204);
      expect(mail.sent).toHaveLength(1);
      expect(mail.sent[0]).toMatchObject({ to: 'anita@example.com', subject: 'Test email from Home Inspection' });
      mail.refuse = true;
      const refused = await post<ApiErrorBody>('/settings/test-email', world.owner, { to: 'anita@example.com' }, 503);
      expect(refused.message).toContain('did not accept the message');
      await post('/settings/test-email', world.vikram, { to: 'vikram@example.com' }, 403);
      await post('/settings/test-email', world.owner, { to: 'nope' }, 422);
    });
  });

  describe('notifications by email', () => {
    it('sends each in-app notification to the same person by email, with a link to the right screen', async () => {
      await post('/inspections/assign', world.vikram, { inspectionIds: [world.openId], engineerId: world.ids.arjun });
      expect(mail.sent).toHaveLength(0);
      await drain();
      expect(mail.sent).toHaveLength(1);
      const [message] = mail.sent as [MailMessage];
      expect(message).toMatchObject({ to: 'arjun@example.com', subject: 'New inspection assigned' });
      expect(message.text).toContain('Hello Arjun Rao,');
      expect(message.text).toContain('B2B-000002');
      expect(message.text).toContain(`http://localhost:5173/engineer/inspections/${world.openId}`);
      expect(message.html).toContain(`href="http://localhost:5173/engineer/inspections/${world.openId}"`);
      // Nothing is sent twice.
      await drain();
      expect(mail.sent).toHaveLength(1);
      // No SMS service is connected, so nothing was queued for SMS even though Arjun has a mobile number.
      expect(await t.prisma.outboundMessage.count({ where: { channel: 'SMS' } })).toBe(0);
    });

    it('tries three times, then gives up without losing the in-app notification', async () => {
      mail.refuse = true;
      await post('/inspections/assign', world.vikram, { inspectionIds: [world.openId], engineerId: world.ids.arjun });
      await drain();
      const row = await t.prisma.outboundMessage.findFirstOrThrow({ where: { kind: 'NOTIFICATION', toAddress: 'arjun@example.com' }, orderBy: { createdAt: 'desc' } });
      expect(row).toMatchObject({ status: 'FAILED', attempts: 3 });
      expect(row.error).toContain('550 mailbox unavailable');
      const inbox = await get<NotificationList>('/notifications', world.arjun);
      expect(inbox.data[0]).toMatchObject({ type: 'INSPECTION_ASSIGNED' });
    });

    it('queues nothing when email notifications are switched off in Settings, or no service is connected', async () => {
      const current = (await get<SettingsView>('/settings', world.owner)).settings;
      await put('/settings', world.owner, { ...current, emailNotifications: false });
      await post('/inspections/assign', world.vikram, { inspectionIds: [world.openId], engineerId: world.ids.arjun });
      await drain();
      expect(mail.sent).toHaveLength(0);

      await put('/settings', world.owner, { ...current, emailNotifications: true });
      mail.unavailableReason = 'No email service is connected yet.';
      await post('/inspections/assign', world.vikram, { inspectionIds: [world.b2cId], engineerId: world.ids.arjun });
      expect(await t.prisma.outboundMessage.count({ where: { status: 'QUEUED' } })).toBe(0);
      expect((await get<NotificationList>('/notifications', world.arjun)).data.filter((item) => item.type === 'INSPECTION_ASSIGNED')).toHaveLength(3);
    });

    it('tells the office and the engineer when a re-inspection is required, and the engineer when it is assigned', async () => {
      const again = await post<InspectionDetail>(`/inspections/${world.doneId}/reinspection`, world.owner, { note: 'Check the crack again after repair' }, 201);
      const admin = await get<NotificationList>('/notifications', world.vikram);
      expect(admin.data[0]).toMatchObject({ type: 'REINSPECTION_REQUIRED', title: 'Re-inspection required', entityId: again.id });
      expect(admin.data[0]!.body).toContain('Check the crack again after repair');
      expect((await get<NotificationList>('/notifications', world.arjun)).data[0]).toMatchObject({ type: 'REINSPECTION_REQUIRED' });
      // Whoever asked is not told about their own request; another project's Admin hears nothing.
      expect((await get<NotificationList>('/notifications', world.owner)).data.filter((item) => item.type === 'REINSPECTION_REQUIRED')).toHaveLength(0);
      expect((await get<NotificationList>('/notifications', world.meera)).data.filter((item) => item.type === 'REINSPECTION_REQUIRED')).toHaveLength(0);

      await post('/inspections/assign', world.vikram, { inspectionIds: [again.id], engineerId: world.ids.arjun });
      expect((await get<NotificationList>('/notifications', world.arjun)).data[0]).toMatchObject({ type: 'REINSPECTION_ASSIGNED', title: 'Re-inspection assigned' });
    });
  });

  describe('the morning reminder', () => {
    const reminders = () => t.app.get(ReminderService);
    /** 22 January 2099, the day of the booking, at the given time in India. */
    const at = (time: string) => new Date(`2099-01-22T${time}:00+05:30`);
    const inbox = async () => (await get<NotificationList>('/notifications', world.arjun)).data.filter((item) => item.type === 'INSPECTION_REMINDER');

    beforeEach(async () => {
      await post('/inspections/assign', world.vikram, { inspectionIds: [world.b2cId], engineerId: world.ids.arjun });
      await drain();
      mail.sent = [];
    });

    it('goes out once, at the time set in Settings, on the day of the inspection', async () => {
      expect(await reminders().run(at('07:59'))).toBe(0);
      expect(await reminders().run(new Date('2099-01-21T09:00:00+05:30'))).toBe(0);
      expect(await reminders().run(at('08:00'))).toBe(1);
      const [reminder] = await inbox();
      expect(reminder).toMatchObject({ title: 'Inspection today', entityId: world.b2cId });
      expect(reminder!.body).toContain('B2C01 is planned for today at 10:30');
      expect(reminder!.body).toContain('Bengaluru');
      // Checked again a minute later, by this or another copy of the API: no second reminder.
      expect(await reminders().run(at('08:01'))).toBe(0);
      expect(await reminders().run(at('14:00'))).toBe(0);
      expect(await inbox()).toHaveLength(1);
      await drain();
      expect(mail.sent.map((message) => [message.to, message.subject])).toEqual([['arjun@example.com', 'Inspection today']]);
    });

    it('follows the time and the switch in Settings', async () => {
      const current = (await get<SettingsView>('/settings', world.owner)).settings;
      await put('/settings', world.owner, { ...current, reminderTime: '09:30' });
      expect(await reminders().run(at('08:30'))).toBe(0);
      await put('/settings', world.owner, { ...current, reminderTime: '09:30', remindersEnabled: false });
      expect(await reminders().run(at('09:45'))).toBe(0);
      await put('/settings', world.owner, { ...current, reminderTime: '09:30', remindersEnabled: true });
      expect(await reminders().run(at('09:45'))).toBe(1);
    });

    it('leaves out inspections that are started, cancelled, unassigned, or assigned after the reminder time', async () => {
      await t.prisma.inspectionAssignment.updateMany({ where: { inspectionId: world.b2cId }, data: { assignedAt: at('08:20') } });
      expect(await reminders().run(at('08:30'))).toBe(0);
      await t.prisma.inspectionAssignment.updateMany({ where: { inspectionId: world.b2cId }, data: { assignedAt: at('06:00') } });
      await post(`/inspections/${world.b2cId}/start`, world.arjun, { spaces: [{ name: 'Balcony', templateKey: 'EXTERNAL' }] });
      expect(await reminders().run(at('08:30'))).toBe(0);
      expect(await inbox()).toHaveLength(0);
    });
  });

  describe('sending a report to the customer', () => {
    async function readyReport(inspectionId: string): Promise<void> {
      await post(`/reports/generate/${inspectionId}`, world.owner, undefined, 202);
      expect((await finished(inspectionId, world.owner)).status).toBe('READY');
      await drain();
      mail.sent = [];
    }

    it('emails the newest report of an approved inspection as an attachment, and keeps a record', async () => {
      await readyReport(world.doneId);
      const before = await get<ReportDeliveryList>(`/reports/${world.doneId}/deliveries`, world.vikram);
      expect(before).toEqual({ emailConnected: true, suggestedTo: null, deliveries: [] });

      const queued = await post<ReportDeliveryList>(`/reports/${world.doneId}/send`, world.vikram, { to: 'buyer@example.org', message: 'Thank you for choosing us.' }, 202);
      expect(queued.deliveries).toHaveLength(1);
      await drain();
      expect(mail.sent).toHaveLength(1);
      const [message] = mail.sent as [MailMessage];
      expect(message).toMatchObject({ to: 'buyer@example.org', subject: 'Home inspection report: Green Meadows, Tower A, unit 101' });
      expect(message.text).toContain('Please find attached the home inspection report for Green Meadows, Tower A, unit 101.');
      expect(message.text).toContain('Thank you for choosing us.');
      expect(message.attachments).toHaveLength(1);
      expect(message.attachments![0]).toMatchObject({ filename: 'B2B-000001-inspection-report-v1.pdf', contentType: 'application/pdf' });
      expect(message.attachments![0]!.content.subarray(0, 5).toString()).toBe('%PDF-');

      const after = await get<ReportDeliveryList>(`/reports/${world.doneId}/deliveries`, world.owner);
      expect(after.deliveries[0]).toMatchObject({ to: 'buyer@example.org', versionNo: 1, status: 'SENT', sentBy: 'Vikram Shah', error: null });
      expect(after.deliveries[0]!.sentAt).not.toBeNull();
      // The Reports screen shows who it last went to.
      const rows = await get<Paginated<ReportRow>>('/reports', world.vikram);
      expect(rows.data[0]).toMatchObject({ inspectionCode: 'B2B-000001', lastSentTo: 'buyer@example.org', status: 'READY', versionNo: 1 });
    });

    it('offers the customer address of a booking and greets the customer by name', async () => {
      await inspectAndApprove(world.b2cId, world.arjun, world.ids.arjun, world.vikram);
      await readyReport(world.b2cId);
      const list = await get<ReportDeliveryList>(`/reports/${world.b2cId}/deliveries`, world.vikram);
      expect(list.suggestedTo).toBe('priya@example.org');
      await post(`/reports/${world.b2cId}/send`, world.vikram, { to: 'priya@example.org' }, 202);
      await drain();
      expect(mail.sent[0]!.text.startsWith('Dear Priya Nair,')).toBe(true);
    });

    it('refuses unapproved inspections, missing reports, bad addresses and people outside the inspection', async () => {
      const body = { to: 'buyer@example.org' };
      // Approved but no report yet.
      expect((await post<ApiErrorBody>(`/reports/${world.doneId}/send`, world.vikram, body, 409)).message).toContain('no finished report');
      // Not approved.
      expect((await post<ApiErrorBody>(`/reports/${world.openId}/send`, world.vikram, body, 409)).message).toContain('Approve the inspection first');
      await readyReport(world.doneId);
      await post(`/reports/${world.doneId}/send`, world.vikram, { to: 'not an address' }, 422);
      await post(`/reports/${world.doneId}/send`, world.meera, body, 404);
      await get(`/reports/${world.doneId}/deliveries`, world.meera, 404);
      await post(`/reports/${world.doneId}/send`, world.arjun, body, 403);
      await get(`/reports/${world.doneId}/deliveries`, world.arjun, 403);
      expect(mail.sent).toHaveLength(0);
      expect(await t.prisma.outboundMessage.count({ where: { kind: 'REPORT' } })).toBe(0);
    });

    it('will not send a report that was created before the inspection was approved', async () => {
      await post('/inspections/assign', world.vikram, { inspectionIds: [world.openId], engineerId: world.ids.arjun });
      const started = await post<ChecklistProgress>(`/inspections/${world.openId}/start`, world.arjun, { spaces: [{ name: 'Balcony', templateKey: 'EXTERNAL' }] });
      const questions = questionsOf(await get<SpaceDetail>(`/inspection-spaces/${started.spaces[0]!.id}`, world.arjun));
      await put(`/inspection-spaces/${started.spaces[0]!.id}/answers`, world.arjun, { answers: questions.map((question) => ({ questionId: question.id, choice: 'SATISFACTORY' })) });
      await post(`/inspections/${world.openId}/submit`, world.arjun);
      await readyReport(world.openId);
      await post(`/inspections/${world.openId}/approve`, world.vikram, undefined);
      const refused = await post<ApiErrorBody>(`/reports/${world.openId}/send`, world.vikram, { to: 'buyer@example.org' }, 409);
      expect(refused.message).toContain('created before the inspection was approved');
      await readyReport(world.openId);
      await post(`/reports/${world.openId}/send`, world.vikram, { to: 'buyer@example.org' }, 202);
    });

    it('tells the sender when the email could not be delivered, in plain words', async () => {
      await readyReport(world.doneId);
      mail.refuse = true;
      await post(`/reports/${world.doneId}/send`, world.vikram, { to: 'buyer@example.org' }, 202);
      await drain();
      const list = await get<ReportDeliveryList>(`/reports/${world.doneId}/deliveries`, world.vikram);
      expect(list.deliveries[0]).toMatchObject({ status: 'FAILED', error: 'The email could not be sent. Check the address and try again.' });
      expect(JSON.stringify(list)).not.toContain('550');
      const inbox = await get<NotificationList>('/notifications', world.vikram);
      expect(inbox.data[0]).toMatchObject({ type: 'REPORT_EMAIL_FAILED', entityId: world.doneId });
    });

    it('says so when no email service is connected', async () => {
      await readyReport(world.doneId);
      mail.unavailableReason = 'No email service is connected yet.';
      const refused = await post<ApiErrorBody>(`/reports/${world.doneId}/send`, world.vikram, { to: 'buyer@example.org' }, 503);
      expect(refused.message).toContain('Email is not set up yet');
      expect((await get<ReportDeliveryList>(`/reports/${world.doneId}/deliveries`, world.vikram)).emailConnected).toBe(false);
    });
  });

  describe('the Reports screen and bulk download', () => {
    const zipOf = async (as: Header, inspectionIds: string[], status = 200) =>
      t.http().post(`${API}/reports/bulk-download`).set(as).send({ inspectionIds }).buffer(true).parse((res, done) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => done(null, Buffer.concat(chunks)));
      }).expect(status);

    beforeEach(async () => {
      await inspectAndApprove(world.blueInspectionId, world.kavya, world.ids.kavya, world.meera);
      for (const id of [world.doneId, world.blueInspectionId]) {
        await post(`/reports/generate/${id}`, world.owner, undefined, 202);
        await finished(id, world.owner);
      }
    });

    it('lists the newest report of each inspection the viewer may see, with search and filters', async () => {
      const all = await get<Paginated<ReportRow>>('/reports', world.owner);
      expect(all.meta.total).toBe(2);
      expect(all.data.map((row) => row.inspectionCode)).toEqual(['B2B-000003', 'B2B-000001']);
      expect(all.data[1]).toMatchObject({ title: 'Green Meadows', subtitle: 'Tower A, unit 101', inspectionStatus: 'COMPLETED', status: 'READY', versionNo: 1, pageCount: 3, lastSentAt: null });
      expect((await get<Paginated<ReportRow>>('/reports', world.vikram)).data.map((row) => row.inspectionCode)).toEqual(['B2B-000001']);
      expect((await get<Paginated<ReportRow>>('/reports', world.meera)).data.map((row) => row.inspectionCode)).toEqual(['B2B-000003']);
      expect((await get<Paginated<ReportRow>>('/reports?q=blue', world.owner)).data.map((row) => row.title)).toEqual(['Blue Ridge']);
      expect((await get<Paginated<ReportRow>>('/reports?q=100%25', world.owner)).data).toEqual([]);
      expect((await get<Paginated<ReportRow>>(`/reports?projectId=${world.greenId}`, world.owner)).meta.total).toBe(1);
      expect((await get<Paginated<ReportRow>>('/reports?source=B2C', world.owner)).meta.total).toBe(0);
      expect((await get<Paginated<ReportRow>>('/reports?limit=1&page=2', world.owner)).data.map((row) => row.inspectionCode)).toEqual(['B2B-000001']);
      await get('/reports', world.arjun, 403);
    });

    it('downloads the chosen reports as one ZIP file that opens', async () => {
      const response = await zipOf(world.owner, [world.doneId, world.blueInspectionId, world.openId]);
      expect(response.headers['content-type']).toBe('application/zip');
      expect(response.headers['content-disposition']).toMatch(/^attachment; filename="inspection-reports-\d{4}-\d{2}-\d{2}\.zip"$/);
      const zip = response.body as Buffer;
      const path = join(process.env.TMPDIR ?? '/tmp', 'hi-bulk-test.zip');
      writeFileSync(path, zip);
      const listing = spawnSync('unzip', ['-t', path], { encoding: 'utf8' });
      if (!listing.error) {
        expect(listing.status).toBe(0);
        expect(listing.stdout).toContain('B2B-000001-inspection-report-v1.pdf');
        expect(listing.stdout).toContain('B2B-000003-inspection-report-v1.pdf');
        expect(listing.stdout).toContain('No errors detected');
      }
      // The list of contents at the end names two files: the inspection without a report is simply left out.
      expect(zip.readUInt32LE(zip.length - 22)).toBe(0x06054b50);
      expect(zip.readUInt16LE(zip.length - 12)).toBe(2);
    });

    it('never includes a report the caller may not see, and says so when nothing is left', async () => {
      const mine = await zipOf(world.vikram, [world.doneId, world.blueInspectionId]);
      const zip = mine.body as Buffer;
      expect(zip.readUInt16LE(zip.length - 12)).toBe(1);
      expect(zip.includes(Buffer.from('B2B-000003'))).toBe(false);
      await post('/reports/bulk-download', world.vikram, { inspectionIds: [world.blueInspectionId] }, 404);
      await post('/reports/bulk-download', world.owner, { inspectionIds: [] }, 422);
      await post('/reports/bulk-download', world.arjun, { inspectionIds: [world.doneId] }, 403);
    });
  });

  describe('checklist versions', () => {
    const v1 = JSON.parse(readFileSync(join(import.meta.dirname, '../prisma/checklist/checklist-v1.json'), 'utf8')) as {
      rules: { weights: Record<string, number>; maximumStars: number };
      templates: Array<{ key: string; sheets: string[]; questions: Array<{ no: number; parameter: string; category: string | null; text: string; severity: string; levels: string[]; levelCount: number }> }>;
    };
    const LABEL: Record<string, string> = { SIGNIFICANT: 'Significant', MODERATE: 'Moderate', AESTHETIC: 'Aesthetic' };

    /** A workbook laid out like the scoring workbook, built from the checklist in use, with optional edits to the kitchen. */
    async function workbook(edit?: (kitchen: (typeof v1.templates)[number]['questions']) => void, options: { dropSheet?: string; marker?: string } = {}): Promise<Buffer> {
      const book = new ExcelJS.Workbook();
      const guide = book.addWorksheet('Rating Guide');
      guide.addRow(['Rating guide', options.marker ?? 'test copy']);
      guide.addRow(['Maximum stars', v1.rules.maximumStars]);
      for (const [severity, weight] of Object.entries(v1.rules.weights)) guide.addRow([LABEL[severity], weight]);
      for (const template of v1.templates) {
        const questions = structuredClone(template.questions);
        if (template.key === 'KITCHEN') edit?.(questions);
        for (const name of template.sheets) {
          if (name === options.dropSheet) continue;
          const sheet = book.addWorksheet(name);
          sheet.addRow(['S. No.', 'Parameter', 'Question', 'Severity', 'Category']);
          for (const question of questions) {
            const row = sheet.addRow([question.no, question.parameter, question.text, LABEL[question.severity] ?? question.severity, question.category]);
            question.levels.forEach((level, index) => (row.getCell(11 + index).value = level));
            // The workbook's stray space in an unused level cell, which its own count includes.
            for (let index = question.levels.length; index < question.levelCount; index++) row.getCell(11 + index).value = ' ';
          }
        }
      }
      return Buffer.from(await book.xlsx.writeBuffer());
    }
    const upload = (as: Header, file: Buffer, type = SPREADSHEET_TYPE) => t.http().post(`${API}/checklist-versions`).set(as).set('Content-Type', type).send(file);

    afterEach(async () => {
      // The checklist is reference data shared by every test file: put it back as it was.
      await t.prisma.checklistVersion.deleteMany({ where: { versionNo: { gt: 1 } } });
      await t.prisma.checklistVersion.updateMany({ where: { versionNo: 1 }, data: { status: 'PUBLISHED' } });
    });

    it('reads an uploaded workbook into a draft and shows what differs from the checklist in use', async () => {
      const same = (await upload(world.owner, await workbook()).expect(201)).body as ChecklistVersionList;
      expect(same.versions.map((version) => [version.versionNo, version.status])).toEqual([[2, 'DRAFT'], [1, 'PUBLISHED']]);
      const [draft, current] = same.versions as [ChecklistVersionList['versions'][number], ChecklistVersionList['versions'][number]];
      // Built from the checklist in use, so it reads back as exactly the same questions and scoring values.
      expect(draft.questionCount).toBe(1044);
      expect(draft.questionCount).toBe(current.questionCount);
      expect(draft.weights).toEqual({ SIGNIFICANT: 1, MODERATE: 0.5, AESTHETIC: 0.3 });
      expect(draft.maximumStars).toBe(5);
      expect(draft.templates.map((template) => template.changes)).toEqual(Array(5).fill({ added: 0, removed: 0, changed: 0 }));
      expect(draft.notes).toHaveLength(5);
      expect(current.templates[0]!.changes).toBeNull();
      const stored = await t.prisma.checklistQuestion.count({ where: { template: { version: { versionNo: 2 } } } });
      expect(stored).toBe(1044);

      // One draft at a time.
      const second = await upload(world.owner, await workbook(undefined, { marker: 'another' })).expect(409);
      expect((second.body as ApiErrorBody).message).toContain('still waiting as a draft');
      await t.http().delete(`${API}/checklist-versions/${draft.id}`).set(world.owner).expect(200);

      const edited = (
        await upload(world.owner, await workbook((kitchen) => {
          kitchen[0]!.text = 'Floor (Tiles): Are the grooves between tiles even?';
          kitchen[1]!.severity = 'AESTHETIC';
          kitchen.pop();
          kitchen.push({ no: 900, parameter: 'Chimney', category: null, text: 'Is the chimney duct sealed?', severity: 'MODERATE', levels: ['Small gap', 'Open gap'], levelCount: 2 });
        })).expect(201)
      ).body as ChecklistVersionList;
      const kitchen = edited.versions[0]!.templates.find((template) => template.key === 'KITCHEN')!;
      expect(kitchen.changes).toEqual({ added: 1, removed: 1, changed: 2 });
      expect(edited.versions[0]!.templates.filter((template) => template.key !== 'KITCHEN').every((template) => template.changes!.added + template.changes!.removed + template.changes!.changed === 0)).toBe(true);
    });

    it('publishes a draft for new inspections only: inspections already started keep their checklist and score', async () => {
      const before = await get<InspectionDetail>(`/inspections/${world.doneId}`, world.owner);
      const list = (await upload(world.owner, await workbook((kitchen) => (kitchen[0]!.text = 'A reworded kitchen question'))).expect(201)).body as ChecklistVersionList;
      const published = await post<ChecklistVersionList>(`/checklist-versions/${list.versions[0]!.id}/publish`, world.owner);
      expect(published.versions.map((version) => [version.versionNo, version.status])).toEqual([[2, 'PUBLISHED'], [1, 'RETIRED']]);
      expect(published.versions[1]!.inspections).toBeGreaterThanOrEqual(1);

      const after = await get<InspectionDetail>(`/inspections/${world.doneId}`, world.owner);
      expect(after.overallRating).toBe(before.overallRating);
      expect((await t.prisma.inspection.findUniqueOrThrow({ where: { id: world.doneId }, select: { checklistVersion: { select: { versionNo: true } } } })).checklistVersion?.versionNo).toBe(1);

      // A new inspection starts with the new version.
      await post('/inspections/assign', world.owner, { inspectionIds: [world.openId], engineerId: world.ids.arjun });
      const started = await post<ChecklistProgress>(`/inspections/${world.openId}/start`, world.arjun, { spaces: [{ name: 'Kitchen', templateKey: 'KITCHEN' }] });
      const questions = questionsOf(await get<SpaceDetail>(`/inspection-spaces/${started.spaces[0]!.id}`, world.arjun));
      expect(questions.some((question) => question.text === 'A reworded kitchen question')).toBe(true);
      expect((await t.prisma.inspection.findUniqueOrThrow({ where: { id: world.openId }, select: { checklistVersion: { select: { versionNo: true } } } })).checklistVersion?.versionNo).toBe(2);

      // A published or retired version can be neither published again nor discarded.
      await post(`/checklist-versions/${published.versions[0]!.id}/publish`, world.owner, undefined, 409);
      await t.http().delete(`${API}/checklist-versions/${published.versions[1]!.id}`).set(world.owner).expect(409);
      // The inspection started on version 2 must go before the cleanup can remove that version.
      await t.prisma.inspection.delete({ where: { id: world.openId } });
    });

    it('explains what is wrong with a workbook it cannot use, and stores nothing', async () => {
      const cases: Array<[Buffer, string]> = [
        [await workbook(undefined, { dropSheet: 'Bathroom2' }), 'no sheet named "Bathroom2"'],
        [await workbook((kitchen) => (kitchen[3]!.severity = 'Critical')), 'the severity is "Critical"'],
        [await workbook((kitchen) => (kitchen[3]!.levels = []) && (kitchen[3]!.levelCount = 0)), 'has no defect levels'],
        [Buffer.from('PK\u0003\u0004 not really a workbook'), 'could not be opened as an Excel workbook'],
        [Buffer.from('%PDF-1.4 a report, not a workbook'), 'Only Excel workbooks'],
      ];
      for (const [file, reason] of cases) {
        const refused = (await upload(world.owner, file).expect(422)).body as ApiErrorBody;
        expect(refused.details?.[0]?.message).toContain(reason);
      }
      expect(await t.prisma.checklistVersion.count()).toBe(1);
    });

    it('is for the Super Admin only', async () => {
      await get('/checklist-versions', world.vikram, 403);
      await get('/checklist-versions', world.arjun, 403);
      await upload(world.vikram, await workbook()).expect(403);
      expect(await t.prisma.checklistVersion.count()).toBe(1);
    });
  });
});
