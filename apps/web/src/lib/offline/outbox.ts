import type { AuthUser, PhotoView, SaveAnswersResult, SpaceDetail } from '@hi/contracts';
import { useSyncExternalStore } from 'react';
import { ApiError, hasAccessToken, http, refreshSession } from '../api-client';
import { offlineDb, type QueuedAnswer, type QueuedPhoto } from './db';

const USER_KEY = 'hi.offline-user';

/** True when the request never reached the server, as opposed to the server refusing it. */
export const isNetworkError = (error: unknown) => error instanceof ApiError && error.status === 0;

// ---------------------------------------------------------------------------
// Who the offline data belongs to
// ---------------------------------------------------------------------------

let offlineUserId: string | null = null;

/**
 * Called whenever the signed-in user is known. Only engineers work offline, so only an
 * engineer's profile (name and role, never a password or token) is remembered on the device.
 */
export function setOfflineUser(user: AuthUser | null): void {
  offlineUserId = user?.role === 'ENGINEER' ? user.id : null;
  try {
    if (user?.role === 'ENGINEER') localStorage.setItem(USER_KEY, JSON.stringify(user));
    else if (user) localStorage.removeItem(USER_KEY);
  } catch {
    // Private browsing can refuse storage. Offline start-up is then unavailable; nothing else changes.
  }
  void refreshCounts();
}

/** The engineer who last signed in on this device, for opening the app without a connection. */
export function rememberedOfflineUser(): AuthUser | null {
  try {
    const raw = localStorage.getItem(USER_KEY);
    const user = raw ? (JSON.parse(raw) as AuthUser) : null;
    return user?.role === 'ENGINEER' ? user : null;
  } catch {
    return null;
  }
}

/** On sign-out: forget the profile and erase the saved screens. Answers still waiting to be sent are kept. */
export async function forgetOfflineUser(): Promise<void> {
  offlineUserId = null;
  try {
    localStorage.removeItem(USER_KEY);
  } catch {
    // See setOfflineUser.
  }
  await offlineDb.clearResponses().catch(() => undefined);
  setState({ pendingAnswers: 0, pendingPhotos: 0, lastError: null });
}

// ---------------------------------------------------------------------------
// Status shown in the banner
// ---------------------------------------------------------------------------

export interface OfflineState {
  online: boolean;
  pendingAnswers: number;
  pendingPhotos: number;
  syncing: boolean;
  /** Why the last attempt to send could not finish, when the server refused something. */
  lastError: string | null;
}

let state: OfflineState = {
  online: typeof navigator === 'undefined' ? true : navigator.onLine,
  pendingAnswers: 0,
  pendingPhotos: 0,
  syncing: false,
  lastError: null,
};
const listeners = new Set<() => void>();

function setState(patch: Partial<OfflineState>): void {
  state = { ...state, ...patch };
  for (const listener of listeners) listener();
}

export function useOfflineState(): OfflineState {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => state,
  );
}

export async function refreshCounts(): Promise<void> {
  if (!offlineUserId) return setState({ pendingAnswers: 0, pendingPhotos: 0 });
  try {
    const [answers, photos] = await Promise.all([offlineDb.listAnswers(offlineUserId), offlineDb.listPhotos(offlineUserId)]);
    setState({ pendingAnswers: answers.length, pendingPhotos: photos.length });
  } catch {
    // Without IndexedDB there is nothing waiting.
  }
}

/** Marks the connection as lost or back, from what a request just showed. */
export function noteConnection(reachable: boolean): void {
  if (state.online !== reachable) setState({ online: reachable });
}

// ---------------------------------------------------------------------------
// Reading: last known answer from the server when it cannot be reached
// ---------------------------------------------------------------------------

/**
 * A GET that an engineer can repeat offline. The server's answer is saved each time; when
 * the server cannot be reached, the saved answer is returned instead.
 */
export async function offlineGet<T>(url: string, params?: Record<string, string | number>, signal?: AbortSignal): Promise<T> {
  const userId = offlineUserId;
  const cacheKey = params ? `${url}?${new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)])).toString()}` : url;
  try {
    const { data } = await http.get<T>(url, { params, signal });
    noteConnection(true);
    if (userId) void offlineDb.putResponse(userId, cacheKey, data).catch(() => undefined);
    return data;
  } catch (error) {
    if (!userId || !isNetworkError(error)) throw error;
    noteConnection(false);
    const saved = await offlineDb.getResponse<T>(userId, cacheKey).catch(() => undefined);
    if (saved === undefined) {
      throw new ApiError(0, { code: 'NETWORK' }, 'You are offline and this screen was not opened on this device before. Connect to load it.');
    }
    return saved;
  }
}

