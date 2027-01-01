import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type { DashboardQuery, SuperAdminDashboard } from '@hi/contracts';
import { http, type ApiError } from '@/lib/api-client';

async function fetchSuperAdminDashboard(query: DashboardQuery, signal: AbortSignal): Promise<SuperAdminDashboard> {
  const params: Record<string, string> = { range: query.range };
  if (query.range === 'custom' && query.from && query.to) {
    params.from = query.from;
    params.to = query.to;
  }
  const { data } = await http.get<SuperAdminDashboard>('/super-admin/dashboard', { params, signal });
  return data;
}

export function useSuperAdminDashboard(query: DashboardQuery) {
  return useQuery<SuperAdminDashboard, ApiError>({
    queryKey: ['super-admin', 'dashboard', query.range, query.from ?? null, query.to ?? null],
    queryFn: ({ signal }) => fetchSuperAdminDashboard(query, signal),
    // Keep showing the previous figures while a new range loads, instead of flashing a skeleton.
    placeholderData: keepPreviousData,
    staleTime: 30_000,
    // Other people are working in the system: refresh quietly once a minute while the tab is visible.
    refetchInterval: 60_000,
  });
}
