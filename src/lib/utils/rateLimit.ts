// Bounded sliding-window rate limiter with optional shared Rust sidecar backend

import { isRustCoreEnabled, rustPostJson } from "@/lib/rust/client";

interface RateLimitEntry {
  timestamps: number[];
  lastWindowMs: number;
  lastSeenMs: number;
}

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterMs: number;
}

const MAX_LOCAL_KEYS = 10_000;
const STALE_SWEEP_MS = 10 * 60 * 1000;
const store = new Map<string, RateLimitEntry>();

function pruneExpiredLocalEntries(now: number): void {
  for (const [k, v] of store.entries()) {
    const ttl = Math.max(v.lastWindowMs, STALE_SWEEP_MS);
    if (now - v.lastSeenMs >= ttl) {
      store.delete(k);
    }
  }
}

export function checkRateLimit(
  key: string,
  maxRequests: number = 30,
  windowMs: number = 60_000
): RateLimitResult {
  const now = Date.now();
  const safeWindow = Math.max(1, windowMs);

  if (!store.has(key) && store.size >= MAX_LOCAL_KEYS) {
    pruneExpiredLocalEntries(now);
    if (store.size >= MAX_LOCAL_KEYS) {
      const oldestKey = store.keys().next().value;
      if (oldestKey !== undefined) store.delete(oldestKey);
    }
  }

  const entry = store.get(key) || {
    timestamps: [],
    lastWindowMs: safeWindow,
    lastSeenMs: now,
  };

  entry.lastWindowMs = safeWindow;
  entry.lastSeenMs = now;
  entry.timestamps = entry.timestamps.filter((t) => now - t < safeWindow);

  if (entry.timestamps.length >= maxRequests) {
    const oldest = entry.timestamps[0];
    const retryAfterMs = Math.max(0, safeWindow - (now - oldest));
    return { allowed: false, remaining: 0, retryAfterMs };
  }

  entry.timestamps.push(now);
  store.set(key, entry);

  return {
    allowed: true,
    remaining: maxRequests - entry.timestamps.length,
    retryAfterMs: 0,
  };
}

/**
 * Shared bounded sliding-window rate limiter backed by `rust-core` when enabled,
 * falling back seamlessly to the bounded local in-memory limiter if disabled or unreachable.
 */
export async function checkRateLimitAsync(
  key: string,
  maxRequests: number = 30,
  windowMs: number = 60_000,
  env?: Record<string, string | undefined>
): Promise<RateLimitResult> {
  if (isRustCoreEnabled(env)) {
    const res = await rustPostJson<
      { key: string; maxRequests: number; windowMs: number },
      RateLimitResult
    >(
      "/v1/ratelimit/check",
      { key, maxRequests, windowMs },
      { env, timeoutMs: 500 }
    );
    if (res && typeof res.allowed === "boolean") {
      return res;
    }
  }
  return checkRateLimit(key, maxRequests, windowMs);
}
