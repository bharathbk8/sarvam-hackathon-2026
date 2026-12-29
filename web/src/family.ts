// Family voice messages. They are kept in this browser only and never sent anywhere.

import { FAMILY_LINES, type FamilyLine } from "./engine";

const DATABASE = "coach-family";
const STORE = "messages";
// Some browsers never answer when storage is blocked, so nothing waits for long.
const READ_PATIENCE = 1000;
const WRITE_PATIENCE = 5000;

export const isFamilyLine = (line: string): line is FamilyLine => (FAMILY_LINES as readonly string[]).includes(line);

export interface Shelf {
  get(key: string): Promise<unknown>;
  put(key: string, clip: Blob): Promise<unknown>;
  delete(key: string): Promise<unknown>;
}

export const browserShelf: Shelf = {
  get: (key) => run("readonly", (store) => store.get(key)),
  put: (key, clip) => run("readwrite", (store) => store.put(clip, key)),
  delete: (key) => run("readwrite", (store) => store.delete(key)),
};

export class Family {
  constructor(private shelf: Shelf = browserShelf) {}

  /** Null when there is no message, or when it cannot be read. */
  async read(line: FamilyLine): Promise<Blob | null> {
    try {
      const clip = await soon(this.shelf.get(line), READ_PATIENCE);
      return clip instanceof Blob && clip.size > 0 ? clip : null;
    } catch (error) {
      console.warn("Could not read a family message", error);
      return null;
    }
  }

  async save(line: FamilyLine, clip: Blob): Promise<void> {
    await soon(this.shelf.put(line, clip), WRITE_PATIENCE);
  }

  async delete(line: FamilyLine): Promise<void> {
    await soon(this.shelf.delete(line), WRITE_PATIENCE);
  }
}

function soon<T>(work: Promise<T>, patience: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Storage did not answer")), patience);
    work.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}

async function run(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest): Promise<unknown> {
  const database = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise((resolve, reject) => {
      const transaction = database.transaction(STORE, mode);
      const request = work(transaction.objectStore(STORE));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    database.close();
  }
}
