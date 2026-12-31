import "server-only";
import { prisma } from "@/lib/db/prisma";
import {
  deleteTelegramState,
  readTelegramStateResult,
  writeTelegramState,
} from "./store";

export interface TelegramCitizenIdentity {
  userId: string;
  fullName: string;
  email: string;
  phone: string | null;
  phoneVerified: boolean;
  role: "citizen";
}

export class TelegramAuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TelegramAuthError";
  }
}

interface StoredAuthSession {
  identity: TelegramCitizenIdentity;
  expiresAt: number;
}

const AUTH_SESSION_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const MAX_AUTH_SESSIONS = 5_000;

const globalForTgAuth = globalThis as unknown as {
  __civitasTelegramLoggedInChats?: Map<number, StoredAuthSession>;
};

const loggedInChats =
  globalForTgAuth.__civitasTelegramLoggedInChats ??
  new Map<number, StoredAuthSession>();
globalForTgAuth.__civitasTelegramLoggedInChats = loggedInChats;

function getSupabaseConfig(): {
  baseUrl: string;
  anonKey: string;
  serviceKey?: string;
} {
  const baseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim().replace(/\/+$/, "");
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim();
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!baseUrl || !anonKey) {
    throw new TelegramAuthError(
      "Authentication service is temporarily unavailable. Please try again later."
    );
  }
  return { baseUrl, anonKey, serviceKey };
}

function normalizeRole(raw: unknown): string {
  return typeof raw === "string" ? raw.trim().toLowerCase() : "citizen";
}

export function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
}

export function getLoggedInCitizen(chatId: number): TelegramCitizenIdentity | null {
  const entry = loggedInChats.get(chatId);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    loggedInChats.delete(chatId);
    return null;
  }
  return entry.identity;
}

export function setLoggedInCitizen(
  chatId: number,
  identity: TelegramCitizenIdentity
): void {
  const now = Date.now();
  for (const [id, entry] of loggedInChats) {
    if (now > entry.expiresAt) loggedInChats.delete(id);
  }
  while (loggedInChats.size >= MAX_AUTH_SESSIONS) {
    const oldest = loggedInChats.keys().next().value;
    if (oldest === undefined) break;
    loggedInChats.delete(oldest);
  }
  loggedInChats.set(chatId, {
    identity,
    expiresAt: now + AUTH_SESSION_TTL_MS,
  });
}

export function logoutTelegramCitizen(chatId: number): void {
  loggedInChats.delete(chatId);
}

export async function hydrateTelegramAuth(
  chatId: number
): Promise<TelegramCitizenIdentity | null> {
  const res = await readTelegramStateResult<TelegramCitizenIdentity>(
    `auth:${chatId}`
  );
  if (res.status === "hit") {
    setLoggedInCitizen(chatId, res.value);
    return res.value;
  }
  if (res.status === "miss") {
    logoutTelegramCitizen(chatId);
    return null;
  }
  return getLoggedInCitizen(chatId);
}

export async function persistTelegramAuth(
  chatId: number,
  identity: TelegramCitizenIdentity
): Promise<void> {
  setLoggedInCitizen(chatId, identity);
  await writeTelegramState(`auth:${chatId}`, identity, AUTH_SESSION_TTL_MS);
}

export async function clearTelegramAuth(chatId: number): Promise<void> {
  logoutTelegramCitizen(chatId);
  await deleteTelegramState(`auth:${chatId}`);
}

interface GoTrueUserResponse {
  id?: string;
  email?: string;
  phone?: string;
  phone_confirmed_at?: string | null;
  app_metadata?: { role?: string };
  user_metadata?: { full_name?: string; name?: string };
  msg?: string;
  message?: string;
  error_description?: string;
}

/**
 * Authenticates an existing citizen via Supabase Auth REST API (works on Node 20 without WebSocket).
 * Verifies the returned access_token via GET /auth/v1/user and enforces citizen-only role from app_metadata.
 * Never logs passwords or tokens.
 */
