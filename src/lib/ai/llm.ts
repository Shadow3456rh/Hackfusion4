import { z } from "zod";
import {
  getActiveTrace,
  logGeneration,
  type GrievanceTraceContext,
} from "@/lib/observability/langfuse";

export interface LLMOptions {
  temperature?: number;
  maxTokens?: number;
  provider?: "gemini" | "ollama";
  trace?: GrievanceTraceContext | null;
  generationName?: string;
  timeoutMs?: number;
}

export interface LLMGenerationMeta {
  model: string;
  provider: string;
  confidence: number | null;
  latencyMs: number;
  retried: boolean;
  traceId: string;
}

export interface LLMJsonResponse<T> {
  data: T;
  meta: LLMGenerationMeta;
}

interface ProviderRawResult<T> {
  data: T;
  model: string;
}

export interface LLMProvider {
  generateJson<T>(
    systemPrompt: string,
    userPrompt: string,
    schema: z.ZodType<T, z.ZodTypeDef, unknown>,
    options?: LLMOptions
  ): Promise<ProviderRawResult<T>>;
  generateEmbeddings(
    texts: string[],
    options?: EmbeddingOptions
  ): Promise<{ embeddings: number[][]; model: string }>;
}

export interface EmbeddingOptions {
  model?: string;
  dimensions?: number;
  provider?: "gemini" | "ollama";
  timeoutMs?: number;
  maxAttempts?: number;
}

function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  label: string
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return new Promise<T>((resolve, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`${label} timed out after ${timeoutMs}ms`));
    }, timeoutMs);
    promise.then(
      (value) => {
        if (timer) clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        if (timer) clearTimeout(timer);
        reject(err);
      }
    );
  });
}

export function getEmbeddingConfig() {
  const provider =
    (cleanEnvVal(process.env.EMBEDDING_PROVIDER) as "gemini" | "ollama" | undefined) ||
    (cleanEnvVal(process.env.LLM_PROVIDER) as "gemini" | "ollama" | undefined) ||
    "gemini";
  const model =
    cleanEnvVal(process.env.EMBEDDING_MODEL) ||
    (provider === "ollama" ? "nomic-embed-text" : "gemini-embedding-001");
  const rawDim = Number(cleanEnvVal(process.env.EMBEDDING_DIM) ?? 768);
  const dimensions = Number.isFinite(rawDim) && rawDim > 0 ? rawDim : 768;
  return { provider, model, dimensions };
}

class GeminiProvider implements LLMProvider {
  async generateJson<T>(
    systemPrompt: string,
    userPrompt: string,
    schema: z.ZodType<T, z.ZodTypeDef, unknown>,
    options?: LLMOptions
  ): Promise<ProviderRawResult<T>> {
    const { GoogleGenAI } = await import("@google/genai");

    const apiKey = cleanEnvVal(process.env.GEMINI_API_KEY);
    if (!apiKey) throw new Error("GEMINI_API_KEY not set");

    const ai = new GoogleGenAI({ apiKey });
    const model = cleanEnvVal(process.env.GEMINI_MODEL) || "gemini-2.0-flash";

    const timeoutMs = options?.timeoutMs ?? 15_000;
    const response = await withTimeout(
      ai.models.generateContent({
        model,
        contents: [{ role: "user", parts: [{ text: userPrompt }] }],
        config: {
          systemInstruction: systemPrompt,
          temperature: options?.temperature ?? 0.3,
          maxOutputTokens: options?.maxTokens ?? 4096,
          responseMimeType: "application/json",
        },
      }),
      timeoutMs,
      `Gemini generateContent (${model})`
    );

    const text = response.text || "";
    const parsed = JSON.parse(text);
    return { data: schema.parse(parsed), model };
  }

