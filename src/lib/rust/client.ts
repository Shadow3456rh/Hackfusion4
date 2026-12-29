// ============================================
// Internal Rust Core Sidecar Client (with circuit breaker & safe TS fallback)
// ============================================

export interface RustCoreConfig {
  enabled: boolean;
  baseUrl: string;
  secret: string;
  timeoutMs: number;
}

export class RustValidationError extends Error {
  public readonly statusCode: number;

  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = "RustValidationError";
    this.statusCode = statusCode;
  }
}

export interface RustBinaryResult {
  buffer: Buffer;
  headers: Headers;
}

export interface RustRequestOptions {
  env?: Record<string, string | undefined>;
  timeoutMs?: number;
}

const CIRCUIT_FAILURE_THRESHOLD = 5;
const CIRCUIT_OPEN_MS = 15_000;

let consecutiveFailures = 0;
let circuitOpenUntil = 0;

function cleanEnvVal(val: string | undefined): string | undefined {
  return val?.trim().replace(/^["']|["']$/g, "").trim() || undefined;
}

export function resolveRustCoreConfig(
  env: Record<string, string | undefined> = process.env
): RustCoreConfig {
  const enabled = cleanEnvVal(env.RUST_CORE_ENABLED) === "true";
  const baseUrl = (
    cleanEnvVal(env.RUST_CORE_URL) || "http://127.0.0.1:4100"
  ).replace(/\/+$/, "");
  const secret = cleanEnvVal(env.RUST_INTERNAL_SECRET) || "";
  const rawTimeout = Number(cleanEnvVal(env.RUST_CORE_TIMEOUT_MS) || 3000);
  const timeoutMs =
    Number.isFinite(rawTimeout) && rawTimeout > 0 ? rawTimeout : 3000;

  return { enabled, baseUrl, secret, timeoutMs };
}

export function isRustCoreEnabled(
  env: Record<string, string | undefined> = process.env
): boolean {
  const cfg = resolveRustCoreConfig(env);
  return cfg.enabled && Boolean(cfg.secret);
}

export function resetRustCircuitBreaker(): void {
  consecutiveFailures = 0;
  circuitOpenUntil = 0;
}

function isCircuitOpen(usingCustomEnv: boolean): boolean {
  // Don't let global circuit breaker interfere with explicit env overrides in tests
  if (usingCustomEnv) return false;
  return Date.now() < circuitOpenUntil;
}

function recordSuccess(usingCustomEnv: boolean): void {
  if (usingCustomEnv) return;
  consecutiveFailures = 0;
  circuitOpenUntil = 0;
}

function recordFailure(usingCustomEnv: boolean): void {
  if (usingCustomEnv) return;
  consecutiveFailures += 1;
  if (consecutiveFailures >= CIRCUIT_FAILURE_THRESHOLD) {
    circuitOpenUntil = Date.now() + CIRCUIT_OPEN_MS;
  }
}

export async function rustHealthCheck(
  env: Record<string, string | undefined> = process.env
): Promise<{ ok: boolean; status?: number; service?: string; version?: string }> {
  const cfg = resolveRustCoreConfig(env);
  try {
    const res = await fetch(`${cfg.baseUrl}/healthz`, {
      method: "GET",
      signal: AbortSignal.timeout(Math.min(cfg.timeoutMs, 2000)),
      cache: "no-store",
    });
    if (!res.ok) return { ok: false, status: res.status };
    const data = (await res.json()) as {
      status?: string;
      service?: string;
      version?: string;
    };
    return {
      ok: data.status === "ok",
      status: res.status,
      service: data.service,
      version: data.version,
    };
  } catch {
    return { ok: false };
  }
}

async function parseErrorMessage(res: Response): Promise<string> {
  try {
    const data = (await res.json()) as { error?: string };
    if (typeof data?.error === "string" && data.error.trim()) {
      return data.error;
    }
  } catch {
    // ignore non-JSON error body
  }
  return `Rust core request failed with HTTP ${res.status}`;
}

/**
 * Posts JSON to the internal Rust sidecar.
 * - Throws `RustValidationError` on HTTP 400/413/422 (caller must NOT silently bypass validation).
 * - Returns `null` when disabled, circuit is open, or transport/5xx error occurs (caller falls back to TS).
 */
export async function rustPostJson<TReq, TRes>(
  path: string,
  body: TReq,
  options?: RustRequestOptions
): Promise<TRes | null> {
  const usingCustomEnv = Boolean(options?.env);
  const cfg = resolveRustCoreConfig(options?.env);
  if (!cfg.enabled || !cfg.secret) return null;
  if (isCircuitOpen(usingCustomEnv)) return null;

  const timeoutMs = options?.timeoutMs ?? cfg.timeoutMs;
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;

  try {
    const res = await fetch(`${cfg.baseUrl}${normalizedPath}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${cfg.secret}`,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
      cache: "no-store",
    });

    if (res.status === 400 || res.status === 413 || res.status === 422) {
      recordSuccess(usingCustomEnv);
      throw new RustValidationError(await parseErrorMessage(res), res.status);
    }

    if (!res.ok) {
      recordFailure(usingCustomEnv);
      return null;
    }

    recordSuccess(usingCustomEnv);
    return (await res.json()) as TRes;
  } catch (err) {
    if (err instanceof RustValidationError) throw err;
    recordFailure(usingCustomEnv);
    return null;
  }
}

/**
 * Posts raw binary data (e.g., image buffers) to the internal Rust sidecar.
 * - Throws `RustValidationError` on HTTP 400/413/422.
 * - Returns `null` on disabled/circuit-open/transport/5xx failure.
 */
export async function rustPostBinary(
  path: string,
  buffer: Buffer,
  extraHeaders?: Record<string, string>,
  options?: RustRequestOptions
): Promise<RustBinaryResult | null> {
  const usingCustomEnv = Boolean(options?.env);
  const cfg = resolveRustCoreConfig(options?.env);
  if (!cfg.enabled || !cfg.secret) return null;
  if (isCircuitOpen(usingCustomEnv)) return null;

  const timeoutMs = options?.timeoutMs ?? cfg.timeoutMs;
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;

  try {
    const res = await fetch(`${cfg.baseUrl}${normalizedPath}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/octet-stream",
        Authorization: `Bearer ${cfg.secret}`,
        ...extraHeaders,
      },
      body: new Uint8Array(buffer),
      signal: AbortSignal.timeout(timeoutMs),
      cache: "no-store",
    });

    if (res.status === 400 || res.status === 413 || res.status === 422) {
      recordSuccess(usingCustomEnv);
      throw new RustValidationError(await parseErrorMessage(res), res.status);
    }

    if (!res.ok) {
      recordFailure(usingCustomEnv);
      return null;
    }

    recordSuccess(usingCustomEnv);
    const out = Buffer.from(await res.arrayBuffer());
    return { buffer: out, headers: res.headers };
  } catch (err) {
    if (err instanceof RustValidationError) throw err;
    recordFailure(usingCustomEnv);
    return null;
  }
}

/**
 * Posts JSON to Rust and returns raw UTF-8 response body + headers (e.g., GeoJSON proxy cache).
 */
export async function rustPostText(
  path: string,
  body: unknown,
  options?: RustRequestOptions
): Promise<{ text: string; headers: Headers } | null> {
  const usingCustomEnv = Boolean(options?.env);
  const cfg = resolveRustCoreConfig(options?.env);
  if (!cfg.enabled || !cfg.secret) return null;
  if (isCircuitOpen(usingCustomEnv)) return null;

  const timeoutMs = options?.timeoutMs ?? cfg.timeoutMs;
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;

  try {
    const res = await fetch(`${cfg.baseUrl}${normalizedPath}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${cfg.secret}`,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
      cache: "no-store",
    });

    if (res.status === 400 || res.status === 413 || res.status === 422) {
      recordSuccess(usingCustomEnv);
      throw new RustValidationError(await parseErrorMessage(res), res.status);
    }

    if (!res.ok) {
      recordFailure(usingCustomEnv);
      return null;
    }

    recordSuccess(usingCustomEnv);
    return { text: await res.text(), headers: res.headers };
  } catch (err) {
    if (err instanceof RustValidationError) throw err;
    recordFailure(usingCustomEnv);
    return null;
  }
}
