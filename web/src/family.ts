// Family voice messages. They are kept in this browser only and never sent anywhere.

import { FAMILY_LINES, type FamilyLine } from "./engine";

const DATABASE = "coach-family";
const STORE = "messages";
// Some browsers never answer when storage is blocked, so nothing waits for long.
const READ_PATIENCE = 1000;
const WRITE_PATIENCE = 5000;
const CANCEL_PATIENCE = 500;

export const isFamilyLine = (line: string): line is FamilyLine => (FAMILY_LINES as readonly string[]).includes(line);

/** `giveUp` aborts when a write has taken too long, and must then stop it from happening. */
export interface Shelf {
  get(key: string): Promise<unknown>;
  put(key: string, clip: Blob, giveUp: AbortSignal): Promise<unknown>;
  delete(key: string, giveUp: AbortSignal): Promise<unknown>;
}

export const browserShelf: Shelf = {
  // Without IndexedDB nothing can have been saved.
  get: async (key) => (typeof indexedDB === "undefined" ? undefined : run("readonly", (store) => store.get(key))),
  put: (key, clip, giveUp) => run("readwrite", (store) => store.put(clip, key), giveUp),
  delete: (key, giveUp) => run("readwrite", (store) => store.delete(key), giveUp),
};

/** A message, or "none", or "unreadable" when there may be one that cannot be read. */
export type Found = Blob | "none" | "unreadable";

export class Family {
  constructor(private shelf: Shelf = browserShelf) {}

  async find(line: FamilyLine): Promise<Found> {
    try {
      const clip = await soon(this.shelf.get(line), READ_PATIENCE);
      if (clip === undefined) return "none";
      return clip instanceof Blob && clip.size > 0 ? clip : "unreadable";
    } catch (error) {
      console.warn("Could not read a family message", error);
      return "unreadable";
    }
  }

  /** Null when there is no message, or when it cannot be read. */
  async read(line: FamilyLine): Promise<Blob | null> {
    const found = await this.find(line);
    return found instanceof Blob ? found : null;
  }

  async save(line: FamilyLine, clip: Blob): Promise<void> {
    await write((giveUp) => this.shelf.put(line, clip, giveUp));
  }

  async delete(line: FamilyLine): Promise<void> {
    await write((giveUp) => this.shelf.delete(line, giveUp));
  }
}

/** A slow write is cancelled, so that it cannot happen later, after we have said it failed. */
async function write(work: (giveUp: AbortSignal) => Promise<unknown>): Promise<void> {
  const giveUp = new AbortController();
  const done = work(giveUp.signal);
  try {
    await soon(done, WRITE_PATIENCE);
  } catch {
    giveUp.abort();
    // This throws if the write failed. One already under way may still report success.
    await soon(done, CANCEL_PATIENCE);
  }
}

function soon<T>(work: Promise<T>, patience: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Storage did not answer")), patience);
    work.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}

async function run(
  mode: IDBTransactionMode,
  work: (store: IDBObjectStore) => IDBRequest,
  giveUp?: AbortSignal,
): Promise<unknown> {
  const cancelled = () => new Error("Storage was too slow, so nothing was changed");
  const database = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1);
    giveUp?.addEventListener("abort", () => reject(cancelled()), { once: true });
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => {
      // Opened too late to be used.
      if (giveUp?.aborted) request.result.close();
      else resolve(request.result);
    };
    request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise((resolve, reject) => {
      const transaction = database.transaction(STORE, mode);
      const request = work(transaction.objectStore(STORE));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () => reject(transaction.error ?? cancelled());
      giveUp?.addEventListener(
        "abort",
        () => {
          try {
            transaction.abort();
          } catch (error) {
            // It has already finished, and its own event says how.
            console.warn("Too late to cancel a write", error);
          }
        },
        { once: true },
      );
    });
  } finally {
    database.close();
  }
}
