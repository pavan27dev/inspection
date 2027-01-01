import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { AnswerInput, ChecklistInfo, ChecklistProgress, PhotoView, SpaceDetail, SpaceInput } from '@hi/contracts';
import { http, type ApiError } from '@/lib/api-client';
import {
  discardQueuedPhoto,
  offlineGet,
  PENDING_PHOTO_PREFIX,
  saveAnswersOrQueue,
  uploadPhotoOrQueue,
  withQueuedChanges,
  type PhotoOutcome,
  type SaveOutcome,
} from '@/lib/offline/outbox';
import { useInvalidateInspections } from '../inspections/inspections-api';

const progressKey = (inspectionId: string) => ['inspections', 'checklist', inspectionId] as const;
const spaceKey = (spaceId: string) => ['inspections', 'space', spaceId] as const;

export function useChecklistInfo(enabled: boolean) {
  return useQuery<ChecklistInfo, ApiError>({
    queryKey: ['checklist', 'current'],
    queryFn: ({ signal }) => offlineGet<ChecklistInfo>('/checklists/current', undefined, signal),
    staleTime: 5 * 60_000,
    enabled,
  });
}

export function useChecklistProgress(inspectionId: string, enabled = true) {
  return useQuery<ChecklistProgress, ApiError>({
    queryKey: progressKey(inspectionId),
    queryFn: ({ signal }) => offlineGet<ChecklistProgress>(`/inspections/${inspectionId}/checklist`, undefined, signal),
    staleTime: 10_000,
    enabled,
  });
}

export function useSpace(spaceId: string) {
  return useQuery<SpaceDetail, ApiError>({
    queryKey: spaceKey(spaceId),
    // What is still waiting to be sent from this phone is laid over what the server last knew.
    queryFn: async ({ signal }) => withQueuedChanges(await offlineGet<SpaceDetail>(`/inspection-spaces/${spaceId}`, undefined, signal)),
    staleTime: 10_000,
  });
}

/** Every change to an inspection's checklist returns the new progress; lists and dashboards follow. */
function useProgressMutation<TInput>(inspectionId: string, run: (input: TInput) => Promise<ChecklistProgress>) {
  const queryClient = useQueryClient();
  const invalidate = useInvalidateInspections();
  return useMutation<ChecklistProgress, ApiError, TInput>({
    mutationFn: run,
    onSuccess: async (progress) => {
      await invalidate();
      queryClient.setQueryData(progressKey(inspectionId), progress);
    },
  });
}

/** `spaces` is left out for a re-inspection, which takes its spaces from the inspection it follows. */
export const useStartInspection = (inspectionId: string) =>
  useProgressMutation<SpaceInput[] | undefined>(inspectionId, async (spaces) =>
    (await http.post<ChecklistProgress>(`/inspections/${inspectionId}/start`, spaces ? { spaces } : {})).data,
  );

export const useAddSpace = (inspectionId: string) =>
  useProgressMutation<SpaceInput>(inspectionId, async (input) =>
    (await http.post<ChecklistProgress>(`/inspections/${inspectionId}/spaces`, input)).data,
  );

export const useRenameSpace = (inspectionId: string) =>
  useProgressMutation<{ spaceId: string; name: string }>(inspectionId, async ({ spaceId, name }) =>
    (await http.put<ChecklistProgress>(`/inspection-spaces/${spaceId}`, { name })).data,
  );

export const useRemoveSpace = (inspectionId: string) =>
  useProgressMutation<string>(inspectionId, async (spaceId) =>
    (await http.delete<ChecklistProgress>(`/inspection-spaces/${spaceId}`)).data,
  );

export const useSubmitInspection = (inspectionId: string) =>
  useProgressMutation<void>(inspectionId, async () =>
    (await http.post<ChecklistProgress>(`/inspections/${inspectionId}/submit`)).data,
  );

export const useApproveInspection = (inspectionId: string) =>
  useProgressMutation<void>(inspectionId, async () =>
    (await http.post<ChecklistProgress>(`/inspections/${inspectionId}/approve`)).data,
  );

export const useReturnInspection = (inspectionId: string) =>
  useProgressMutation<string>(inspectionId, async (note) =>
    (await http.post<ChecklistProgress>(`/inspections/${inspectionId}/return`, { note })).data,
  );

/** Loads a space in the background so it can be opened later without a connection. */
export async function keepSpaceForOffline(spaceId: string): Promise<void> {
  await offlineGet<SpaceDetail>(`/inspection-spaces/${spaceId}`).catch(() => undefined);
}

