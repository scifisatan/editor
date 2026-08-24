/**
 * ProjectRepository — IndexedDB-backed persistence for projects and media.
 * Media files are stored as Blobs so sessions can be restored after reload.
 *
 * M4 invariants:
 *  - ONE connection per session (opened lazily, reused, closed on version
 *    changes) instead of an open/close cycle per request.
 *  - save() writes the project AND the last-project pointer in a single
 *    transaction across both stores, so an interrupted save can never leave
 *    the pointer referencing a project that wasn't committed.
 *  - L5: no JSON.parse(JSON.stringify()) round trip — IndexedDB
 *    structured-clones values; the project model is plain data.
 */
import type { EditorProject, MediaAsset } from "../model/types";

const DB_NAME = "ugc-editor";
const DB_VERSION = 1;
const STORE_PROJECTS = "projects";
const STORE_MEDIA = "media";
const STORE_META = "meta";

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_PROJECTS)) {
        db.createObjectStore(STORE_PROJECTS, { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains(STORE_MEDIA)) {
        db.createObjectStore(STORE_MEDIA);
      }
      if (!db.objectStoreNames.contains(STORE_META)) {
        db.createObjectStore(STORE_META);
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      // If another tab upgrades the schema, drop our connection so the next
      // call reopens against the new version (basic migration path).
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      resolve(db);
    };
    req.onerror = () => {
      dbPromise = null;
      reject(req.error ?? new Error("IndexedDB open failed"));
    };
  });
  return dbPromise;
}

/** Runs one IDB request inside a transaction and resolves with its result. */
async function withRequest<R>(
  storeNames: string[],
  mode: IDBTransactionMode,
  fn: (getStore: (name: string) => IDBObjectStore) => IDBRequest<R>,
): Promise<R> {
  const db = await openDb();
  return new Promise<R>((resolve, reject) => {
    const tx = db.transaction(storeNames, mode);
    let request: IDBRequest<R>;
    try {
      request = fn((name: string) => tx.objectStore(name));
    } catch (err) {
      reject(err);
      return;
    }
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("IndexedDB request failed"));
    tx.onabort = () => reject(tx.error ?? new Error("IndexedDB transaction aborted"));
  });
}

export class ProjectRepository {
  /**
   * Persists the project and the last-project pointer atomically: both
   * writes commit (or fail) in the same transaction.
   */
  async save(project: EditorProject): Promise<void> {
    const plain = structuredClone(project);
    plain.updatedAt = Date.now();
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([STORE_PROJECTS, STORE_META], "readwrite");
      tx.objectStore(STORE_PROJECTS).put(plain);
      tx.objectStore(STORE_META).put(plain.id, "lastProjectId");
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error ?? new Error("IndexedDB save aborted"));
      tx.onerror = () => reject(tx.error ?? new Error("IndexedDB save failed"));
    });
  }

  async load(id: string): Promise<EditorProject | null> {
    const project = await withRequest<EditorProject | undefined>(
      [STORE_PROJECTS],
      "readonly",
      (get) => get(STORE_PROJECTS).get(id) as IDBRequest<EditorProject | undefined>,
    );
    return project ?? null;
  }

  async delete(id: string): Promise<void> {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([STORE_PROJECTS, STORE_META], "readwrite");
      tx.objectStore(STORE_PROJECTS).delete(id);
      // Pointer cleanup in the same transaction; it is re-derived on next
      // load if it pointed at the deleted project.
      tx.objectStore(STORE_META).delete("lastProjectId");
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error ?? new Error("IndexedDB delete aborted"));
      tx.onerror = () => reject(tx.error ?? new Error("IndexedDB delete failed"));
    });
  }

  async list(): Promise<Array<Pick<EditorProject, "id" | "name" | "updatedAt">>> {
    const all = await withRequest<EditorProject[]>(
      [STORE_PROJECTS],
      "readonly",
      (get) => get(STORE_PROJECTS).getAll() as IDBRequest<EditorProject[]>,
    );
    return all.map((p) => ({ id: p.id, name: p.name, updatedAt: p.updatedAt }));
  }

  async getLastProjectId(): Promise<string | null> {
    const id = await withRequest<string | undefined>(
      [STORE_META],
      "readonly",
      (get) => get(STORE_META).get("lastProjectId") as IDBRequest<string | undefined>,
    );
    return id ?? null;
  }
}

// ---------------------------------------------------------------------------
// Media repository
// ---------------------------------------------------------------------------

export interface StoredMedia {
  asset: MediaAsset;
  file: Blob;
}

export class MediaRepository {
  async putMedia(stored: StoredMedia): Promise<void> {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([STORE_MEDIA], "readwrite");
      tx.objectStore(STORE_MEDIA).put(stored, stored.asset.id);
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error ?? new Error("IndexedDB put aborted"));
      tx.onerror = () => reject(tx.error ?? new Error("IndexedDB put failed"));
    });
  }

  async getMedia(assetId: string): Promise<StoredMedia | null> {
    const media = await withRequest<StoredMedia | undefined>(
      [STORE_MEDIA],
      "readonly",
      (get) => get(STORE_MEDIA).get(assetId) as IDBRequest<StoredMedia | undefined>,
    );
    return media ?? null;
  }

  async deleteMedia(assetId: string): Promise<void> {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([STORE_MEDIA], "readwrite");
      tx.objectStore(STORE_MEDIA).delete(assetId);
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error ?? new Error("IndexedDB delete aborted"));
      tx.onerror = () => reject(tx.error ?? new Error("IndexedDB delete failed"));
    });
  }
}

export const projectRepository = new ProjectRepository();
export const mediaRepository = new MediaRepository();