export async function loginTelegramCitizen(
  rawEmail: string,
  password: string
): Promise<TelegramCitizenIdentity> {
  const email = rawEmail.trim().toLowerCase();
  if (!isValidEmail(email) || !password) {
    throw new TelegramAuthError("Please enter a valid email and password.");
  }

  const { baseUrl, anonKey } = getSupabaseConfig();

  // 1. Exchange email + password for a session token via Supabase GoTrue
  const tokenRes = await fetch(`${baseUrl}/auth/v1/token?grant_type=password`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      apikey: anonKey,
    },
    body: JSON.stringify({ email, password }),
    signal: AbortSignal.timeout(15_000),
  });

  const tokenData = (await tokenRes.json().catch(() => ({}))) as {
    access_token?: string;
    error_description?: string;
    msg?: string;
  };

  if (!tokenRes.ok || !tokenData.access_token) {
    throw new TelegramAuthError(
      "Invalid email or password. Please check your credentials and try again, or tap Sign Up."
    );
  }

  // 2. Verify user identity with Supabase (AGENTS.md rule 2: always verify server-side)
  const userRes = await fetch(`${baseUrl}/auth/v1/user`, {
    headers: {
      apikey: anonKey,
      Authorization: `Bearer ${tokenData.access_token}`,
    },
    signal: AbortSignal.timeout(15_000),
  });

  const verifiedUser = (await userRes.json().catch(() => ({}))) as GoTrueUserResponse;
  if (!userRes.ok || !verifiedUser.id) {
    throw new TelegramAuthError(
      "Could not verify your account right now. Please try logging in again."
    );
  }

  // 3. Enforce citizen-only access strictly from app_metadata.role (AGENTS.md rule 3)
  const role = normalizeRole(verifiedUser.app_metadata?.role);
  if (role !== "citizen") {
    throw new TelegramAuthError(
      "This Telegram bot is for citizens only. Officers, admins, and super admins must operate via the Civitas Lens web portal."
    );
  }

  const metaName =
    verifiedUser.user_metadata?.full_name?.trim() ||
    verifiedUser.user_metadata?.name?.trim() ||
    null;

  let profile = await prisma.profile
    .findUnique({
      where: { id: verifiedUser.id },
      select: {
        id: true,
        fullName: true,
        email: true,
        phone: true,
        phoneVerified: true,
        role: true,
        isActive: true,
      },
    })
    .catch(() => null);

  if (profile && !profile.isActive) {
    throw new TelegramAuthError(
      "Your account is currently deactivated. Please contact support."
    );
  }

  if (!profile) {
    profile = await prisma.profile.upsert({
      where: { id: verifiedUser.id },
      create: {
        id: verifiedUser.id,
        email: verifiedUser.email || email,
        fullName: metaName || email.split("@")[0],
        phone: verifiedUser.phone || null,
        phoneVerified: Boolean(verifiedUser.phone_confirmed_at),
        role: "citizen",
        isActive: true,
      },
      update: {
        lastLoginAt: new Date(),
      },
      select: {
        id: true,
        fullName: true,
        email: true,
        phone: true,
        phoneVerified: true,
        role: true,
        isActive: true,
      },
    });
  } else {
    void prisma.profile
      .update({
        where: { id: verifiedUser.id },
        data: { lastLoginAt: new Date() },
      })
      .catch(() => {});
  }

  return {
    userId: verifiedUser.id,
    fullName: profile.fullName || metaName || email.split("@")[0],
    email: profile.email || verifiedUser.email || email,
    phone: profile.phone || verifiedUser.phone || null,
    phoneVerified: Boolean(
      profile.phoneVerified || verifiedUser.phone_confirmed_at
    ),
    role: "citizen",
  };
}

/**
 * Registers a brand-new citizen account via Supabase Auth Admin REST API.
 * Strictly assigns app_metadata.role = "citizen" so staff roles can never be created here.
 */
export async function signupTelegramCitizen(params: {
  fullName: string;
  email: string;
  password: string;
  phone?: string | null;
  telegramUserId: number;
  chatId: number;
}): Promise<TelegramCitizenIdentity> {
  const fullName = params.fullName.trim().slice(0, 120);
  const email = params.email.trim().toLowerCase();
  const phone = params.phone?.trim() || null;

  if (fullName.length < 2) {
    throw new TelegramAuthError("Please enter your full name (at least 2 characters).");
  }
  if (!isValidEmail(email)) {
    throw new TelegramAuthError("Please enter a valid email address.");
  }
  if (params.password.length < 8) {
    throw new TelegramAuthError("Password must be at least 8 characters long.");
  }

  const { baseUrl, serviceKey } = getSupabaseConfig();
  if (!serviceKey) {
    throw new TelegramAuthError(
      "Sign up is temporarily unavailable. Please sign up on the website and log in here."
    );
  }

  const res = await fetch(`${baseUrl}/auth/v1/admin/users`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
    },
    body: JSON.stringify({
      email,
      password: params.password,
      email_confirm: true,
      app_metadata: {
        role: "citizen",
        channel: "telegram",
        telegram_user_id: String(params.telegramUserId),
      },
      user_metadata: {
        full_name: fullName,
      },
    }),
    signal: AbortSignal.timeout(15_000),
  });

  const data = (await res.json().catch(() => ({}))) as GoTrueUserResponse;

  if (!res.ok || !data.id) {
    const rawMsg = (data.msg || data.message || data.error_description || "").toLowerCase();
    if (
      res.status === 422 ||
      rawMsg.includes("already") ||
      rawMsg.includes("exists") ||
      rawMsg.includes("duplicate")
    ) {
      throw new TelegramAuthError(
        "An account with this email already exists. Please tap Login instead."
      );
    }
    throw new TelegramAuthError(
      data.msg || data.message || "Could not create your account. Please try again."
    );
  }

  await prisma.profile.upsert({
    where: { id: data.id },
    create: {
      id: data.id,
      email,
      fullName,
      phone,
      phoneVerified: false,
      role: "citizen",
      isActive: true,
      preferences: {
        channel: "telegram",
        telegramUserId: String(params.telegramUserId),
        telegramChatId: String(params.chatId),
      },
    },
    update: {
      fullName,
      ...(phone ? { phone } : {}),
      preferences: {
        channel: "telegram",
        telegramUserId: String(params.telegramUserId),
        telegramChatId: String(params.chatId),
      },
    },
  });

  return {
    userId: data.id,
    fullName,
    email,
    phone,
    phoneVerified: false,
    role: "citizen",
  };
}
