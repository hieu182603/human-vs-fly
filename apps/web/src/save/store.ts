import { defaultSave, loadSave, type LoadResult, type SaveData } from '@hvf/sim/rules';

/**
 * Local save (MVP-SAVE-01) in IndexedDB. The rules (shape, migration, damaged data) are in
 * @hvf/sim/rules and tested there; this file only moves one JSON-like value in and out of
 * storage. Everything stays on the machine (MVP-DATA-01): there is no network code here.
 */
export interface Backend {
  read(): Promise<unknown>;
  write(value: unknown): Promise<void>;
}

export interface SaveLoad extends LoadResult {
  /** False when storage is blocked: the game still plays, nothing is kept (tell the player). */
  readonly persistent: boolean;
}

export interface SaveStore {
  load(): Promise<SaveLoad>;
  save(data: SaveData): Promise<boolean>;
}

/** Wraps a backend: load never throws and never hangs the game; save reports success. */
export function createSaveStore(backend: Backend | null): SaveStore {
  return {
    async load() {
      if (!backend)
        return { data: defaultSave(), recovered: false, migrated: false, persistent: false };
      try {
        return { ...loadSave(await backend.read()), persistent: true };
      } catch {
        // Storage failed to read (blocked, quota, broken): play without it.
        return { data: defaultSave(), recovered: false, migrated: false, persistent: false };
      }
    },
    async save(data) {
      if (!backend) return false;
      try {
        await backend.write(data);
        return true;
      } catch {
        return false;
      }
    },
  };
}

const DB_NAME = 'hvf-save';
const STORE = 'kv';
const KEY = 'save';

function request<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error ?? new Error('indexedDB request failed'));
  });
}

/** IndexedDB backend; null when the browser blocks IndexedDB (private modes, policies). */
export async function openIndexedDb(): Promise<Backend | null> {
  if (typeof indexedDB === 'undefined') return null;
  try {
    const open = indexedDB.open(DB_NAME, 1);
    open.onupgradeneeded = () => open.result.createObjectStore(STORE);
    const db = await request(open);
    return {
      read: () => request(db.transaction(STORE, 'readonly').objectStore(STORE).get(KEY)),
      write: async (value) => {
        const tx = db.transaction(STORE, 'readwrite');
        tx.objectStore(STORE).put(value, KEY);
        await new Promise<void>((resolve, reject) => {
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error ?? new Error('indexedDB write failed'));
          tx.onabort = () => reject(tx.error ?? new Error('indexedDB write aborted'));
        });
      },
    };
  } catch {
    return null;
  }
}
