import type { AnswerInput } from '@hi/contracts';

/**
 * What the engineer's phone keeps so an inspection can continue without a connection.
 *
 *  - responses: the last answer the server gave for each screen the engineer opened.
 *  - answers:   answers on their way to the server, or waiting for a connection. One entry per question.
 *  - photos:    photos on their way to the server, or waiting for a connection.
 *
 * Every answer and photo is written here before it is sent, and removed when the server
 * has it. A page that reloads in the middle of saving therefore loses nothing: whatever
 * is still here is sent again on the next start.
 *
 * The waiting entries are a queue, not a second copy of the data: each one is removed as
 * soon as the server has accepted it. Everything is keyed by user, and the saved responses
 * are erased when that user signs out.
 */
const DB_NAME = 'home-inspection-offline';
const DB_VERSION = 1;

export interface QueuedAnswer {
  key: string;
  userId: string;
  inspectionId: string;
  spaceId: string;
  input: AnswerInput;
  queuedAt: number;
}

export interface QueuedPhoto {
  clientId: string;
  userId: string;
  inspectionId: string;
  spaceId: string;
  questionId: string;
  blob: Blob;
  queuedAt: number;
}

interface SavedResponse {
  key: string;
  userId: string;
  data: unknown;
  savedAt: number;
}

let opening: Promise<IDBDatabase> | null = null;
let lastQueuedAt = 0;

function open(): Promise<IDBDatabase> {
  opening ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      db.createObjectStore('responses', { keyPath: 'key' }).createIndex('userId', 'userId');
      db.createObjectStore('answers', { keyPath: 'key' }).createIndex('userId', 'userId');
      db.createObjectStore('photos', { keyPath: 'clientId' }).createIndex('userId', 'userId');
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => {
      opening = null;
      reject(request.error ?? new Error('The offline store could not be opened'));
    };
  });
  return opening;
}

type StoreName = 'responses' | 'answers' | 'photos';

async function run<T>(store: StoreName, mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  const db = await open();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(store, mode);
    const request = work(transaction.objectStore(store));
    transaction.oncomplete = () => resolve(request ? request.result : undefined);
    transaction.onerror = () => reject(transaction.error ?? new Error('The offline store could not be used'));
    transaction.onabort = () => reject(transaction.error ?? new Error('The offline store could not be used'));
  });
}

const byUser = <T>(store: StoreName, userId: string) =>
  run<T[]>(store, 'readonly', (s) => s.index('userId').getAll(userId)).then((rows) => rows ?? []);

export const answerKey = (userId: string, spaceId: string, questionId: string) => `${userId}|${spaceId}|${questionId}`;

export const offlineDb = {
  async getResponse<T>(userId: string, url: string): Promise<T | undefined> {
    const saved = await run<SavedResponse | undefined>('responses', 'readonly', (s) => s.get(`${userId}|${url}`));
    return saved?.data as T | undefined;
  },
  async putResponse(userId: string, url: string, data: unknown): Promise<void> {
    await run('responses', 'readwrite', (s) => s.put({ key: `${userId}|${url}`, userId, data, savedAt: Date.now() } satisfies SavedResponse));
  },
  async clearResponses(): Promise<void> {
    await run('responses', 'readwrite', (s) => s.clear());
  },

  /**
   * Queues answers; a later answer to the same question replaces the earlier one.
   * Returns the entries written, so the caller can remove them once the server has them.
   */
  async queueAnswers(userId: string, inspectionId: string, spaceId: string, inputs: AnswerInput[]): Promise<QueuedAnswer[]> {
    const db = await open();
    // Later than anything already written, even for two changes in the same millisecond.
    const queuedAt = (lastQueuedAt = Math.max(Date.now(), lastQueuedAt + 1));
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction('answers', 'readwrite');
      const store = transaction.objectStore('answers');
      for (const input of inputs) {
        const key = answerKey(userId, spaceId, input.questionId);
        const existing = store.get(key);
        existing.onsuccess = () => {
          // A change of answer that says nothing about the remark keeps the remark typed earlier.
          const earlier = (existing.result as QueuedAnswer | undefined)?.input;
          const merged = input.remarks === undefined && earlier?.remarks !== undefined && input.choice !== null ? { ...input, remarks: earlier.remarks } : input;
          store.put({ key, userId, inspectionId, spaceId, input: merged, queuedAt } satisfies QueuedAnswer);
        };
      }
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error('The answers could not be kept on this device'));
    });
    return inputs.map((input) => ({ key: answerKey(userId, spaceId, input.questionId), userId, inspectionId, spaceId, input, queuedAt }));
  },
  listAnswers: (userId: string) => byUser<QueuedAnswer>('answers', userId),
  /** Removes queued answers once sent, except any that were changed again while they were being sent. */
  async removeAnswersIfUnchanged(entries: QueuedAnswer[]): Promise<void> {
    if (entries.length === 0) return;
    const db = await open();
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction('answers', 'readwrite');
      const store = transaction.objectStore('answers');
      for (const entry of entries) {
        const current = store.get(entry.key);
        current.onsuccess = () => {
          if ((current.result as QueuedAnswer | undefined)?.queuedAt === entry.queuedAt) store.delete(entry.key);
        };
      }
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error('The offline store could not be used'));
    });
  },
  async discardAnswers(keys: string[]): Promise<void> {
    const db = await open();
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction('answers', 'readwrite');
      for (const key of keys) transaction.objectStore('answers').delete(key);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error('The offline store could not be used'));
    });
  },

  async queuePhoto(photo: QueuedPhoto): Promise<void> {
    await run('photos', 'readwrite', (s) => s.put(photo));
  },
  listPhotos: (userId: string) => byUser<QueuedPhoto>('photos', userId),
  async removePhoto(clientId: string): Promise<void> {
    await run('photos', 'readwrite', (s) => s.delete(clientId));
  },
};
