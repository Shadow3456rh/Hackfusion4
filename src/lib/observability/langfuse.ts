import { AsyncLocalStorage } from "node:async_hooks";
import { randomBytes } from "node:crypto";
import { LangfuseSpanProcessor } from "@langfuse/otel";
import {
  setLangfuseTracerProvider,
  startObservation,
  type LangfuseSpan,
} from "@langfuse/tracing";
import { BasicTracerProvider } from "@opentelemetry/sdk-trace-base";
import { scrubObjectPii } from "@/lib/security/prompt-guard";

export interface GrievanceTraceContext {
  traceId: string;
  enabled: boolean;
  rootSpan: LangfuseSpan | null;
  span?: LangfuseSpan | null;
}

export interface LogGenerationParams {
  name: string;
  model: string;
  input: unknown;
  output?: unknown;
  startTime: Date;
  endTime: Date;
  level?: "DEBUG" | "DEFAULT" | "WARNING" | "ERROR";
  statusMessage?: string;
  metadata?: Record<string, unknown>;
}

interface LangfuseRuntime {
  provider: BasicTracerProvider;
  processor: LangfuseSpanProcessor;
  openRootSpans: Set<LangfuseSpan>;
}

const globalForLangfuse = globalThis as unknown as {
  __civitasLangfuseOtel?: LangfuseRuntime | null;
  __civitasLangfuseWarned?: boolean;
};

const traceStorage = new AsyncLocalStorage<GrievanceTraceContext>();

