/**
 * ProjectRepository — IndexedDB-backed persistence for projects and media.
 * Media files are stored as Blobs so sessions can be restored after reload.
 */
import type { EditorProject, MediaAsset } from "../model/types";

const DB_NAME = "ugc-editor";
const DB_VERSION = 1;
const STORE_PROJECTS = "projects";
const STORE_MEDIA = "media";
const STORE_META = "meta";

export interface StoredMedia {
  asset: MediaAsset;
  file: Blob;
  filmstrip?: string[];
  waveform?: Float32Array;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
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
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("IndexedDB open failed"));
  });
}

async function withStore<T>(
  storeName: string,
  mode: IDBTransactionMode,
  fn: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await openDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(storeName, mode);
      const req = fn(tx.objectStore(storeName));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error("IndexedDB request failed"));
    });
  } finally {
    db.close();
  }
}

export class ProjectRepository implements ProjectRepositoryInterface {
  async save(project: EditorProject): Promise<void> {
    const plain = JSON.parse(JSON.stringify(project));
    plain.updatedAt = Date.now();
    await withStore(STORE_PROJECTS, "readwrite", (store) =>
      store.put(plain),
    );
    await this.setLastProjectId(project.id);
  }

  load(id: string): Promise<EditorProject | null> {
    return withStore<EditorProject | undefined>(STORE_PROJECTS, "readonly", (store) =>
      store.get(id),
    ).then((p) => p ?? null);
  }

  async delete(id: string): Promise<void> {
    await withStore(STORE_PROJECTS, "readwrite", (store) => store.delete(id));
    if ((await this.getLastProjectId()) === id) {
      await withStore(STORE_META, "readwrite", (store) =>
        store.delete("lastProjectId"),
      );
    }
  }

  list(): Promise<Array<Pick<EditorProject, "id" | "name" | "updatedAt">>> {
    return withStore(STORE_PROJECTS, "readonly", (store) => store.getAll()).then((all) =>
      (all as EditorProject[]).map((p) => ({ id: p.id, name: p.name, updatedAt: p.updatedAt })),
    );
  }

  setLastProjectId(id: string): Promise<void> {
    return withStore(STORE_META, "readwrite", (store) =>
      store.put(id, "lastProjectId"),
    ) as unknown as Promise<void>;
  }

  getLastProjectId(): Promise<string | null> {
    return withStore<string | undefined>(STORE_META, "readonly", (store) =>
      store.get("lastProjectId"),
    ).then((v) => v ?? null);
  }
}

export interface ProjectRepositoryInterface {
  save(project: EditorProject): Promise<void>;
  load(id: string): Promise<EditorProject | null>;
  delete(id: string): Promise<void>;
  list(): Promise<Array<Pick<EditorProject, "id" | "name" | "updatedAt">>>;
}

// ---------------------------------------------------------------------------
// Media repository
// ---------------------------------------------------------------------------

export class MediaRepository {
  async putMedia(stored: StoredMedia): Promise<void> {
    await withStore(STORE_MEDIA, "readwrite", (store) =>
      store.put(stored, stored.asset.id),
    );
  }

  getMedia(assetId: string): Promise<StoredMedia | null> {
    return withStore<StoredMedia | undefined>(STORE_MEDIA, "readonly", (store) =>
      store.get(assetId),
    ).then((m) => m ?? null);
  }

  async deleteMedia(assetId: string): Promise<void> {
    await withStore(STORE_MEDIA, "readwrite", (store) => store.delete(assetId));
  }
}

export const projectRepository = new ProjectRepository();
export const mediaRepository = new MediaRepository();
