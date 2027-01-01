import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ListReportsQuery, Paginated, ReportDeliveryList, ReportList, ReportRow, ReportView, SendReportRequest } from '@hi/contracts';
import { http, type ApiError } from '@/lib/api-client';
import { useInvalidateInspections } from '../inspections/inspections-api';

const reportsKey = (inspectionId: string) => ['inspections', 'reports', inspectionId] as const;
const isBusy = (report: ReportView | undefined) => report?.status === 'QUEUED' || report?.status === 'PROCESSING';

/** An inspection's reports. While one is being created, the list is asked for again every two seconds. */
export function useReports(inspectionId: string) {
  return useQuery<ReportList, ApiError>({
    queryKey: reportsKey(inspectionId),
    queryFn: async ({ signal }) => (await http.get<ReportList>(`/reports/${inspectionId}`, { signal })).data,
    staleTime: 5_000,
    refetchInterval: (query) => (isBusy(query.state.data?.reports[0]) ? 2_000 : false),
  });
}

export function useCreateReport(inspectionId: string) {
  const queryClient = useQueryClient();
  const invalidate = useInvalidateInspections();
  return useMutation<ReportView, ApiError, void>({
    mutationFn: async () => (await http.post<ReportView>(`/reports/generate/${inspectionId}`)).data,
    onSuccess: (report) => {
      // Shown as being created straight away; the list then follows it until it is ready.
      queryClient.setQueryData<ReportList>(reportsKey(inspectionId), (current) =>
        current && {
          ...current,
          canGenerate: false,
          reports: [report, ...current.reports.filter((item) => item.id !== report.id)],
        },
      );
      void invalidate();
    },
  });
}

/** Fetches one version of the PDF. It goes through the API like everything else, so it is never a public link. */
export async function fetchReport(inspectionId: string, versionNo: number): Promise<Blob> {
  const { data } = await http.get<Blob>(`/reports/${inspectionId}/download`, { params: { version: versionNo }, responseType: 'blob', timeout: 120_000 });
  return data;
}

// ---------------------------------------------------------------------------
// The Reports screen, bulk download and emailing a report
// ---------------------------------------------------------------------------

export function useReportRows(query: ListReportsQuery) {
  return useQuery<Paginated<ReportRow>, ApiError>({
    queryKey: ['reports', 'rows', query.page, query.limit, query.q ?? '', query.source ?? ''],
    queryFn: async ({ signal }) => {
      const params: Record<string, string | number> = { page: query.page, limit: query.limit };
      if (query.q) params.q = query.q;
      if (query.source) params.source = query.source;
      return (await http.get<Paginated<ReportRow>>('/reports', { params, signal })).data;
    },
    placeholderData: keepPreviousData,
    staleTime: 15_000,
  });
}

/** One ZIP with the newest finished report of each chosen inspection. */
export async function fetchReportsZip(inspectionIds: string[]): Promise<{ blob: Blob; filename: string }> {
  const response = await http.post<Blob>('/reports/bulk-download', { inspectionIds }, { responseType: 'blob', timeout: 10 * 60_000 });
  const named = /filename="([^"]+)"/.exec(String(response.headers['content-disposition'] ?? ''));
  return { blob: response.data, filename: named?.[1] ?? 'inspection-reports.zip' };
}

const deliveriesKey = (inspectionId: string) => ['inspections', 'report-deliveries', inspectionId] as const;
const isSending = (list: ReportDeliveryList | undefined) => list?.deliveries.some((delivery) => delivery.status === 'QUEUED' || delivery.status === 'SENDING') ?? false;

/** Who the report was emailed to. While one is on its way, the list is asked for again every two seconds. */
export function useReportDeliveries(inspectionId: string, enabled = true) {
  return useQuery<ReportDeliveryList, ApiError>({
    queryKey: deliveriesKey(inspectionId),
    queryFn: async ({ signal }) => (await http.get<ReportDeliveryList>(`/reports/${inspectionId}/deliveries`, { signal })).data,
    enabled,
    staleTime: 5_000,
    refetchInterval: (query) => (isSending(query.state.data) ? 2_000 : false),
  });
}

export function useSendReport(inspectionId: string) {
  const queryClient = useQueryClient();
  return useMutation<ReportDeliveryList, ApiError, SendReportRequest>({
    mutationFn: async (input) => (await http.post<ReportDeliveryList>(`/reports/${inspectionId}/send`, input)).data,
    onSuccess: (list) => {
      queryClient.setQueryData(deliveriesKey(inspectionId), list);
      void queryClient.invalidateQueries({ queryKey: ['reports', 'rows'] });
    },
  });
}
