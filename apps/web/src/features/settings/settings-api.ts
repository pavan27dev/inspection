import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { SPREADSHEET_TYPE, type AppSettings, type ChecklistVersionList, type SettingsView } from '@hi/contracts';
import { http, type ApiError } from '@/lib/api-client';

const SETTINGS = ['settings'] as const;
const CHECKLISTS = ['settings', 'checklist-versions'] as const;

export function useSettings() {
  return useQuery<SettingsView, ApiError>({
    queryKey: SETTINGS,
    queryFn: async ({ signal }) => (await http.get<SettingsView>('/settings', { signal })).data,
    staleTime: 60_000,
  });
}

export function useSaveSettings() {
  const queryClient = useQueryClient();
  return useMutation<SettingsView, ApiError, AppSettings>({
    mutationFn: async (settings) => (await http.put<SettingsView>('/settings', settings)).data,
    onSuccess: (view) => queryClient.setQueryData(SETTINGS, view),
  });
}

export function useTestEmail() {
  return useMutation<void, ApiError, string>({
    mutationFn: async (to) => {
      await http.post('/settings/test-email', { to }, { timeout: 60_000 });
    },
  });
}

export function useChecklistVersions() {
  return useQuery<ChecklistVersionList, ApiError>({
    queryKey: CHECKLISTS,
    queryFn: async ({ signal }) => (await http.get<ChecklistVersionList>('/checklist-versions', { signal })).data,
    staleTime: 60_000,
  });
}

type ChecklistAction = { kind: 'upload'; file: File } | { kind: 'publish'; id: string } | { kind: 'discard'; id: string };

/** Upload a workbook as a draft, publish a draft, or discard one. Each answers with the new list of versions. */
export function useChecklistAction() {
  const queryClient = useQueryClient();
  return useMutation<ChecklistVersionList, ApiError, ChecklistAction>({
    mutationFn: async (action) => {
      if (action.kind === 'upload') {
        // The file itself is the request body, like every other upload.
        return (await http.post<ChecklistVersionList>('/checklist-versions', action.file, { headers: { 'Content-Type': SPREADSHEET_TYPE }, timeout: 120_000 })).data;
      }
      if (action.kind === 'publish') return (await http.post<ChecklistVersionList>(`/checklist-versions/${action.id}/publish`)).data;
      return (await http.delete<ChecklistVersionList>(`/checklist-versions/${action.id}`)).data;
    },
    onSuccess: (list) => {
      queryClient.setQueryData(CHECKLISTS, list);
      // New inspections start from the published checklist, so what the engineer's screens cached is out of date.
      void queryClient.invalidateQueries({ queryKey: ['checklist'] });
    },
  });
}
