import type { Prisma } from '../../generated/prisma/client.js';
import type { RequestUser } from '../request.types.js';

/**
 * What each role may see. Every list and every lookup by id goes through one of
 * these filters, so a record outside the caller's scope is simply not found.
 *
 * - Super Admin: everything.
 * - Admin: the projects they are assigned to, and the B2C bookings assigned to them.
 * - Engineer: the projects they work on, and only the inspections currently assigned to them.
 */
export function projectScope(user: RequestUser): Prisma.ProjectWhereInput {
  switch (user.role) {
    case 'SUPER_ADMIN':
      return {};
    case 'ADMIN':
      return { admins: { some: { userId: user.id } } };
    case 'ENGINEER':
      return { engineers: { some: { userId: user.id } } };
  }
}

export function bookingScope(user: RequestUser): Prisma.B2cBookingWhereInput {
  switch (user.role) {
    case 'SUPER_ADMIN':
      return {};
    case 'ADMIN':
      return { assignedAdminId: user.id };
    case 'ENGINEER':
      return { inspections: { some: { assignments: { some: { engineerId: user.id, unassignedAt: null } } } } };
  }
}

export function inspectionScope(user: RequestUser): Prisma.InspectionWhereInput {
  switch (user.role) {
    case 'SUPER_ADMIN':
      return {};
    case 'ADMIN':
      return {
        OR: [
          { unit: { project: { admins: { some: { userId: user.id } } } } },
          { booking: { assignedAdminId: user.id } },
        ],
      };
    case 'ENGINEER':
      return { assignments: { some: { engineerId: user.id, unassignedAt: null } } };
  }
}
