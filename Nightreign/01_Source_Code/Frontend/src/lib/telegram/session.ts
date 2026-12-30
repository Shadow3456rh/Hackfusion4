import "server-only";
import { randomUUID } from "node:crypto";
import type { ExtractionResult } from "@/lib/ai/schemas";

export type TelegramFlowState =
  | "IDLE"
  | "AUTH_LOGIN_EMAIL"
  | "AUTH_LOGIN_PASSWORD"
  | "AUTH_SIGNUP_NAME"
  | "AUTH_SIGNUP_EMAIL"
  | "AUTH_SIGNUP_PASSWORD"
  | "AUTH_SIGNUP_PHONE"
  | "AWAITING_ISSUE"
  | "AWAITING_FOLLOWUP"
  | "AWAITING_LOCATION"
  | "AWAITING_PHOTO"
  | "AWAITING_CONFIRM"
  | "AWAITING_EDIT_DESCRIPTION"
  | "AWAITING_EDIT_DURATION"
  | "AWAITING_TRACK_REF"
  | "AWAITING_FEEDBACK_NOTE";

export interface TelegramDraft {
  idempotencyKey: string;
  originalTexts: string[];
  messages: Array<{ role: "citizen" | "assistant"; text: string }>;
  questionsAsked: number;
  traceId: string | null;
  extractionModel: string | null;
  reportData: (Partial<ExtractionResult> & { needsManualReview?: boolean }) | null;
  location: { lat?: number; lng?: number; address?: string } | null;
  photos: string[];
  keepAnonymous: boolean;
  categoryChoices?: string[];
}

export interface TelegramAuthDraft {
  fullName?: string;
  email?: string;
  password?: string;
}

export interface TelegramFeedbackTarget {
  trackingRef: string;
  mode: "feedback" | "reopen";
  rating?: string;
}

export interface TelegramSession {
  chatId: number;
  state: TelegramFlowState;
  draft: TelegramDraft;
  authDraft: TelegramAuthDraft;
  feedbackTarget?: TelegramFeedbackTarget;
  isSubmitting: boolean;
  updatedAt: number;
}

const SESSION_TTL_MS = 30 * 60 * 1000; // 30 minutes idle expiry
const MAX_SESSIONS = 5_000;
const MAX_PROCESSED_UPDATES = 2_000;

const globalForTgSession = globalThis as unknown as {
  __civitasTelegramSessions?: Map<number, TelegramSession>;
  __civitasTelegramProcessedUpdates?: Set<number>;
  __civitasTelegramChatLocks?: Map<number, Promise<void>>;
};

const sessions =
  globalForTgSession.__civitasTelegramSessions ??
  new Map<number, TelegramSession>();
globalForTgSession.__civitasTelegramSessions = sessions;

const processedUpdates =
  globalForTgSession.__civitasTelegramProcessedUpdates ?? new Set<number>();
globalForTgSession.__civitasTelegramProcessedUpdates = processedUpdates;

const chatLocks =
  globalForTgSession.__civitasTelegramChatLocks ??
  new Map<number, Promise<void>>();
globalForTgSession.__civitasTelegramChatLocks = chatLocks;

export function createEmptyDraft(): TelegramDraft {
  return {
    idempotencyKey: randomUUID(),
    originalTexts: [],
    messages: [],
    questionsAsked: 0,
    traceId: null,
    extractionModel: null,
    reportData: null,
    location: null,
    photos: [],
    keepAnonymous: false,
  };
}

function pruneExpiredSessions(): void {
  const now = Date.now();
  for (const [id, session] of sessions) {
    if (now - session.updatedAt > SESSION_TTL_MS) {
      session.authDraft = {};
      sessions.delete(id);
    }
  }
  while (sessions.size > MAX_SESSIONS) {
    const oldestKey = sessions.keys().next().value;
    if (oldestKey === undefined) break;
    sessions.delete(oldestKey);
  }
}

export function getTelegramSession(chatId: number): TelegramSession {
  const existing = sessions.get(chatId);
  if (existing && Date.now() - existing.updatedAt <= SESSION_TTL_MS) {
    return existing;
  }
  if (existing) {
    existing.authDraft = {};
    sessions.delete(chatId);
  }
  pruneExpiredSessions();
  const fresh: TelegramSession = {
    chatId,
    state: "IDLE",
    draft: createEmptyDraft(),
    authDraft: {},
    isSubmitting: false,
    updatedAt: Date.now(),
  };
  sessions.set(chatId, fresh);
  return fresh;
}

export function updateTelegramSession(
  session: TelegramSession
): TelegramSession {
  session.updatedAt = Date.now();
  sessions.set(session.chatId, session);
  return session;
}

export function resetTelegramSession(
  chatId: number,
  nextState: TelegramFlowState = "IDLE"
): TelegramSession {
  pruneExpiredSessions();
  const prev = sessions.get(chatId);
  if (prev) prev.authDraft = {};
  const fresh: TelegramSession = {
    chatId,
    state: nextState,
    draft: createEmptyDraft(),
    authDraft: {},
    isSubmitting: false,
    updatedAt: Date.now(),
  };
  sessions.set(chatId, fresh);
  return fresh;
}

/**
 * Returns true if updateId was already handled (prevents duplicate webhook/poll processing).
 */
export function markUpdateProcessed(updateId: number): boolean {
  if (processedUpdates.has(updateId)) {
    return true;
  }
  processedUpdates.add(updateId);
  if (processedUpdates.size > MAX_PROCESSED_UPDATES) {
    const oldest = processedUpdates.values().next().value;
    if (oldest !== undefined) processedUpdates.delete(oldest);
  }
  return false;
}

/**
 * Serializes concurrent updates for the same chatId (e.g., multi-photo album uploads
 * or rapid button double-taps) while allowing different citizens to execute in parallel.
 */
export async function withChatLock<T>(
  chatId: number,
  fn: () => Promise<T>
): Promise<T> {
  const prev = chatLocks.get(chatId) ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  chatLocks.set(chatId, current);

  try {
    await prev.catch(() => {});
    return await fn();
  } finally {
    release();
    if (chatLocks.get(chatId) === current) {
      chatLocks.delete(chatId);
    }
  }
}
