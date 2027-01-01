import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  CreateProjectRequest,
  ListProjectsQuery,
  Paginated,
  ProjectDetail,
  ProjectListItem,
  ProjectStructure,
  ProjectSummary,
  SetProjectAdminsRequest,
  TowerInput,
  UnitNode,
  UpdateProjectRequest,
  UpdateUnitRequest,
  UserOption,
} from '@hi/contracts';
import { http, type ApiError } from '@/lib/api-client';

const KEY = ['projects'] as const;

/** A change to a project can move numbers on its own pages, the inspection lists and the home dashboard. */
export function useInvalidateProjects() {
  const queryClient = useQueryClient();
  return () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: KEY }),
      queryClient.invalidateQueries({ queryKey: ['inspections'] }),
      queryClient.invalidateQueries({ queryKey: ['super-admin', 'dashboard'] }),
      queryClient.invalidateQueries({ queryKey: ['notifications'] }),
    ]);
}

export function useProjects(query: ListProjectsQuery) {
  return useQuery<Paginated<ProjectListItem>, ApiError>({
    queryKey: [...KEY, 'list', query.page, query.limit, query.q ?? '', query.status ?? ''],
    queryFn: async ({ signal }) => {
      const params: Record<string, string | number> = { page: query.page, limit: query.limit };
      if (query.q) params.q = query.q;
      if (query.status) params.status = query.status;
      return (await http.get<Paginated<ProjectListItem>>('/b2b/projects', { params, signal })).data;
    },
    placeholderData: keepPreviousData,
    staleTime: 15_000,
  });
}

export function useProject(id: string) {
  return useQuery<ProjectDetail, ApiError>({
    queryKey: [...KEY, id, 'detail'],
    queryFn: async ({ signal }) => (await http.get<ProjectDetail>(`/b2b/projects/${id}`, { signal })).data,
    staleTime: 15_000,
  });
}

export function useProjectSummary(id: string) {
  return useQuery<ProjectSummary, ApiError>({
    queryKey: [...KEY, id, 'summary'],
    queryFn: async ({ signal }) => (await http.get<ProjectSummary>(`/b2b/projects/${id}/summary`, { signal })).data,
    staleTime: 15_000,
  });
}

export function useProjectStructure(id: string, enabled = true) {
  return useQuery<ProjectStructure, ApiError>({
    queryKey: [...KEY, id, 'structure'],
    queryFn: async ({ signal }) => (await http.get<ProjectStructure>(`/b2b/projects/${id}/structure`, { signal })).data,
    staleTime: 15_000,
    enabled,
  });
}

export function useUserOptions(role: 'admins' | 'engineers', enabled = true) {
  return useQuery<UserOption[], ApiError>({
    queryKey: ['lookups', role],
    queryFn: async ({ signal }) => (await http.get<UserOption[]>(`/lookups/${role}`, { signal })).data,
    staleTime: 30_000,
    enabled,
  });
}

function useProjectMutation<TResult, TInput>(run: (input: TInput) => Promise<TResult>) {
  const invalidate = useInvalidateProjects();
  return useMutation<TResult, ApiError, TInput>({ mutationFn: run, onSuccess: invalidate });
}

export const useCreateProject = () =>
  useProjectMutation<ProjectDetail, CreateProjectRequest>(async (input) => (await http.post<ProjectDetail>('/b2b/projects', input)).data);

export const useUpdateProject = (id: string) =>
  useProjectMutation<ProjectDetail, UpdateProjectRequest>(async (input) => (await http.put<ProjectDetail>(`/b2b/projects/${id}`, input)).data);

export const useDeleteProject = (id: string) =>
  useProjectMutation<void, void>(async () => {
    await http.delete(`/b2b/projects/${id}`);
  });

export const useSetProjectAdmins = (id: string) =>
  useProjectMutation<ProjectDetail, SetProjectAdminsRequest>(
    async (input) => (await http.put<ProjectDetail>(`/b2b/projects/${id}/admins`, input)).data,
  );

export const useSetProjectEngineers = (id: string) =>
  useProjectMutation<ProjectDetail, string[]>(
    async (engineerIds) => (await http.put<ProjectDetail>(`/b2b/projects/${id}/engineers`, { engineerIds })).data,
  );

export const useAddTower = (projectId: string) =>
  useProjectMutation<ProjectStructure, TowerInput>(
    async (input) => (await http.post<ProjectStructure>(`/b2b/projects/${projectId}/towers`, input)).data,
  );

export const useRenameTower = () =>
  useProjectMutation<ProjectStructure, { towerId: string; name: string }>(
    async ({ towerId, name }) => (await http.put<ProjectStructure>(`/b2b/towers/${towerId}`, { name })).data,
  );

export const useDeleteTower = () =>
  useProjectMutation<ProjectStructure, string>(async (towerId) => (await http.delete<ProjectStructure>(`/b2b/towers/${towerId}`)).data);

export const useAddFloor = () =>
  useProjectMutation<ProjectStructure, { towerId: string; units: number }>(
    async ({ towerId, units }) => (await http.post<ProjectStructure>(`/b2b/towers/${towerId}/floors`, { units })).data,
  );

export const useDeleteFloor = () =>
  useProjectMutation<ProjectStructure, string>(async (floorId) => (await http.delete<ProjectStructure>(`/b2b/floors/${floorId}`)).data);

export const useAddUnit = () =>
  useProjectMutation<ProjectStructure, { floorId: string; unitNumber?: string }>(
    async ({ floorId, unitNumber }) =>
      (await http.post<ProjectStructure>(`/b2b/floors/${floorId}/units`, unitNumber ? { unitNumber } : {})).data,
  );

export const useUpdateUnit = () =>
  useProjectMutation<UnitNode, { unitId: string; input: UpdateUnitRequest }>(
    async ({ unitId, input }) => (await http.put<UnitNode>(`/b2b/units/${unitId}`, input)).data,
  );

export const useDeleteUnit = () =>
  useProjectMutation<ProjectStructure, string>(async (unitId) => (await http.delete<ProjectStructure>(`/b2b/units/${unitId}`)).data);

/** Uploads or replaces the logo. The image itself is the request body. */
export const useSetProjectLogo = (id: string) =>
  useProjectMutation<ProjectDetail, Blob>(
    async (image) =>
      (await http.put<ProjectDetail>(`/b2b/projects/${id}/logo`, image, { headers: { 'Content-Type': image.type || 'image/jpeg' }, timeout: 60_000 })).data,
  );

export const useRemoveProjectLogo = (id: string) =>
  useProjectMutation<ProjectDetail, void>(async () => (await http.delete<ProjectDetail>(`/b2b/projects/${id}/logo`)).data);
