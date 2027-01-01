import bcrypt from 'bcryptjs';
import type { PrismaService } from '../../src/infra/prisma/prisma.service.js';

export const TEST_PASSWORD = 'Correct-Horse-Battery-9';

type RoleKey = 'SUPER_ADMIN' | 'ADMIN' | 'ENGINEER';
type InspectionStatus =
  | 'NOT_ASSIGNED'
  | 'ASSIGNED'
  | 'IN_PROGRESS'
  | 'SUBMITTED'
  | 'UNDER_REVIEW'
  | 'COMPLETED'
  | 'REINSPECTION_REQUIRED'
  | 'CANCELLED';

let passwordHash: string | undefined;

export async function createRoles(prisma: PrismaService): Promise<Record<RoleKey, string>> {
  const roles = await Promise.all(
    (
      [
        ['SUPER_ADMIN', 'Super Admin'],
        ['ADMIN', 'Admin'],
        ['ENGINEER', 'Engineer'],
      ] as const
    ).map(([key, name]) => prisma.role.create({ data: { key, name } })),
  );
  return Object.fromEntries(roles.map((role) => [role.key, role.id])) as Record<RoleKey, string>;
}

export async function createUser(
  prisma: PrismaService,
  roleId: string,
  data: { name: string; email: string; phone?: string; status?: 'ACTIVE' | 'INVITED' | 'DEACTIVATED' },
) {
  passwordHash ??= await bcrypt.hash(TEST_PASSWORD, 4);
  return prisma.user.create({
    data: {
      name: data.name,
      email: data.email.toLowerCase(),
      phone: data.phone ?? null,
      status: data.status ?? 'ACTIVE',
      passwordHash,
      roleId,
    },
  });
}

/** Creates a project with towers, floors and units. `towers` maps a tower name to units per floor, floor by floor. */
export async function createProject(
  prisma: PrismaService,
  data: {
    code: string;
    name: string;
    city: string;
    type: 'VILLA' | 'APARTMENT' | 'BOTH';
    createdAt: Date;
    towers: Record<string, number[]>;
  },
) {
  const project = await prisma.project.create({
    data: {
      code: data.code,
      name: data.name,
      type: data.type,
      address: `${data.name}, ${data.city}`,
      pinCode: '560001',
      city: data.city,
      state: 'Karnataka',
      createdAt: data.createdAt,
    },
  });

  const units = new Map<string, string>();
  let towerOrder = 0;
  for (const [towerName, floors] of Object.entries(data.towers)) {
    const tower = await prisma.tower.create({
      data: { projectId: project.id, name: towerName, sortOrder: towerOrder++ },
    });
    for (const [index, unitCount] of floors.entries()) {
      const floorNumber = index + 1;
      const floor = await prisma.floor.create({ data: { towerId: tower.id, floorNumber } });
      for (let position = 1; position <= unitCount; position++) {
        const unitNumber = `${floorNumber}${String(position).padStart(2, '0')}`;
        const unit = await prisma.unit.create({
          data: { projectId: project.id, floorId: floor.id, unitNumber, unitType: '2 BHK', bedrooms: 2 },
        });
        units.set(`${towerName}/${unitNumber}`, unit.id);
      }
    }
  }
  return { project, units };
}

export async function createBooking(
  prisma: PrismaService,
  data: { code: string; customerName: string; phone: string; city: string; locality?: string; inspectionDate: Date },
) {
  const customer = await prisma.b2cCustomer.create({ data: { name: data.customerName, phone: data.phone } });
  return prisma.b2cBooking.create({
    data: {
      bookingCode: data.code,
      customerId: customer.id,
      address: `12 Main Road, ${data.city}`,
      locality: data.locality ?? null,
      city: data.city,
      state: 'Karnataka',
      pinCode: '560034',
      propertyType: 'BHK_2',
      sizeSqft: 1150,
      inspectionDate: data.inspectionDate,
    },
  });
}

export async function createInspection(
  prisma: PrismaService,
  data: {
    code: string;
    status: InspectionStatus;
    unitId?: string;
    bookingId?: string;
    scheduledAt?: Date | null;
    createdAt?: Date;
    completedAt?: Date;
    overallRating?: number;
    engineerId?: string;
  },
) {
  const inspection = await prisma.inspection.create({
    data: {
      code: data.code,
      source: data.unitId ? 'B2B' : 'B2C',
      unitId: data.unitId ?? null,
      bookingId: data.bookingId ?? null,
      status: data.status,
      scheduledAt: data.scheduledAt ?? null,
      createdAt: data.createdAt,
      completedAt: data.completedAt ?? null,
      overallRating: data.overallRating ?? null,
    },
  });
  if (data.engineerId) {
    await prisma.inspectionAssignment.create({
      data: { inspectionId: inspection.id, engineerId: data.engineerId },
    });
  }
  return inspection;
}
