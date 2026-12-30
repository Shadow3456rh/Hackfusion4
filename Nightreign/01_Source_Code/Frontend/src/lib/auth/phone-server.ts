import "server-only";
import {
  PHONE_HOURLY_SEND_CAP,
  PHONE_HOURLY_WINDOW_MS,
  PHONE_OTP_COOLDOWN_SECONDS,
  type PhoneVerificationMode,
} from "@/lib/auth/phone";

interface PhoneSendBucket {
  timestamps: number[];
  lastSentAt: number;
}

interface PendingPhoneEntry {
  phone: string;
  expiresAt: number;
}

const globalForPhone = globalThis as unknown as {
  __civitasPhoneSendLimits?: Map<string, PhoneSendBucket>;
  __civitasPendingPhones?: Map<string, PendingPhoneEntry>;
  __civitasPhoneMockModeLogged?: boolean;
};

function getSendLimitStore(): Map<string, PhoneSendBucket> {
  if (!globalForPhone.__civitasPhoneSendLimits) {
    globalForPhone.__civitasPhoneSendLimits = new Map();
  }
  return globalForPhone.__civitasPhoneSendLimits;
}

function getPendingPhoneStore(): Map<string, PendingPhoneEntry> {
  if (!globalForPhone.__civitasPendingPhones) {
    globalForPhone.__civitasPendingPhones = new Map();
  }
  return globalForPhone.__civitasPendingPhones;
}

export function getPhoneVerificationMode(): PhoneVerificationMode {
  const raw = process.env.PHONE_VERIFICATION_MODE?.trim().toLowerCase();
  const mode: PhoneVerificationMode = raw === "supabase" ? "supabase" : "mock";

  if (mode === "mock" && !globalForPhone.__civitasPhoneMockModeLogged) {
    globalForPhone.__civitasPhoneMockModeLogged = true;
    console.info("PHONE MOCK MODE");
  }

  return mode;
}

export function getMockOtpCode(): string {
  return process.env.PHONE_MOCK_OTP?.trim() || "123456";
}

export function getPhoneMockHint(): string | null {
  const mode = getPhoneVerificationMode();
  if (mode !== "mock") return null;
  return `Demo mode: use code ${getMockOtpCode()}`;
}

export interface PhoneSendAllowance {
  allowed: boolean;
  reason?: "cooldown" | "hourly_limit";
  retryAfterSeconds: number;
  remainingThisHour: number;
}

export function checkAndRecordPhoneSend(
  userId: string,
  nowMs: number = Date.now(),
  store: Map<string, PhoneSendBucket> = getSendLimitStore()
): PhoneSendAllowance {
  const bucket = store.get(userId) ?? { timestamps: [], lastSentAt: 0 };
  const activeTimestamps = bucket.timestamps.filter(
    (t) => nowMs - t < PHONE_HOURLY_WINDOW_MS
  );

  // 1. Check 60-second resend cooldown
  if (bucket.lastSentAt > 0) {
    const elapsedSec = Math.floor((nowMs - bucket.lastSentAt) / 1000);
    if (elapsedSec >= 0 && elapsedSec < PHONE_OTP_COOLDOWN_SECONDS) {
      return {
        allowed: false,
        reason: "cooldown",
        retryAfterSeconds: PHONE_OTP_COOLDOWN_SECONDS - elapsedSec,
        remainingThisHour: Math.max(0, PHONE_HOURLY_SEND_CAP - activeTimestamps.length),
      };
    }
  }

  // 2. Check 5 sends per hour cap
  if (activeTimestamps.length >= PHONE_HOURLY_SEND_CAP) {
    const oldest = activeTimestamps[0];
    const retryAfterSeconds = Math.max(
      1,
      Math.ceil((PHONE_HOURLY_WINDOW_MS - (nowMs - oldest)) / 1000)
    );
    return {
      allowed: false,
      reason: "hourly_limit",
      retryAfterSeconds,
      remainingThisHour: 0,
    };
  }

  activeTimestamps.push(nowMs);
  store.set(userId, {
    timestamps: activeTimestamps,
    lastSentAt: nowMs,
  });

  return {
    allowed: true,
    retryAfterSeconds: 0,
    remainingThisHour: Math.max(0, PHONE_HOURLY_SEND_CAP - activeTimestamps.length),
  };
}

export function setPendingMockPhone(
  userId: string,
  phone: string,
  nowMs: number = Date.now(),
  ttlMs: number = 10 * 60 * 1000
): void {
  getPendingPhoneStore().set(userId, {
    phone,
    expiresAt: nowMs + ttlMs,
  });
}

export function verifyPendingMockOtp(
  userId: string,
  phone: string,
  token: string,
  nowMs: number = Date.now()
): { valid: boolean; error?: string } {
  const pending = getPendingPhoneStore().get(userId);
  if (!pending) {
    return {
      valid: false,
      error: "No pending verification request found. Please send a new code.",
    };
  }
  if (nowMs > pending.expiresAt) {
    getPendingPhoneStore().delete(userId);
    return {
      valid: false,
      error: "Verification code expired. Please request a new code.",
    };
  }
  if (pending.phone !== phone) {
    return {
      valid: false,
      error: "Phone number does not match the active verification request.",
    };
  }
  if (token.trim() !== getMockOtpCode()) {
    return {
      valid: false,
      error: "Invalid verification code. Please check the 6-digit code and try again.",
    };
  }
  getPendingPhoneStore().delete(userId);
  return { valid: true };
}
