import "server-only";
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from "node:crypto";
import { prisma } from "@/lib/db/prisma";

let ensureTablePromise: Promise<boolean> | null = null;

async function ensureTelegramStateTable(): Promise<boolean> {
  if (!ensureTablePromise) {
    ensureTablePromise = (async () => {
      try {
        await prisma.$executeRaw`
          CREATE TABLE IF NOT EXISTS telegram_bot_state (
            key TEXT PRIMARY KEY,
            payload JSONB NOT NULL,
            expires_at TIMESTAMPTZ NOT NULL,
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
          )
        `;
        await prisma.$executeRaw`
          CREATE INDEX IF NOT EXISTS idx_telegram_bot_state_expires_at
          ON telegram_bot_state (expires_at)
        `;
        return true;
      } catch (err) {
        console.warn(
          "[Telegram Store] Could not ensure telegram_bot_state table:",
          err instanceof Error ? err.message : "unknown error"
        );
        ensureTablePromise = null;
        return false;
      }
    })();
  }
  return ensureTablePromise;
}

export type TelegramStateReadResult<T> =
  | { status: "hit"; value: T }
  | { status: "miss" }
  | { status: "unavailable" };

export async function readTelegramStateResult<T>(
  key: string
): Promise<TelegramStateReadResult<T>> {
  const ready = await ensureTelegramStateTable();
  if (!ready) return { status: "unavailable" };

  try {
    const rows = await prisma.$queryRaw<Array<{ payload: T }>>`
      SELECT payload
      FROM telegram_bot_state
      WHERE key = ${key} AND expires_at > NOW()
      LIMIT 1
    `;
    if (!rows.length || rows[0].payload === null || rows[0].payload === undefined) {
      return { status: "miss" };
    }
    return { status: "hit", value: rows[0].payload };
  } catch (err) {
    console.warn(
      "[Telegram Store] Read failed:",
      err instanceof Error ? err.message : "unknown error"
    );
    return { status: "unavailable" };
  }
}

export async function readTelegramState<T>(key: string): Promise<T | null> {
  const result = await readTelegramStateResult<T>(key);
  return result.status === "hit" ? result.value : null;
}

export async function writeTelegramState(
  key: string,
  payload: unknown,
  ttlMs: number
): Promise<void> {
  const ready = await ensureTelegramStateTable();
  if (!ready) return;

  const expiresAt = new Date(Date.now() + ttlMs);
  const serialized = JSON.stringify(payload);
  try {
    await prisma.$executeRaw`
      INSERT INTO telegram_bot_state (key, payload, expires_at, updated_at)
      VALUES (${key}, ${serialized}::jsonb, ${expiresAt}, NOW())
      ON CONFLICT (key) DO UPDATE
      SET payload = EXCLUDED.payload,
          expires_at = EXCLUDED.expires_at,
          updated_at = NOW()
    `;
    if (Math.random() < 0.04) {
      void prisma.$executeRaw`
        DELETE FROM telegram_bot_state WHERE expires_at < NOW()
      `.catch(() => {});
    }
  } catch (err) {
    console.warn(
      "[Telegram Store] Write failed:",
      err instanceof Error ? err.message : "unknown error"
    );
  }
}

export async function deleteTelegramState(key: string): Promise<void> {
  const ready = await ensureTelegramStateTable();
  if (!ready) return;

  try {
    await prisma.$executeRaw`
      DELETE FROM telegram_bot_state WHERE key = ${key}
    `;
  } catch (err) {
    console.warn(
      "[Telegram Store] Delete failed:",
      err instanceof Error ? err.message : "unknown error"
    );
  }
}

/**
 * Claims an update_id atomically across serverless instances.
 * Returns true if newly claimed, false if already processed, or null if DB is unavailable.
 */
export async function claimTelegramUpdateInDb(
  updateId: number,
  ttlMs = 10 * 60 * 1000
): Promise<boolean | null> {
  const ready = await ensureTelegramStateTable();
  if (!ready) return null;

  const key = `update:${updateId}`;
  const expiresAt = new Date(Date.now() + ttlMs);
  try {
    const rows = await prisma.$queryRaw<Array<{ key: string }>>`
      INSERT INTO telegram_bot_state (key, payload, expires_at, updated_at)
      VALUES (${key}, '{}'::jsonb, ${expiresAt}, NOW())
      ON CONFLICT (key) DO NOTHING
      RETURNING key
    `;
    return rows.length > 0;
  } catch (err) {
    console.warn(
      "[Telegram Store] Update claim failed:",
      err instanceof Error ? err.message : "unknown error"
    );
    return null;
  }
}

function getEncryptionKey(): Buffer | null {
  const secret =
    process.env.TELEGRAM_WEBHOOK_SECRET?.trim() ||
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ||
    process.env.TELEGRAM_BOT_TOKEN?.trim();
  if (!secret) return null;
  return createHash("sha256").update(`tg-state:${secret}`).digest();
}

export function encryptSecretValue(plaintext: string): string {
  const key = getEncryptionKey();
  if (!key) return "";
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return `${iv.toString("base64")}.${tag.toString("base64")}.${encrypted.toString("base64")}`;
}

export function decryptSecretValue(encoded: string): string | undefined {
  if (!encoded) return undefined;
  const key = getEncryptionKey();
  if (!key) return undefined;
  const parts = encoded.split(".");
  if (parts.length !== 3) return undefined;
  try {
    const iv = Buffer.from(parts[0], "base64");
    const tag = Buffer.from(parts[1], "base64");
    const data = Buffer.from(parts[2], "base64");
    const decipher = createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString(
      "utf8"
    );
  } catch {
    return undefined;
  }
}
