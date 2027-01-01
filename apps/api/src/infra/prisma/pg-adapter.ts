import { PrismaPg } from '@prisma/adapter-pg';

/**
 * Every connection the application opens runs with its session timezone set to UTC.
 *
 * The Prisma PostgreSQL adapter sends and reads timestamps as UTC wall-clock values.
 * On a server whose default timezone is something else (a PostgreSQL installed on a
 * laptop takes the operating system's), those values would be stored hours away from
 * the real instant and disagree with anything the database stamps itself.
 * Pinning the session removes the dependency on how the server was set up.
 */
export function createPgAdapter(connectionString: string, max?: number): PrismaPg {
  return new PrismaPg({ connectionString, max, options: '-c TimeZone=UTC' });
}
