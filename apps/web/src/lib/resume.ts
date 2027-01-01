/**
 * Lets an inspection carry on from the same place after the page reloads: a refresh, a
 * browser the phone closed while the camera was open, or the app reopened later.
 *
 * Three small working notes are kept in the browser:
 *  - the place: which space, which question and which filter the person was on;
 *  - remarks being typed that have not been saved yet;
 *  - the list of spaces being set up before an inspection is started.
 *
 * None of this is the record. Answers are saved on the server (or wait in the offline
 * queue) as they are given; a note here is removed as soon as it has been handed over.
 */
const PREFIX = 'hi.resume.';
const PLACES_KEY = `${PREFIX}places`;
const USER_KEY = `${PREFIX}user`;
const MAX_PLACES = 20;

export type SpaceFilter = 'all' | 'unanswered' | 'defects' | 'recheck';

export interface Place {
  inspectionId: string;
  inspectionCode: string;
  spaceId: string;
  spaceName: string;
  /** The question at the top of the screen, when one is known. */
  questionId: string | null;
  questionNo: number | null;
  filter: SpaceFilter;
  at: number;
}

function read<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    return raw === null ? null : (JSON.parse(raw) as T);
  } catch {
    // Private browsing can refuse storage, and a damaged note is not worth an error.
    return null;
  }
}

function write(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Without storage the app works as before; it just starts each screen from the top.
  }
}

function remove(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch {
    // See write.
  }
}

// ---------------------------------------------------------------------------
// The place
// ---------------------------------------------------------------------------

const places = () => read<Record<string, Place>>(PLACES_KEY) ?? {};

export function readPlace(inspectionId: string): Place | null {
  return places()[inspectionId] ?? null;
}

/** The place worked on most recently, in any inspection. */
export function lastPlace(): Place | null {
  return Object.values(places()).reduce<Place | null>((latest, place) => (!latest || place.at > latest.at ? place : latest), null);
}

export function savePlace(place: Omit<Place, 'at'>): void {
  const all = { ...places(), [place.inspectionId]: { ...place, at: Date.now() } };
  const kept = Object.values(all)
    .sort((a, b) => b.at - a.at)
    .slice(0, MAX_PLACES);
  write(PLACES_KEY, Object.fromEntries(kept.map((item) => [item.inspectionId, item])));
}

export function forgetPlace(inspectionId: string): void {
  const all = places();
  if (!(inspectionId in all)) return;
  delete all[inspectionId];
  write(PLACES_KEY, all);
}

// ---------------------------------------------------------------------------
// Remarks being typed
// ---------------------------------------------------------------------------

const remarkKey = (spaceId: string, questionId: string) => `${PREFIX}remark.${spaceId}.${questionId}`;

export const readRemarkDraft = (spaceId: string, questionId: string) => read<string>(remarkKey(spaceId, questionId));
export const saveRemarkDraft = (spaceId: string, questionId: string, text: string) => write(remarkKey(spaceId, questionId), text);
export const clearRemarkDraft = (spaceId: string, questionId: string) => remove(remarkKey(spaceId, questionId));

// ---------------------------------------------------------------------------
// Spaces being set up before starting
// ---------------------------------------------------------------------------

export interface SetupRow {
  key: number;
  name: string;
  templateKey: string;
}

const setupKey = (inspectionId: string) => `${PREFIX}setup.${inspectionId}`;

export const readSetupDraft = (inspectionId: string) => read<SetupRow[]>(setupKey(inspectionId));
export const saveSetupDraft = (inspectionId: string, rows: SetupRow[]) => write(setupKey(inspectionId), rows);
export const clearSetupDraft = (inspectionId: string) => remove(setupKey(inspectionId));

// ---------------------------------------------------------------------------
// Whose notes these are
// ---------------------------------------------------------------------------

/** Removes every note. Called on sign-out, so nothing is left for the next person on the device. */
export function clearResume(): void {
  try {
    for (let index = localStorage.length - 1; index >= 0; index--) {
      const key = localStorage.key(index);
      if (key?.startsWith(PREFIX)) localStorage.removeItem(key);
    }
  } catch {
    // See write.
  }
}

/** Called when the signed-in person is known. Notes left by somebody else are removed first. */
export function setResumeUser(userId: string): void {
  if (read<string>(USER_KEY) === userId) return;
  clearResume();
  write(USER_KEY, userId);
}
