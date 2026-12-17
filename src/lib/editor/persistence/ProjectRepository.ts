import type { EditorProject, MediaAsset } from "../model/types";
import { summarizeProject, type ProjectSummary } from "../timeline/TimelineEngine";
export { summarizeProject, type ProjectSummary };

const STORES = { projects: "projects", media: "media", meta: "meta" } as const;
let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  return (dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open("ugc-editor", 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORES.projects)) db.createObjectStore(STORES.projects, { keyPath: "id" });
      if (!db.objectStoreNames.contains(STORES.media)) db.createObjectStore(STORES.media);
      if (!db.objectStoreNames.contains(STORES.meta)) db.createObjectStore(STORES.meta);
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => { db.close(); dbPromise = null; };
      resolve(db);
    };
    req.onerror = () => { dbPromise = null; reject(req.error ?? new Error("IndexedDB open failed")); };
  }));
}

async function runTx<R>(stores: string[], mode: IDBTransactionMode, fn: (get: (s: string) => IDBObjectStore) => IDBRequest<R> | void): Promise<R> {
  const db = await openDb();
  return new Promise<R>((resolve, reject) => {
    const tx = db.transaction(stores, mode);
    let req: IDBRequest<R> | void;
    try { req = fn((s) => tx.objectStore(s)); } catch (err) { reject(err); return; }
    if (req) {
      req.onsuccess = () => resolve(req!.result);
      req.onerror = () => reject(req!.error ?? new Error("IndexedDB request failed"));
    } else {
      tx.oncomplete = () => resolve(undefined as R);
    }
    tx.onabort = () => reject(tx.error ?? new Error("IndexedDB transaction aborted"));
    tx.onerror = () => reject(tx.error ?? new Error("IndexedDB transaction failed"));
  });
}

export class ProjectRepository {
  async save(project: EditorProject): Promise<void> {
    const plain = structuredClone(project);
    plain.updatedAt = Date.now();
    await runTx([STORES.projects, STORES.meta], "readwrite", (g) => {
      g(STORES.projects).put(plain);
      g(STORES.meta).put(plain.id, "lastProjectId");
    });
  }
  async saveProjectOnly(project: EditorProject): Promise<void> {
    const plain = structuredClone(project);
    plain.updatedAt = Date.now();
    await runTx([STORES.projects], "readwrite", (g) => {
      g(STORES.projects).put(plain);
    });
  }
  async load(id: string): Promise<EditorProject | null> {
    return (await runTx<EditorProject | undefined>([STORES.projects], "readonly", (g) => g(STORES.projects).get(id))) ?? null;
  }
  async delete(id: string): Promise<void> {
    await runTx([STORES.projects, STORES.meta], "readwrite", (g) => {
      g(STORES.projects).delete(id);
      const meta = g(STORES.meta);
      const req = meta.get("lastProjectId") as IDBRequest<string | undefined>;
      req.onsuccess = () => { if (req.result === id) meta.delete("lastProjectId"); };
    });
  }
  async listAll(): Promise<EditorProject[]> {
    return runTx<EditorProject[]>([STORES.projects], "readonly", (g) => g(STORES.projects).getAll());
  }
  async list(): Promise<Array<Pick<EditorProject, "id" | "name" | "updatedAt">>> {
    return (await this.listAll()).map(({ id, name, updatedAt }) => ({ id, name, updatedAt }));
  }
  async listSummaries(): Promise<ProjectSummary[]> {
    return (await this.listAll()).map(summarizeProject).sort((a, b) => b.updatedAt - a.updatedAt);
  }
  async getLastProjectId(): Promise<string | null> {
    return (await runTx<string | undefined>([STORES.meta], "readonly", (g) => g(STORES.meta).get("lastProjectId"))) ?? null;
  }
  async setLastProjectId(id: string): Promise<void> {
    await runTx([STORES.meta], "readwrite", (g) => { g(STORES.meta).put(id, "lastProjectId"); });
  }
  async getOpenProjectIds(): Promise<string[]> {
    const ids = await runTx<string[] | undefined>([STORES.meta], "readonly", (g) => g(STORES.meta).get("openProjectIds"));
    return Array.isArray(ids) ? ids : [];
  }
  async saveOpenProjectIds(ids: string[]): Promise<void> {
    await runTx([STORES.meta], "readwrite", (g) => { g(STORES.meta).put([...ids], "openProjectIds"); });
  }
}

export interface StoredMedia { asset: MediaAsset; file: Blob }

export class MediaRepository {
  async putMedia(stored: StoredMedia): Promise<void> {
    await runTx([STORES.media], "readwrite", (g) => { g(STORES.media).put(stored, stored.asset.id); });
  }
  async getMedia(assetId: string): Promise<StoredMedia | null> {
    return (await runTx<StoredMedia | undefined>([STORES.media], "readonly", (g) => g(STORES.media).get(assetId))) ?? null;
  }
  async deleteMedia(assetId: string): Promise<void> {
    await runTx([STORES.media], "readwrite", (g) => { g(STORES.media).delete(assetId); });
  }
}

export const projectRepository = new ProjectRepository();
export const mediaRepository = new MediaRepository();
