import { Prisma } from '../../generated/prisma/client.js';
import type { RequestUser } from '../request.types.js';

/**
 * The scope rules of scope.ts, for hand-written SQL. Each returns a condition starting with AND
 * (or nothing, for a Super Admin), to be placed after the other conditions of a query.
 */

/** For a query that reads inspections as `i`. Says the same as inspectionScope. */
export function inspectionScopeSql(user: RequestUser): Prisma.Sql {
  switch (user.role) {
    case 'SUPER_ADMIN':
      return Prisma.empty;
    case 'ADMIN':
      return Prisma.sql`AND (
        EXISTS (SELECT 1 FROM units su JOIN project_admins spa ON spa.project_id = su.project_id WHERE su.id = i.unit_id AND spa.user_id = ${user.id}::uuid)
        OR EXISTS (SELECT 1 FROM b2c_bookings sb WHERE sb.id = i.booking_id AND sb.assigned_admin_id = ${user.id}::uuid)
      )`;
    case 'ENGINEER':
      return Prisma.sql`AND EXISTS (
        SELECT 1 FROM inspection_assignments sa WHERE sa.inspection_id = i.id AND sa.engineer_id = ${user.id}::uuid AND sa.unassigned_at IS NULL
      )`;
  }
}

/** For a query that reads projects as `p`. Says the same as projectScope. */
export function projectScopeSql(user: RequestUser): Prisma.Sql {
  switch (user.role) {
    case 'SUPER_ADMIN':
      return Prisma.empty;
    case 'ADMIN':
      return Prisma.sql`AND EXISTS (SELECT 1 FROM project_admins spa WHERE spa.project_id = p.id AND spa.user_id = ${user.id}::uuid)`;
    case 'ENGINEER':
      return Prisma.sql`AND EXISTS (SELECT 1 FROM project_engineers spe WHERE spe.project_id = p.id AND spe.user_id = ${user.id}::uuid)`;
  }
}
