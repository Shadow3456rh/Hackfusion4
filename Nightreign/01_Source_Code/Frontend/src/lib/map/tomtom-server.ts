import "server-only";

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

const MAX_CACHE_ENTRIES = 200;
const cacheStore = new Map<string, CacheEntry<unknown>>();
const inFlight = new Map<string, Promise<unknown>>();

export function getTomTomServerKey(): string | null {
  const key =
    process.env.TOMTOM_API_KEY?.trim() ||
    process.env.NEXT_PUBLIC_TOMTOM_API_KEY?.trim() ||
    "";
  return key.length > 0 ? key : null;
}

function pruneCache() {
  const now = Date.now();
  for (const [k, v] of cacheStore.entries()) {
    if (v.expiresAt <= now) {
      cacheStore.delete(k);
    }
  }
  while (cacheStore.size > MAX_CACHE_ENTRIES) {
    const oldestKey = cacheStore.keys().next().value;
    if (!oldestKey) break;
    cacheStore.delete(oldestKey);
  }
}

export async function withTrafficCache<T>(
  key: string,
  ttlMs: number,
  fetcher: () => Promise<T>
): Promise<{ value: T; cached: boolean }> {
  const now = Date.now();
  const hit = cacheStore.get(key);
  if (hit && hit.expiresAt > now) {
    return { value: hit.value as T, cached: true };
  }

  const pending = inFlight.get(key);
  if (pending) {
    const val = (await pending) as T;
    return { value: val, cached: true };
  }

  const promise = fetcher()
    .then((result) => {
      pruneCache();
      cacheStore.set(key, { value: result, expiresAt: Date.now() + ttlMs });
      return result;
    })
    .finally(() => {
      inFlight.delete(key);
    });

  inFlight.set(key, promise);
  const value = await promise;
  return { value, cached: false };
}

export class TomTomUpstreamError extends Error {
  status: number;
  constructor(message: string, status = 502) {
    super(message);
    this.name = "TomTomUpstreamError";
    this.status = status;
  }
}

export async function fetchTomTomJson<T>(url: string, timeoutMs = 8000): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, {
      method: "GET",
      signal: AbortSignal.timeout(timeoutMs),
      headers: { Accept: "application/json" },
      cache: "no-store",
    });
  } catch (err) {
    const isTimeout = err instanceof Error && err.name === "TimeoutError";
    throw new TomTomUpstreamError(
      isTimeout
        ? "Traffic service timed out. Please try again."
        : "Unable to reach traffic service.",
      504
    );
  }

  if (res.status === 429) {
    throw new TomTomUpstreamError(
      "TomTom API quota reached temporarily. Please retry shortly.",
      429
    );
  }

  if (res.status === 401 || res.status === 403) {
    throw new TomTomUpstreamError(
      "TomTom API key is invalid or unauthorized for this service.",
      502
    );
  }

  if (!res.ok) {
    throw new TomTomUpstreamError(
      `Traffic service returned HTTP ${res.status}.`,
      502
    );
  }

  return (await res.json()) as T;
}
