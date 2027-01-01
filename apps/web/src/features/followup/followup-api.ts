import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  AiDecisionRequest,
  AiDecisionResult,
  AiSuggestionView,
  AppInfo,
  InspectionDetail,
  ReinspectionComparison,
  SpaceDetail,
  WaterParameter,
  WaterQuality,
} from '@hi/contracts';
import { http, type ApiError } from '@/lib/api-client';
import { offlineGet } from '@/lib/offline/outbox';
import { useInvalidateInspections } from '../inspections/inspections-api';

const waterKey = (inspectionId: string) => ['inspections', 'water', inspectionId] as const;
const spaceKey = (spaceId: string) => ['inspections', 'space', spaceId] as const;

/** True when the server has an AI provider set up. The screens offer suggestions only then. */
export function useAiEnabled(): boolean {
  const { data } = useQuery<AppInfo, ApiError>({
    queryKey: ['app-info'],
    queryFn: async ({ signal }) => (await http.get<AppInfo>('/app-info', { signal })).data,
    staleTime: Infinity,
  });
  return data?.aiSuggestions ?? false;
}

// ---------------------------------------------------------------------------
// Water quality
// ---------------------------------------------------------------------------

export function useWater(inspectionId: string, enabled = true) {
  return useQuery<WaterQuality, ApiError>({
    queryKey: waterKey(inspectionId),
    // Readable without a connection once it has been opened; recording a reading needs one.
    queryFn: ({ signal }) => offlineGet<WaterQuality>(`/inspections/${inspectionId}/water`, undefined, signal),
    staleTime: 15_000,
    enabled,
  });
}

function useWaterMutation<TInput>(inspectionId: string, run: (input: TInput) => Promise<WaterQuality>) {
  const queryClient = useQueryClient();
  return useMutation<WaterQuality, ApiError, TInput>({
    mutationFn: run,
    onSuccess: (water) => queryClient.setQueryData(waterKey(inspectionId), water),
  });
}

const slug = (parameter: WaterParameter) => parameter.toLowerCase();

export const useSetWaterValue = (inspectionId: string) =>
  useWaterMutation<{ parameter: WaterParameter; value: number | null }>(inspectionId, async ({ parameter, value }) =>
    (await http.put<WaterQuality>(`/inspections/${inspectionId}/water/${slug(parameter)}`, { value })).data,
  );

export const useSetWaterImage = (inspectionId: string) =>
  useWaterMutation<{ parameter: WaterParameter; blob: Blob }>(inspectionId, async ({ parameter, blob }) =>
    (
      await http.put<WaterQuality>(`/inspections/${inspectionId}/water/${slug(parameter)}/image`, blob, {
        headers: { 'Content-Type': blob.type || 'image/jpeg' },
        timeout: 60_000,
      })
    ).data,
  );

export const useRemoveWaterImage = (inspectionId: string) =>
  useWaterMutation<WaterParameter>(inspectionId, async (parameter) =>
    (await http.delete<WaterQuality>(`/inspections/${inspectionId}/water/${slug(parameter)}/image`)).data,
  );

/** The address of a reading's picture. The upload time is added so a replaced picture is fetched again. */
export const waterImagePath = (inspectionId: string, parameter: WaterParameter, uploadedAt: string) =>
  `/inspections/${inspectionId}/water/${slug(parameter)}/image?v=${encodeURIComponent(uploadedAt)}`;

// ---------------------------------------------------------------------------
// Re-inspection
// ---------------------------------------------------------------------------

export function useRequestReinspection(inspectionId: string) {
  const invalidate = useInvalidateInspections();
  return useMutation<InspectionDetail, ApiError, string>({
    mutationFn: async (note) => (await http.post<InspectionDetail>(`/inspections/${inspectionId}/reinspection`, { note })).data,
    onSuccess: invalidate,
  });
}

export function useComparison(inspectionId: string, enabled: boolean) {
  return useQuery<ReinspectionComparison, ApiError>({
    queryKey: ['inspections', 'comparison', inspectionId],
    queryFn: async ({ signal }) => (await http.get<ReinspectionComparison>(`/inspections/${inspectionId}/comparison`, { signal })).data,
    staleTime: 10_000,
    enabled,
  });
}

// ---------------------------------------------------------------------------
// AI suggestions
// ---------------------------------------------------------------------------

/** Puts a suggestion on its photo in the space that is on screen. */
function setSuggestion(queryClient: ReturnType<typeof useQueryClient>, spaceId: string, suggestion: AiSuggestionView) {
  queryClient.setQueryData<SpaceDetail>(spaceKey(spaceId), (current) =>
    current && {
      ...current,
      parameters: current.parameters.map((parameter) => ({
        ...parameter,
        questions: parameter.questions.map((question) =>
          question.photos.some((photo) => photo.id === suggestion.photoId)
            ? { ...question, photos: question.photos.map((photo) => (photo.id === suggestion.photoId ? { ...photo, suggestion } : photo)) }
            : question,
        ),
      })),
    },
  );
}

/** Asks the AI what one photo shows. This never answers the question. */
export function useAskAi(spaceId: string) {
  const queryClient = useQueryClient();
  return useMutation<AiSuggestionView, ApiError, string>({
    mutationFn: async (photoId) => (await http.post<AiSuggestionView>(`/inspection-photos/${photoId}/suggestion`, undefined, { timeout: 90_000 })).data,
    onSuccess: (suggestion) => setSuggestion(queryClient, spaceId, suggestion),
  });
}

/** The engineer's decision. Accepting or editing saves the answer; the new scores come back with it. */
export function useDecideSuggestion(spaceId: string, inspectionId: string) {
  const queryClient = useQueryClient();
  return useMutation<AiDecisionResult, ApiError, { suggestionId: string; input: AiDecisionRequest }>({
    mutationFn: async ({ suggestionId, input }) =>
      (await http.post<AiDecisionResult>(`/ai-suggestions/${suggestionId}/decision`, input)).data,
    onSuccess: ({ suggestion, saved }) => {
      setSuggestion(queryClient, spaceId, suggestion);
      if (!saved) return;
      const answers = new Map(saved.answers.map((item) => [item.questionId, item.answer]));
      queryClient.setQueryData<SpaceDetail>(spaceKey(spaceId), (current) =>
        current && {
          ...current,
          ...saved.space,
          parameters: current.parameters.map((parameter) => ({
            ...parameter,
            questions: parameter.questions.map((question) =>
              answers.has(question.id) ? { ...question, answer: answers.get(question.id) ?? null } : question,
            ),
          })),
        },
      );
      void queryClient.invalidateQueries({ queryKey: ['inspections', 'checklist', inspectionId] });
      void queryClient.invalidateQueries({ queryKey: ['inspections', 'comparison', inspectionId] });
    },
  });
}
