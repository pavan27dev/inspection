/**
 * Reference data only: roles, permissions, the checklist and the first Super Admin.
 * Safe to run repeatedly. It never creates projects, bookings or inspections.
 */
import 'dotenv/config';
import bcrypt from 'bcryptjs';
import { normalizePhone } from '../src/common/utils/login-identifier.js';
import { PrismaClient } from '../src/generated/prisma/client.js';
import { createPgAdapter } from '../src/infra/prisma/pg-adapter.js';
import { loadChecklist } from './checklist/load-checklist.js';

type RoleKey = 'SUPER_ADMIN' | 'ADMIN' | 'ENGINEER';

const ROLES: Array<{ key: RoleKey; name: string }> = [
  { key: 'SUPER_ADMIN', name: 'Super Admin' },
  { key: 'ADMIN', name: 'Admin' },
  { key: 'ENGINEER', name: 'Engineer' },
];

/** Permission key, description, and the roles that hold it by default. */
const PERMISSIONS: Array<[key: string, description: string, roles: RoleKey[]]> = [
  ['admin.manage', 'Create, edit and deactivate Admin accounts', ['SUPER_ADMIN']],
  ['engineer.manage', 'Create, edit and deactivate Engineer accounts', ['SUPER_ADMIN']],
  ['project.manage', 'Create, edit and delete B2B projects', ['SUPER_ADMIN']],
  ['project.view', 'View B2B projects and unit progress', ['SUPER_ADMIN', 'ADMIN']],
  ['project.assign_admin', 'Assign Admins to projects', ['SUPER_ADMIN']],
  ['booking.manage', 'Create and edit B2C bookings', ['SUPER_ADMIN', 'ADMIN']],
  ['booking.view', 'View B2C bookings', ['SUPER_ADMIN', 'ADMIN']],
  ['inspection.assign', 'Assign or change the Engineer on an inspection', ['SUPER_ADMIN', 'ADMIN']],
  ['inspection.view', 'View inspections', ['SUPER_ADMIN', 'ADMIN', 'ENGINEER']],
  ['inspection.perform', 'Fill the checklist, upload photos and submit', ['ENGINEER']],
  ['inspection.review', 'Review a submitted inspection and mark it completed', ['SUPER_ADMIN', 'ADMIN']],
  ['inspection.cancel', 'Cancel an inspection', ['SUPER_ADMIN', 'ADMIN']],
  ['reinspection.manage', 'Request and assign re-inspections', ['SUPER_ADMIN', 'ADMIN']],
  ['report.generate', 'Generate inspection reports', ['SUPER_ADMIN', 'ADMIN']],
  ['report.view', 'View inspection reports', ['SUPER_ADMIN', 'ADMIN', 'ENGINEER']],
  ['report.download', 'Download inspection reports', ['SUPER_ADMIN', 'ADMIN']],
  ['report.send', 'Send a report to the customer', ['SUPER_ADMIN', 'ADMIN']],
  ['analytics.global', 'View platform-wide analytics', ['SUPER_ADMIN']],
  ['analytics.scoped', 'View analytics for assigned projects', ['ADMIN']],
  ['checklist.publish', 'Import and publish a checklist version', ['SUPER_ADMIN']],
  ['water_threshold.approve', 'Approve water quality thresholds', ['SUPER_ADMIN']],
  ['settings.manage', 'Manage application settings and read audit history', ['SUPER_ADMIN']],
];

const MIN_PASSWORD_LENGTH = 12;

function requireEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is required to seed the first Super Admin`);
  return value;
}

async function main(): Promise<void> {
  const databaseUrl = requireEnv('DATABASE_URL');
  const prisma = new PrismaClient({ adapter: createPgAdapter(databaseUrl) });

  try {
    const roleIds = new Map<RoleKey, string>();
    for (const role of ROLES) {
      const saved = await prisma.role.upsert({
        where: { key: role.key },
        update: { name: role.name },
        create: role,
      });
      roleIds.set(role.key, saved.id);
    }

    for (const [key, description, roles] of PERMISSIONS) {
      const permission = await prisma.permission.upsert({
        where: { key },
        update: { description },
        create: { key, description },
      });
      await prisma.rolePermission.createMany({
        data: roles.map((role) => ({ roleId: roleIds.get(role) as string, permissionId: permission.id })),
        skipDuplicates: true,
      });
    }
    console.log(`Roles: ${ROLES.length}. Permissions: ${PERMISSIONS.length}.`);

    const checklist = await loadChecklist(prisma);
    console.log(
      checklist.created
        ? `Checklist version ${checklist.versionNo} loaded from the scoring workbook.`
        : `Checklist version ${checklist.versionNo} is already loaded.`,
    );

    const superAdminRoleId = roleIds.get('SUPER_ADMIN') as string;
    const existing = await prisma.user.count({ where: { roleId: superAdminRoleId } });
    if (existing > 0) {
      console.log('A Super Admin already exists. No account was created or changed.');
      return;
    }

    const name = requireEnv('SEED_SUPER_ADMIN_NAME');
    const email = requireEnv('SEED_SUPER_ADMIN_EMAIL').toLowerCase();
    const password = requireEnv('SEED_SUPER_ADMIN_PASSWORD');
    const rawPhone = process.env.SEED_SUPER_ADMIN_PHONE?.trim();

    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
      throw new Error('SEED_SUPER_ADMIN_EMAIL is not a valid email address');
    }
    if (password.length < MIN_PASSWORD_LENGTH) {
      throw new Error(`SEED_SUPER_ADMIN_PASSWORD must be at least ${MIN_PASSWORD_LENGTH} characters`);
    }
    const phone = rawPhone ? normalizePhone(rawPhone, process.env.DEFAULT_PHONE_COUNTRY_CODE ?? '+91') : null;
    if (rawPhone && !phone) throw new Error('SEED_SUPER_ADMIN_PHONE is not a valid mobile number');

    await prisma.user.create({
      data: {
        name,
        email,
        phone,
        passwordHash: await bcrypt.hash(password, Number(process.env.BCRYPT_COST ?? 12)),
        roleId: superAdminRoleId,
        status: 'ACTIVE',
      },
    });
    console.log(`Super Admin created for ${email}. Remove SEED_SUPER_ADMIN_PASSWORD from the environment now.`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
