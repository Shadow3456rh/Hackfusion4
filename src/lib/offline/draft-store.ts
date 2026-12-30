"use client";

export interface DraftChatMessage {
  id: string;
  role: "citizen" | "assistant";
  text: string;
  timestamp: string;
}

export interface OfflineDraftRecord {
  userId: string;
  updatedAt: string;
  stage: number;
  initialInput: string;
  followUpInput?: string;
  messages?: DraftChatMessage[];
  questionsAsked?: number;
  traceId?: string | null;
  extractionModel?: string | null;
  originalTexts: string[];
  photos: string[];
  location: { lat: number; lng: number; address: string } | null;
  reportData: Record<string, unknown> | null;
  customFields: Record<string, string | boolean>;
  language?: string;
  keepAnonymous?: boolean;
}

export interface PendingSubmissionRecord {
  idempotencyKey: string;
  userId: string;
  payload: Record<string, unknown>;
  status: "PENDING" | "SYNCING" | "FAILED" | "AUTH_EXPIRED";
  attempts: number;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
}

const DB_NAME = "civitas_lens_offline_v1";
const DB_VERSION = 1;
const STORE_DRAFTS = "drafts";
const STORE_QUEUE = "pending_queue";

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB unavailable"));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_DRAFTS)) {
        db.createObjectStore(STORE_DRAFTS, { keyPath: "userId" });
      }
      if (!db.objectStoreNames.contains(STORE_QUEUE)) {
        const s = db.createObjectStore(STORE_QUEUE, { keyPath: "idempotencyKey" });
        s.createIndex("by_user", "userId", { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error("Failed opening IndexedDB"));
  });
}

export async function saveAccountDraft(draft: OfflineDraftRecord): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_DRAFTS, "readwrite");
      tx.objectStore(STORE_DRAFTS).put(draft);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Fallback silently when storage quota/private mode blocks IndexedDB
  }
}

export async function loadAccountDraft(userId: string): Promise<OfflineDraftRecord | null> {
  try {
    const db = await openDb();
    const res = await new Promise<OfflineDraftRecord | null>((resolve, reject) => {
      const tx = db.transaction(STORE_DRAFTS, "readonly");
      const req = tx.objectStore(STORE_DRAFTS).get(userId);
      req.onsuccess = () => resolve((req.result as OfflineDraftRecord) || null);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return res;
  } catch {
    return null;
  }
}

export async function clearAccountDraft(userId: string): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_DRAFTS, "readwrite");
      tx.objectStore(STORE_DRAFTS).delete(userId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // ignore
  }
}

export async function enqueuePendingSubmission(
  record: PendingSubmissionRecord
): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_QUEUE, "readwrite");
    tx.objectStore(STORE_QUEUE).put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

export async function listPendingSubmissionsForUser(
  userId: string
): Promise<PendingSubmissionRecord[]> {
  try {
    const db = await openDb();
    const rows = await new Promise<PendingSubmissionRecord[]>((resolve, reject) => {
      const tx = db.transaction(STORE_QUEUE, "readonly");
      const idx = tx.objectStore(STORE_QUEUE).index("by_user");
      const req = idx.getAll(userId);
      req.onsuccess = () =>
        resolve(((req.result as PendingSubmissionRecord[]) || []).sort((a, b) => a.createdAt.localeCompare(b.createdAt)));
      req.onerror = () => reject(req.error);
    });
    db.close();
    return rows;
  } catch {
    return [];
  }
}

export async function removePendingSubmission(idempotencyKey: string): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_QUEUE, "readwrite");
      tx.objectStore(STORE_QUEUE).delete(idempotencyKey);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // ignore
  }
}