/** Lays the answers and photos still waiting to be sent over a space as the server last knew it. */
export async function withQueuedChanges(space: SpaceDetail): Promise<SpaceDetail> {
  if (!offlineUserId) return space;
  const [answers, photos] = await Promise.all([
    offlineDb.listAnswers(offlineUserId).catch(() => [] as QueuedAnswer[]),
    offlineDb.listPhotos(offlineUserId).catch(() => [] as QueuedPhoto[]),
  ]);
  const queued = new Map(answers.filter((entry) => entry.spaceId === space.id).map((entry) => [entry.input.questionId, entry.input]));
  const waiting = photos.filter((photo) => photo.spaceId === space.id);
  if (queued.size === 0 && waiting.length === 0) return space;

  let answeredCount = space.answeredCount;
  const parameters = space.parameters.map((parameter) => ({
    ...parameter,
    questions: parameter.questions.map((question) => {
      const input = queued.get(question.id);
      const extra = waiting.filter((photo) => photo.questionId === question.id).map(pendingPhotoView);
      if (!input && extra.length === 0) return question;
      let answer = question.answer;
      if (input) {
        if (input.choice === null) {
          if (answer) answeredCount--;
          answer = null;
        } else {
          if (!answer) answeredCount++;
          answer = {
            questionId: question.id,
            choice: input.choice,
            defectLevel: input.defectLevel ?? null,
            remarks: input.remarks === undefined ? (answer?.remarks ?? null) : input.remarks,
            score: null,
            maxScore: null,
          };
        }
      }
      return { ...question, answer, photos: [...question.photos, ...extra] };
    }),
  }));
  return { ...space, answeredCount, parameters };
}

export const PENDING_PHOTO_PREFIX = 'pending:';
export const pendingPhotoView = (photo: QueuedPhoto): PhotoView => ({
  id: `${PENDING_PHOTO_PREFIX}${photo.clientId}`,
  sizeBytes: photo.blob.size,
  createdAt: new Date(photo.queuedAt).toISOString(),
});

export async function pendingPhotoBlob(id: string): Promise<Blob | null> {
  if (!offlineUserId) return null;
  const clientId = id.slice(PENDING_PHOTO_PREFIX.length);
  const photos = await offlineDb.listPhotos(offlineUserId).catch(() => [] as QueuedPhoto[]);
  return photos.find((photo) => photo.clientId === clientId)?.blob ?? null;
}

// ---------------------------------------------------------------------------
// Writing: send now, or keep until the connection is back
// ---------------------------------------------------------------------------

export type SaveOutcome = { queued: false; result: SaveAnswersResult } | { queued: true };

/** Once something written ahead has been dealt with, a count shown meanwhile is brought up to date. */
async function settleCounts(): Promise<void> {
  if (state.pendingAnswers > 0 || state.pendingPhotos > 0) await refreshCounts();
}

export async function saveAnswersOrQueue(inspectionId: string, spaceId: string, answers: QueuedAnswer['input'][]): Promise<SaveOutcome> {
  // Kept on the device before sending: if the page reloads while the request is on its way,
  // the answers are still here and are sent again on the next start.
  const userId = offlineUserId;
  const kept = userId ? await offlineDb.queueAnswers(userId, inspectionId, spaceId, answers).catch(() => null) : null;
  try {
    const { data } = await http.put<SaveAnswersResult>(`/inspection-spaces/${spaceId}/answers`, { answers });
    noteConnection(true);
    if (kept) await offlineDb.removeAnswersIfUnchanged(kept).then(settleCounts, () => undefined);
    return { queued: false, result: data };
  } catch (error) {
    if (!userId || !isNetworkError(error)) {
      // The server refused: there is nothing to send again.
      if (kept) await offlineDb.removeAnswersIfUnchanged(kept).then(settleCounts, () => undefined);
      throw error;
    }
    noteConnection(false);
    if (!kept) await offlineDb.queueAnswers(userId, inspectionId, spaceId, answers);
    await refreshCounts();
    return { queued: true };
  }
}

export type PhotoOutcome = { queued: false; photo: PhotoView } | { queued: true; photo: PhotoView };

