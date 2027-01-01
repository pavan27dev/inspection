import { rm } from 'node:fs/promises';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import type { AuthTokenResponse } from '@hi/contracts';
import request from 'supertest';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/app.setup.js';
import { PrismaService } from '../../src/infra/prisma/prisma.service.js';
import { VisionProvider } from '../../src/modules/ai/vision.provider.js';
import { REFRESH_COOKIE } from '../../src/modules/auth/auth.controller.js';
import { MailProvider } from '../../src/modules/messaging/mail.provider.js';
import { ReportRenderer } from '../../src/modules/reports/report-renderer.js';
import { loadChecklist } from '../../prisma/checklist/load-checklist.js';

export const API = '/api/v1';

export interface TestApp {
  app: NestExpressApplication;
  prisma: PrismaService;
  http: () => ReturnType<typeof request>;
  close: () => Promise<void>;
}

/**
 * `vision` stands in for the AI provider. Left out, AI suggestions are switched off, as on a new installation.
 * `renderer` stands in for the browser that prints reports. Left out, the real one is used.
 */
export async function createTestApp(options: { vision?: VisionProvider; renderer?: ReportRenderer; mail?: MailProvider } = {}): Promise<TestApp> {
  const builder = Test.createTestingModule({ imports: [AppModule] });
  if (options.vision) builder.overrideProvider(VisionProvider).useValue(options.vision);
  if (options.renderer) builder.overrideProvider(ReportRenderer).useValue(options.renderer);
  // `mail` stands in for the email service. Left out, no email service is connected, as on a new installation.
  if (options.mail) builder.overrideProvider(MailProvider).useValue(options.mail);
  const moduleRef = await builder.compile();
  const app = moduleRef.createNestApplication<NestExpressApplication>();
  configureApp(app);
  await app.init();

  return {
    app,
    prisma: app.get(PrismaService),
    http: () => request(app.getHttpServer()),
    close: () => app.close(),
  };
}

/** Empties every table. Roles are re-created by the fixtures. */
export async function resetDatabase(prisma: PrismaService): Promise<void> {
  await prisma.$executeRawUnsafe(`
    TRUNCATE TABLE
      outbound_messages, app_settings, notifications, activity_logs, inspection_reports, inspection_photos, stored_files, inspection_assignments, inspections,
      b2c_bookings, b2c_customers, units, floors, towers,
      project_engineers, project_admins, projects,
      user_sessions, users, role_permissions, permissions, roles
    RESTART IDENTITY CASCADE
  `);
  // Uploaded files live outside the database: empty the throwaway storage folder too.
  await rm(process.env.STORAGE_LOCAL_DIR as string, { recursive: true, force: true });
  // Code sequences are not owned by a column, so TRUNCATE does not reset them.
  for (const sequence of ['b2c_booking_code_seq', 'project_code_seq', 'b2b_inspection_code_seq']) {
    await prisma.$executeRawUnsafe(`ALTER SEQUENCE ${sequence} RESTART`);
  }
}

/** Loads the workbook's checklist once. It is reference data and survives resetDatabase. */
export async function ensureChecklist(prisma: PrismaService): Promise<void> {
  await loadChecklist(prisma);
}

/** Signs in and returns the Authorization header for that user. */
export async function authHeader(testApp: TestApp, identifier: string, password: string): Promise<{ Authorization: string }> {
  const { body } = await login(testApp, identifier, password);
  return { Authorization: `Bearer ${body.accessToken}` };
}

export interface ParsedCookie {
  value: string;
  attributes: string[];
}

/** Reads the refresh cookie from a response's Set-Cookie header. */
export function readRefreshCookie(response: request.Response): ParsedCookie | null {
  const header = response.headers['set-cookie'] as unknown;
  const cookies = Array.isArray(header) ? (header as string[]) : typeof header === 'string' ? [header] : [];
  const raw = cookies.find((cookie) => cookie.startsWith(`${REFRESH_COOKIE}=`));
  if (!raw) return null;
  const [pair, ...attributes] = raw.split(';').map((part) => part.trim());
  return { value: decodeURIComponent((pair as string).slice(REFRESH_COOKIE.length + 1)), attributes };
}

export const refreshCookieHeader = (token: string) => `${REFRESH_COOKIE}=${encodeURIComponent(token)}`;

export async function login(
  testApp: TestApp,
  identifier: string,
  password: string,
): Promise<{ body: AuthTokenResponse; refreshToken: string }> {
  const response = await testApp.http().post(`${API}/auth/login`).send({ identifier, password }).expect(200);
  const cookie = readRefreshCookie(response);
  if (!cookie) throw new Error('Login did not set a refresh cookie');
  return { body: response.body as AuthTokenResponse, refreshToken: cookie.value };
}