  async generateEmbeddings(
    texts: string[],
    options?: EmbeddingOptions
  ): Promise<{ embeddings: number[][]; model: string }> {
    const { GoogleGenAI } = await import("@google/genai");
    const apiKey = cleanEnvVal(process.env.GEMINI_API_KEY);
    if (!apiKey) throw new Error("GEMINI_API_KEY not set");

    const ai = new GoogleGenAI({ apiKey });
    const cfg = getEmbeddingConfig();
    const model = options?.model || cfg.model;
    const outputDimensionality = options?.dimensions ?? cfg.dimensions;

    const timeoutMs = options?.timeoutMs ?? 8_000;
    const response = await withTimeout(
      ai.models.embedContent({
        model,
        contents: texts,
        config: { outputDimensionality },
      }),
      timeoutMs,
      `Gemini embedContent (${model})`
    );

    const vectors = (response.embeddings || []).map((e) => e.values || []);
    if (vectors.length !== texts.length || vectors.some((v) => v.length === 0)) {
      throw new Error(
        `Gemini embedContent returned ${vectors.length} embeddings for ${texts.length} inputs`
      );
    }
    return { embeddings: vectors, model };
  }
}

class OllamaProvider implements LLMProvider {
  async generateJson<T>(
    systemPrompt: string,
    userPrompt: string,
    schema: z.ZodType<T, z.ZodTypeDef, unknown>,
    options?: LLMOptions
  ): Promise<ProviderRawResult<T>> {
    const baseUrl = process.env.OLLAMA_BASE_URL || "http://localhost:11434";
    const model = process.env.OLLAMA_MODEL || "llama3.1";

    const response = await fetch(`${baseUrl}/api/generate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model,
        system: systemPrompt,
        prompt: userPrompt,
        format: "json",
        stream: false,
        options: {
          temperature: options?.temperature ?? 0.3,
          num_predict: options?.maxTokens ?? 4096,
        },
      }),
    });

    if (!response.ok) {
      throw new Error(
        `Ollama error: ${response.status} ${await response.text()}`
      );
    }

    const data = await response.json();
    const parsed = JSON.parse(data.response);
    return { data: schema.parse(parsed), model };
  }

  async generateEmbeddings(
    texts: string[],
    options?: EmbeddingOptions
  ): Promise<{ embeddings: number[][]; model: string }> {
    const baseUrl =
      cleanEnvVal(process.env.OLLAMA_BASE_URL) || "http://localhost:11434";
    const cfg = getEmbeddingConfig();
    const model = options?.model || cfg.model;

    const response = await fetch(`${baseUrl}/api/embed`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model, input: texts }),
    });

    if (!response.ok) {
      throw new Error(
        `Ollama embed error: ${response.status} ${await response.text()}`
      );
    }

    const data = await response.json();
    const embeddings = (data.embeddings || []) as number[][];
    return { embeddings, model };
  }
}

function cleanEnvVal(val: string | undefined): string | undefined {
  if (!val) return undefined;
  const cleaned = val.split("#")[0].trim().replace(/^["']|["']$/g, "").trim();
  return cleaned || undefined;
}

function getProvider(name?: string): LLMProvider {
  const providerName = name || cleanEnvVal(process.env.LLM_PROVIDER) || "gemini";
  switch (providerName) {
    case "gemini":
      return new GeminiProvider();
    case "ollama":
      return new OllamaProvider();
    default:
      throw new Error(`Unknown LLM provider: ${providerName}`);
  }
}

function extractConfidence(data: unknown): number | null {
  if (
    data &&
    typeof data === "object" &&
    "confidence" in data &&
    typeof (data as { confidence?: unknown }).confidence === "number"
  ) {
    return (data as { confidence: number }).confidence;
  }
  return null;
}

export async function generateJsonWithMeta<T>(
  systemPrompt: string,
  userPrompt: string,
  schema: z.ZodType<T, z.ZodTypeDef, unknown>,
  options?: LLMOptions
): Promise<LLMJsonResponse<T>> {
  const providerName =
    options?.provider || cleanEnvVal(process.env.LLM_PROVIDER) || "gemini";
  const fallbackName = cleanEnvVal(process.env.LLM_FALLBACK_PROVIDER);
  const provider = getProvider(providerName);
  const traceCtx = options?.trace ?? getActiveTrace() ?? null;
  const generationName = options?.generationName || "llm-generate-json";
  const configuredModel =
    providerName === "gemini"
      ? cleanEnvVal(process.env.GEMINI_MODEL) || "gemini-2.0-flash"
      : cleanEnvVal(process.env.OLLAMA_MODEL) || "llama3.1";

  const attempt1Start = new Date();
  try {
    const res = await provider.generateJson(
      systemPrompt,
      userPrompt,
      schema,
      options
    );
    const attempt1End = new Date();
    const confidence = extractConfidence(res.data);
    const traceId = logGeneration(traceCtx, {
      name: generationName,
      model: res.model,
      input: { systemPrompt, userPrompt },
      output: res.data,
      startTime: attempt1Start,
      endTime: attempt1End,
      metadata: {
        provider: providerName,
        validationRetry: false,
        attempt: 1,
        confidence,
      },
    });

    return {
      data: res.data,
      meta: {
        model: res.model,
        provider: providerName,
        confidence,
        latencyMs: attempt1End.getTime() - attempt1Start.getTime(),
        retried: false,
        traceId,
      },
    };
  } catch (firstError) {
    const attempt1End = new Date();
    console.warn(`[LLM] Primary attempt failed (${providerName}):`, firstError);
    logGeneration(traceCtx, {
      name: `${generationName}-attempt-1`,
      model: configuredModel,
      input: { systemPrompt, userPrompt },
      output: null,
      startTime: attempt1Start,
      endTime: attempt1End,
      level: "ERROR",
      statusMessage:
        firstError instanceof Error ? firstError.message : String(firstError),
      metadata: {
        provider: providerName,
        validationRetry: false,
        attempt: 1,
      },
    });

    await new Promise((r) => setTimeout(r, 1200));
    const retryStart = new Date();
    try {
      const retryPrompt = `${userPrompt}\n\n[IMPORTANT: Your previous response was invalid JSON or did not match the required schema. Error: ${
        firstError instanceof z.ZodError
          ? firstError.errors
              .map((e) => `${e.path.join(".")}: ${e.message}`)
              .join("; ")
          : String(firstError)
      }. Please return valid JSON matching the schema exactly.]`;

      const res = await provider.generateJson(
        systemPrompt,
        retryPrompt,
        schema,
        options
      );
      const retryEnd = new Date();
      const confidence = extractConfidence(res.data);
      const traceId = logGeneration(traceCtx, {
        name: generationName,
        model: res.model,
        input: { systemPrompt, userPrompt: retryPrompt },
        output: res.data,
        startTime: retryStart,
        endTime: retryEnd,
        metadata: {
          provider: providerName,
          validationRetry: true,
          attempt: 2,
          confidence,
        },
      });

      return {
        data: res.data,
        meta: {
          model: res.model,
          provider: providerName,
          confidence,
          latencyMs: retryEnd.getTime() - attempt1Start.getTime(),
          retried: true,
          traceId,
        },
      };
    } catch (retryError) {
      const retryEnd = new Date();
      console.warn(`[LLM] Retry failed (${providerName}):`, retryError);
      logGeneration(traceCtx, {
        name: `${generationName}-retry-failed`,
        model: configuredModel,
        input: { systemPrompt, userPrompt },
        output: null,
        startTime: retryStart,
        endTime: retryEnd,
        level: "ERROR",
        statusMessage:
          retryError instanceof Error ? retryError.message : String(retryError),
        metadata: {
          provider: providerName,
          validationRetry: true,
          attempt: 2,
        },
      });

      if (fallbackName && fallbackName !== providerName) {
        const fallbackStart = new Date();
        try {
          console.log(`[LLM] Trying fallback provider: ${fallbackName}`);
          const fallback = getProvider(fallbackName);
          const res = await fallback.generateJson(
            systemPrompt,
            userPrompt,
            schema,
            options
          );
          const fallbackEnd = new Date();
          const confidence = extractConfidence(res.data);
          const traceId = logGeneration(traceCtx, {
            name: `${generationName}-fallback`,
            model: res.model,
            input: { systemPrompt, userPrompt },
            output: res.data,
            startTime: fallbackStart,
            endTime: fallbackEnd,
            metadata: {
              provider: fallbackName,
              validationRetry: true,
              fallback: true,
              confidence,
            },
          });

          return {
            data: res.data,
            meta: {
              model: res.model,
              provider: fallbackName,
              confidence,
              latencyMs: fallbackEnd.getTime() - attempt1Start.getTime(),
              retried: true,
              traceId,
            },
          };
        } catch (fallbackError) {
          console.error(
            `[LLM] Fallback also failed (${fallbackName}):`,
            fallbackError
          );
        }
      }

      throw new Error(
        `All LLM attempts failed. Last error: ${
          retryError instanceof Error ? retryError.message : String(retryError)
        }`
      );
    }
  }
}

export async function generateJson<T>(
  systemPrompt: string,
  userPrompt: string,
  schema: z.ZodType<T, z.ZodTypeDef, unknown>,
  options?: LLMOptions
): Promise<T> {
  const { data, meta } = await generateJsonWithMeta(
    systemPrompt,
    userPrompt,
    schema,
    options
  );

  if (data && typeof data === "object" && !Array.isArray(data)) {
    Object.defineProperty(data, "__llmMeta", {
      value: meta,
      enumerable: false,
      configurable: true,
    });
  }

  return data;
}

function parseRetryDelayMs(err: unknown): number | null {
  const msg = err instanceof Error ? err.message : String(err);
  const secMatch =
    msg.match(/retry in\s+([\d.]+)s/i) ||
    msg.match(/"retryDelay"\s*:\s*"(\d+)s"/i);
  if (secMatch) {
    const secs = Number(secMatch[1]);
    if (Number.isFinite(secs) && secs > 0) {
      return Math.ceil(secs * 1000) + 1500;
    }
  }
  if (msg.includes("429") || msg.includes("RESOURCE_EXHAUSTED")) {
    return 62_000;
  }
  return null;
}

export async function generateEmbeddingsBatch(
  texts: string[],
  options?: EmbeddingOptions
): Promise<{ embeddings: number[][]; model: string; dimensions: number }> {
  if (texts.length === 0) {
    const cfg = getEmbeddingConfig();
    return { embeddings: [], model: cfg.model, dimensions: cfg.dimensions };
  }

  const cfg = getEmbeddingConfig();
  const providerName = options?.provider || cfg.provider;
  const provider = getProvider(providerName);
  const dimensions = options?.dimensions ?? cfg.dimensions;
  const maxAttempts = Math.max(1, options?.maxAttempts ?? 2);

  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const res = await provider.generateEmbeddings(texts, {
        ...options,
        dimensions,
      });
      return {
        embeddings: res.embeddings,
        model: res.model,
        dimensions: res.embeddings[0]?.length ?? dimensions,
      };
    } catch (err) {
      lastError = err;
      if (attempt >= maxAttempts) break;
      const rawDelayMs = parseRetryDelayMs(err) ?? attempt * 1000;
      const delayMs = maxAttempts <= 2 ? Math.min(rawDelayMs, 1500) : rawDelayMs;
      console.warn(
        `[Embedding] Attempt ${attempt}/${maxAttempts} failed (${providerName}), retrying in ${Math.round(delayMs / 1000)}s:`,
        err instanceof Error ? err.message.slice(0, 220) : String(err)
      );
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error(`Embedding failed: ${String(lastError)}`);
}

export async function generateEmbedding(
  text: string,
  options?: EmbeddingOptions
): Promise<{ embedding: number[]; model: string; dimensions: number }> {
  const res = await generateEmbeddingsBatch([text], options);
  return {
    embedding: res.embeddings[0],
    model: res.model,
    dimensions: res.dimensions,
  };
}
