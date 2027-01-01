import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  AssignableEngineer,
  AssignInspectionsRequest,
  AssignResult,
  InspectionDetail,
  InspectionListItem,
  ListInspectionsQuery,
  Paginated,
} from '@hi/contracts';
import { http, type ApiError } from '@/lib/api-client';
import { offlineGet } from '@/lib/offline/outbox';

const KEY = ['inspections'] as const;

/** Assigning, cancelling or booking changes lists, counts and dashboards everywhere. */
export function useInvalidateInspections() {
  const queryClient = useQueryClient();
  return () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: KEY }),
      queryClient.invalidateQueries({ queryKey: ['projects'] }),
      queryClient.invalidateQueries({ queryKey: ['b2c'] }),
      queryClient.invalidateQueries({ queryKey: ['super-admin', 'dashboard'] }),
      queryClient.invalidateQueries({ queryKey: ['notifications'] }),
    ]);
}

export function useInspections(query: Partial<ListInspectionsQuery> & { page: number; limit: number }, enabled = true) {
  const params = Object.fromEntries(
    Object.entries(query).filter(([, value]) => value !== undefined && value !== ''),
  ) as Record<string, string | number>;
  return useQuery<Paginated<InspectionListItem>, ApiError>({
    queryKey: [...KEY, 'list', params],
    queryFn: ({ signal }) => offlineGet<Paginated<InspectionListItem>>('/inspections', params, signal),
    placeholderData: keepPreviousData,
    staleTime: 15_000,
    enabled,
  });
}

export function useInspection(id: string) {
  return useQuery<InspectionDetail, ApiError>({
    queryKey: [...KEY, 'detail', id],
    queryFn: ({ signal }) => offlineGet<InspectionDetail>(`/inspections/${id}`, undefined, signal),
    staleTime: 15_000,
  });
}

/** The project's engineers when `projectId` is given, otherwise every active engineer. */
export function useAssignableEngineers(projectId: string | undefined, enabled: boolean) {
  return useQuery<AssignableEngineer[], ApiError>({
    queryKey: [...KEY, 'assignable-engineers', projectId ?? 'all'],
    queryFn: async ({ signal }) =>
      (
        await http.get<AssignableEngineer[]>('/inspections/assignable-engineers', {
          params: projectId ? { projectId } : undefined,
          signal,
        })
      ).data,
    staleTime: 10_000,
    enabled,
  });
}

export function useAssignInspections() {
  const invalidate = useInvalidateInspections();
  return useMutation<AssignResult, ApiError, AssignInspectionsRequest>({
    mutationFn: async (input) => (await http.post<AssignResult>('/inspections/assign', input)).data,
    onSuccess: invalidate,
  });
}

export function useCancelInspection() {
  const invalidate = useInvalidateInspections();
  return useMutation<InspectionDetail, ApiError, string>({
    mutationFn: async (id) => (await http.post<InspectionDetail>(`/inspections/${id}/cancel`)).data,
    onSuccess: invalidate,
  });
}

export function useRestoreInspection() {
  const invalidate = useInvalidateInspections();
  return useMutation<InspectionDetail, ApiError, string>({
    mutationFn: async (id) => (await http.post<InspectionDetail>(`/inspections/${id}/restore`)).data,
    onSuccess: invalidate,
  });
}