export async function uploadPhotoOrQueue(inspectionId: string, spaceId: string, questionId: string, blob: Blob): Promise<PhotoOutcome> {
  const clientId = crypto.randomUUID();
  // Kept on the device before sending, like answers. The server stores a photo once per
  // clientId, so sending it again after a reload cannot duplicate it.
  const userId = offlineUserId;
  const queued: QueuedPhoto | null = userId ? { clientId, userId, inspectionId, spaceId, questionId, blob, queuedAt: Date.now() } : null;
  const kept = queued ? await offlineDb.queuePhoto(queued).then(() => true, () => false) : false;
  try {
    const photo = await sendPhoto(spaceId, questionId, blob, clientId);
    if (kept) await offlineDb.removePhoto(clientId).then(settleCounts, () => undefined);
    return { queued: false, photo };
  } catch (error) {
    if (!queued || !isNetworkError(error)) {
      if (kept) await offlineDb.removePhoto(clientId).then(settleCounts, () => undefined);
      throw error;
    }
    noteConnection(false);
    if (!kept) await offlineDb.queuePhoto(queued);
    await refreshCounts();
    return { queued: true, photo: pendingPhotoView(queued) };
  }
}

async function sendPhoto(spaceId: string, questionId: string, blob: Blob, clientId: string): Promise<PhotoView> {
  const { data } = await http.post<PhotoView>(`/inspection-spaces/${spaceId}/questions/${questionId}/photos`, blob, {
    headers: { 'Content-Type': blob.type || 'image/jpeg', 'X-Client-Id': clientId },
    timeout: 60_000,
  });
  noteConnection(true);
  return data;
}

export async function discardQueuedPhoto(id: string): Promise<void> {
  await offlineDb.removePhoto(id.slice(PENDING_PHOTO_PREFIX.length));
  await refreshCounts();
}

// ---------------------------------------------------------------------------
// Sending what is waiting
// ---------------------------------------------------------------------------

let running: Promise<{ sent: number }> | null = null;

/**
 * Sends everything that is waiting: answers first, one request per space, then photos.
 * Stops quietly if the connection drops again. If the server refuses something (for example
 * the inspection was cancelled meanwhile) the entries stay queued and the reason is shown.
 */
export function syncOutbox(): Promise<{ sent: number }> {
  running ??= send().finally(() => {
    running = null;
  });
  return running;
}

async function send(): Promise<{ sent: number }> {
  const userId = offlineUserId;
  if (!userId) return { sent: 0 };
  let sent = 0;
  setState({ syncing: true, lastError: null });
  try {
    // Opened without a connection, the app has no access token yet: renew the session first.
    if (!hasAccessToken()) await refreshSession();
    const answers = await offlineDb.listAnswers(userId);
    const bySpace = new Map<string, QueuedAnswer[]>();
    for (const entry of answers) bySpace.set(entry.spaceId, [...(bySpace.get(entry.spaceId) ?? []), entry]);
    for (const [spaceId, entries] of bySpace) {
      for (let from = 0; from < entries.length; from += 300) {
        const batch = entries.slice(from, from + 300);
        await http.put(`/inspection-spaces/${spaceId}/answers`, { answers: batch.map((entry) => entry.input) });
        await offlineDb.removeAnswersIfUnchanged(batch);
        sent += batch.length;
      }
    }
    for (const photo of await offlineDb.listPhotos(userId)) {
      await sendPhoto(photo.spaceId, photo.questionId, photo.blob, photo.clientId);
      await offlineDb.removePhoto(photo.clientId);
      sent++;
    }
    noteConnection(true);
  } catch (error) {
    if (isNetworkError(error)) noteConnection(false);
    else setState({ lastError: (error as Error).message });
  } finally {
    await refreshCounts();
    setState({ syncing: false });
    if (sent > 0) notifySynced();
  }
  return { sent };
}

/** Gives up on everything that is waiting, after the server has refused it. */
export async function discardOutbox(): Promise<void> {
  if (!offlineUserId) return;
  const [answers, photos] = await Promise.all([offlineDb.listAnswers(offlineUserId), offlineDb.listPhotos(offlineUserId)]);
  await offlineDb.discardAnswers(answers.map((entry) => entry.key));
  for (const photo of photos) await offlineDb.removePhoto(photo.clientId);
  setState({ lastError: null });
  await refreshCounts();
}

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => {
    setState({ online: true });
    void syncOutbox();
  });
  window.addEventListener('offline', () => setState({ online: false }));
}

// Screens reload from the server after waiting changes have been sent, to show the calculated scores.
let syncedHandler: (() => void) | null = null;
export function setSyncedHandler(handler: (() => void) | null): void {
  syncedHandler = handler;
}
export function notifySynced(): void {
  syncedHandler?.();
}