function cleanEnv(val: string | undefined): string | undefined {
  return val?.trim().replace(/^["']|["']$/g, "").trim() || undefined;
}

export function getLangfuseConfig() {
  const publicKey = cleanEnv(process.env.LANGFUSE_PUBLIC_KEY);
  const secretKey = cleanEnv(process.env.LANGFUSE_SECRET_KEY);
  const host =
    cleanEnv(process.env.LANGFUSE_HOST) ||
    cleanEnv(process.env.LANGFUSE_BASE_URL) ||
    cleanEnv(process.env.LANGFUSE_BASEURL) ||
    "https://cloud.langfuse.com";

  return { publicKey, secretKey, host };
}

export function isLangfuseEnabled(): boolean {
  const { publicKey, secretKey } = getLangfuseConfig();
  return Boolean(publicKey && secretKey);
}

/**
 * Builds a deep link to a Langfuse trace from its traceId using the configured host.
 */
export function buildLangfuseTraceUrl(traceId?: string | null): string | null {
  if (!traceId || !traceId.trim()) return null;
  const { host } = getLangfuseConfig();
  const baseHost = host.replace(/\/+$/, "");
  const projectId = cleanEnv(process.env.LANGFUSE_PROJECT_ID);
  if (projectId) {
    return `${baseHost}/project/${encodeURIComponent(projectId)}/traces/${encodeURIComponent(traceId.trim())}`;
  }
  return `${baseHost}/traces/${encodeURIComponent(traceId.trim())}`;
}

function getLangfuseRuntime(): LangfuseRuntime | null {
  const { publicKey, secretKey, host } = getLangfuseConfig();

  if (!publicKey || !secretKey) {
    if (!globalForLangfuse.__civitasLangfuseWarned) {
      globalForLangfuse.__civitasLangfuseWarned = true;
      console.warn(
        "[Langfuse] LANGFUSE_PUBLIC_KEY or LANGFUSE_SECRET_KEY missing; tracing is running as no-op."
      );
    }
    return null;
  }

  if (!globalForLangfuse.__civitasLangfuseOtel) {
    const processor = new LangfuseSpanProcessor({
      publicKey,
      secretKey,
      baseUrl: host,
      flushAt: 1,
      flushInterval: 1,
    });
    const provider = new BasicTracerProvider({
      spanProcessors: [processor],
    });
    setLangfuseTracerProvider(provider);
    globalForLangfuse.__civitasLangfuseOtel = {
      provider,
      processor,
      openRootSpans: new Set(),
    };
  }

  return globalForLangfuse.__civitasLangfuseOtel;
}

function normalizeTraceId(raw?: string | null): string | undefined {
  if (!raw) return undefined;
  const hex = raw.trim().replace(/-/g, "").toLowerCase();
  return /^[0-9a-f]{32}$/.test(hex) ? hex : undefined;
}

export function getActiveTrace(): GrievanceTraceContext | undefined {
  return traceStorage.getStore();
}

export function runWithTrace<T>(
  ctx: GrievanceTraceContext,
  fn: () => Promise<T>
): Promise<T> {
  return traceStorage.run(ctx, fn);
}

/**
 * Starts (or attaches to) a Langfuse trace via OpenTelemetry for a grievance pipeline run.
 * If keys are missing, logs a warning once and returns a safe no-op context.
 */
export function startGrievanceTrace(
  grievanceId: string,
  options?: {
    traceId?: string | null;
    name?: string;
    input?: unknown;
    metadata?: Record<string, unknown>;
  }
): GrievanceTraceContext {
  const runtime = getLangfuseRuntime();
  const providedTraceId = normalizeTraceId(options?.traceId);

  if (!runtime) {
    return {
      traceId: providedTraceId || randomBytes(16).toString("hex"),
      enabled: false,
      rootSpan: null,
      span: null,
    };
  }

  const rootSpan = startObservation(
    options?.name || "grievance-pipeline",
    {
      input: scrubObjectPii(options?.input),
      metadata: scrubObjectPii({
        grievanceId,
        ...options?.metadata,
      }) as Record<string, unknown>,
    },
    providedTraceId
      ? {
          parentSpanContext: {
            traceId: providedTraceId,
            spanId: randomBytes(8).toString("hex"),
            traceFlags: 1,
            isRemote: true,
          },
        }
      : undefined
  );

  if (process.env.LANGFUSE_PUBLIC_TRACES === "true") {
    rootSpan.setTraceAsPublic();
  }

  runtime.openRootSpans.add(rootSpan);

  return {
    traceId: rootSpan.traceId,
    enabled: true,
    rootSpan,
    span: null,
  };
}

/**
 * Executes `fn` inside a child Langfuse OpenTelemetry span attached to `traceCtx`.
 */
export async function withSpan<T>(
  traceCtx: GrievanceTraceContext | null | undefined,
  name: string,
  fn: (spanCtx: GrievanceTraceContext) => Promise<T>,
  input?: unknown
): Promise<T> {
  const resolvedTrace = traceCtx ?? getActiveTrace() ?? null;
  const parent = resolvedTrace?.span ?? resolvedTrace?.rootSpan ?? null;

  if (!resolvedTrace || !resolvedTrace.enabled || !parent) {
    const noopCtx: GrievanceTraceContext = resolvedTrace ?? {
      traceId: randomBytes(16).toString("hex"),
      enabled: false,
      rootSpan: null,
      span: null,
    };
    return traceStorage.run(noopCtx, () => fn(noopCtx));
  }

  const span = parent.startObservation(name, { input });
  const childCtx: GrievanceTraceContext = {
    ...resolvedTrace,
    span,
  };

  try {
    const result = await traceStorage.run(childCtx, () => fn(childCtx));
    span.update({ output: result });
    span.end();
    return result;
  } catch (error) {
    span.update({
      level: "ERROR",
      statusMessage: error instanceof Error ? error.message : String(error),
    });
    span.end();
    throw error;
  }
}

/**
 * Records an LLM generation observation on the active span/trace.
 */
export function logGeneration(
  traceCtx: GrievanceTraceContext | null | undefined,
  params: LogGenerationParams
): string {
  const active = traceCtx ?? getActiveTrace();
  const resolvedCtx =
    active ??
    startGrievanceTrace("standalone-llm", {
      name: params.name,
    });

  const parent = resolvedCtx.span ?? resolvedCtx.rootSpan;
  if (resolvedCtx.enabled && parent) {
    const gen = startObservation(
      params.name,
      {
        model: params.model,
        input: params.input,
        output: params.output,
        level: params.level,
        statusMessage: params.statusMessage,
        metadata: {
          latencyMs: params.endTime.getTime() - params.startTime.getTime(),
          ...params.metadata,
        },
      },
      {
        asType: "generation",
        parentSpanContext: parent.otelSpan.spanContext(),
        startTime: params.startTime,
      }
    );
    gen.end(params.endTime);
  }

  return resolvedCtx.traceId;
}

/**
 * Ends open root spans and flushes OpenTelemetry spans to Langfuse before returning.
 */
export async function flushLangfuse(timeoutMs = 1500): Promise<{
  flushed: boolean;
  enabled: boolean;
  error?: string;
}> {
  const runtime = getLangfuseRuntime();
  if (!runtime) {
    return { flushed: false, enabled: false };
  }

  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    for (const rootSpan of runtime.openRootSpans) {
      try {
        rootSpan.end();
      } catch {
        // already ended
      }
    }
    runtime.openRootSpans.clear();
    await Promise.race([
      Promise.all([
        runtime.processor.forceFlush(),
        runtime.provider.forceFlush(),
      ]),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error(`Langfuse flush timed out after ${timeoutMs}ms`)),
          timeoutMs
        );
      }),
    ]);
    return { flushed: true, enabled: true };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.warn("[Langfuse] Flush failed:", message);
    return { flushed: false, enabled: true, error: message };
  } finally {
    if (timer) clearTimeout(timer);
  }
}
