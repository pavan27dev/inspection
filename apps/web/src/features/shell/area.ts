import { useQuery } from '@tanstack/react-query';
import type { AppInfo } from '@hi/contracts';
import { http, type ApiError } from '@/lib/api-client';
import { areaPathFor, useCurrentUser } from '../auth/auth-context';

/** The signed-in user's own area ("/super-admin" or "/admin"), for links between shared screens. */
export function useAreaPath(): string {
  return areaPathFor(useCurrentUser().role);
}

const BROWSER_TIMEZONE = Intl.DateTimeFormat().resolvedOptions().timeZone;

/**
 * The timezone the business works in. Dates on every screen are shown in it,
 * so an inspection at 10:00 reads 10:00 wherever the viewer happens to be.
 */
export function useTimezone(): string {
  const { data } = useQuery<AppInfo, ApiError>({
    queryKey: ['app-info'],
    queryFn: async ({ signal }) => (await http.get<AppInfo>('/app-info', { signal })).data,
    staleTime: Infinity,
  });
  return data?.timezone ?? BROWSER_TIMEZONE;
}