/**
 * Saves answers in one space. The chosen answer shows at once; the score, the space's
 * totals and the rating are filled in from the server's reply, which is the only place
 * they are calculated. Without a connection the answers are kept on the phone and sent
 * later; until then they show without a score. If the server refuses a save, the screen
 * goes back to what the server holds.
 */
export function useSaveAnswers(spaceId: string, inspectionId: string) {
  const queryClient = useQueryClient();
  return useMutation<SaveOutcome, ApiError, AnswerInput[], { previous: SpaceDetail | undefined }>({
    mutationFn: (answers) => saveAnswersOrQueue(inspectionId, spaceId, answers),
    onMutate: async (answers) => {
      await queryClient.cancelQueries({ queryKey: spaceKey(spaceId) });
      const previous = queryClient.getQueryData<SpaceDetail>(spaceKey(spaceId));
      const sent = new Map(answers.map((answer) => [answer.questionId, answer]));
      queryClient.setQueryData<SpaceDetail>(spaceKey(spaceId), (current) => {
        if (!current) return current;
        let answeredCount = current.answeredCount;
        const parameters = current.parameters.map((parameter) => ({
          ...parameter,
          questions: parameter.questions.map((question) => {
            const answer = sent.get(question.id);
            if (!answer) return question;
            if (answer.choice === null && question.answer) answeredCount--;
            if (answer.choice !== null && !question.answer) answeredCount++;
            return {
              ...question,
              answer:
                answer.choice === null
                  ? null
                  : {
                      questionId: question.id,
                      choice: answer.choice,
                      defectLevel: answer.defectLevel ?? null,
                      remarks: answer.remarks === undefined ? (question.answer?.remarks ?? null) : answer.remarks,
                      score: null,
                      maxScore: null,
                    },
            };
          }),
        }));
        return { ...current, answeredCount, parameters };
      });
      return { previous };
    },
    onSuccess: (outcome) => {
      // Kept on the phone: the screen already shows the answer, and the score arrives after syncing.
      if (outcome.queued) return;
      const { result } = outcome;
      const saved = new Map(result.answers.map((item) => [item.questionId, item.answer]));
      queryClient.setQueryData<SpaceDetail>(spaceKey(spaceId), (current) =>
        current && {
          ...current,
          ...result.space,
          parameters: current.parameters.map((parameter) => ({
            ...parameter,
            questions: parameter.questions.map((question) =>
              saved.has(question.id) ? { ...question, answer: saved.get(question.id) ?? null } : question,
            ),
          })),
        },
      );
      void queryClient.invalidateQueries({ queryKey: progressKey(inspectionId) });
      // In a re-inspection every answer can change what was fixed and what is still open.
      void queryClient.invalidateQueries({ queryKey: ['inspections', 'comparison', inspectionId] });
    },
    onError: (_error, _answers, context) => {
      if (context?.previous) queryClient.setQueryData(spaceKey(spaceId), context.previous);
      void queryClient.invalidateQueries({ queryKey: spaceKey(spaceId) });
    },
  });
}

function setPhotos(queryClient: ReturnType<typeof useQueryClient>, spaceId: string, questionId: string, change: (photos: PhotoView[]) => PhotoView[]) {
  queryClient.setQueryData<SpaceDetail>(spaceKey(spaceId), (current) =>
    current && {
      ...current,
      parameters: current.parameters.map((parameter) => ({
        ...parameter,
        questions: parameter.questions.map((question) =>
          question.id === questionId ? { ...question, photos: change(question.photos) } : question,
        ),
      })),
    },
  );
}

/** Attaches a photo to a question, or keeps it on the phone until there is a connection. */
export function useUploadPhoto(spaceId: string, inspectionId: string) {
  const queryClient = useQueryClient();
  return useMutation<PhotoOutcome, ApiError, { questionId: string; blob: Blob }>({
    mutationFn: ({ questionId, blob }) => uploadPhotoOrQueue(inspectionId, spaceId, questionId, blob),
    onSuccess: (outcome, { questionId }) => setPhotos(queryClient, spaceId, questionId, (photos) => [...photos, outcome.photo]),
  });
}

export function useRemovePhoto(spaceId: string) {
  const queryClient = useQueryClient();
  return useMutation<void, ApiError, { questionId: string; photoId: string }>({
    mutationFn: async ({ photoId }) => {
      if (photoId.startsWith(PENDING_PHOTO_PREFIX)) await discardQueuedPhoto(photoId);
      else await http.delete(`/inspection-photos/${photoId}`);
    },
    onSuccess: (_result, { questionId, photoId }) =>
      setPhotos(queryClient, spaceId, questionId, (photos) => photos.filter((photo) => photo.id !== photoId)),
  });
}
