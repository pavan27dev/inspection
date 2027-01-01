import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type { AdminDashboard, AnalyticsQuery, AnalyticsView } from '@hi/contracts';
import { http, type ApiError } from '@/lib/api-client';

export function useAnalytics(query: AnalyticsQuery) {
  return useQuery<AnalyticsView, ApiError>({
    queryKey: ['analytics', query.range, query.from ?? null, query.to ?? null, query.source ?? null, query.projectId ?? null],
    queryFn: async ({ signal }) => {
      const params: Record<string, string> = { range: query.range };
      if (query.range === 'custom' && query.from && query.to) {
        params.from = query.from;
        params.to = query.to;
      }
      if (query.source) params.source = query.source;
      if (query.projectId) params.projectId = query.projectId;
      return (await http.get<AnalyticsView>('/analytics', { params, signal })).data;
    },
    // Keep showing the previous figures while a new filter loads, instead of flashing a skeleton.
    placeholderData: keepPreviousData,
    staleTime: 30_000,
  });
}

export function useAdminDashboard() {
  return useQuery<AdminDashboard, ApiError>({
    queryKey: ['admin', 'dashboard'],
    queryFn: async ({ signal }) => (await http.get<AdminDashboard>('/admin/dashboard', { signal })).data,
    staleTime: 30_000,
    // Engineers submit work through the day: refresh quietly once a minute while the tab is visible.
    refetchInterval: 60_000,
  });
}
