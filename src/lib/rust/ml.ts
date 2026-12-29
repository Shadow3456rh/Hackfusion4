// ============================================
// Feature-Flagged Rust Deterministic Rules & PyO3 ML Client + Shadow Mode Logger
// ============================================

import { createHash } from "node:crypto";
import { isRustCoreEnabled, rustPostJson } from "./client";

export type CategoryMlMode = "off" | "shadow" | "hybrid";
export type SlaMlMode = "off" | "shadow" | "active";

function cleanFlag(val: string | undefined): string {
  return (val || "").trim().replace(/^["']|["']$/g, "").toLowerCase();
}

export function isDeterministicStatusEnabled(
  env: Record<string, string | undefined> = process.env
): boolean {
  return cleanFlag(env.ML_DETERMINISTIC_STATUS_ENABLED) === "true";
}

export function isDeterministicClusterSummaryEnabled(
  env: Record<string, string | undefined> = process.env
): boolean {
  return cleanFlag(env.ML_DETERMINISTIC_CLUSTER_SUMMARY_ENABLED) === "true";
}

export function isFollowUpFsmEnabled(
  env: Record<string, string | undefined> = process.env
): boolean {
  return cleanFlag(env.ML_FOLLOWUP_FSM_ENABLED) === "true";
}

export function isMediaQualityPrecheckEnabled(
  env: Record<string, string | undefined> = process.env
): boolean {
  return cleanFlag(env.ML_MEDIA_QUALITY_PRECHECK_ENABLED) === "true";
}

export function getCategoryMlMode(
  env: Record<string, string | undefined> = process.env
): CategoryMlMode {
  const mode = cleanFlag(env.ML_CATEGORY_MODE);
  if (mode === "shadow" || mode === "hybrid") return mode;
  return "off";
}

export function getSlaMlMode(
  env: Record<string, string | undefined> = process.env
): SlaMlMode {
  const mode = cleanFlag(env.ML_SLA_MODE);
  if (mode === "shadow" || mode === "active") return mode;
  return "off";
}

export interface RustStatusParseResult {
  trackingRef: string | null;
  issueDescription: string | null;
  area: string | null;
  language: string;
  resolvedDeterministically: boolean;
}

export async function parseStatusQueryViaRust(
  query: string,
  knownTalukas: string[] = [],
  env?: Record<string, string | undefined>
): Promise<RustStatusParseResult | null> {
  if (!isRustCoreEnabled(env)) return null;
  return rustPostJson<
    { query: string; knownTalukas: string[] },
    RustStatusParseResult
  >("/v1/status/parse", { query, knownTalukas }, { env, timeoutMs: 1000 });
}

export async function renderStatusResponseViaRust(
  payload: {
    language: string;
    trackingRef: string;
    status: string;
    category: string;
    locationText?: string | null;
    clusterReportCount?: number;
    lastStatusNote?: string | null;
  },
  env?: Record<string, string | undefined>
): Promise<string | null> {
  if (!isRustCoreEnabled(env)) return null;
  const res = await rustPostJson<typeof payload, { response: string }>(
    "/v1/status/render",
    payload,
    { env, timeoutMs: 1000 }
  );
  return res?.response || null;
}

export interface RustIntakeRulesResult {
  detectedLanguage: string;
  missingFields: string[];
  isVagueOrBrief: boolean;
  abusiveLanguage: boolean;
  escalationFloor: boolean;
  safetyFloor: boolean;
  shouldForceFollowup: boolean;
  shouldCompleteFollowup: boolean;
  nextSlot: string | null;
}

export async function evaluateIntakeRulesViaRust(
  payload: {
    transcript: string;
    language?: string | null;
    categoryId?: string | null;
    category?: string | null;
    locationText?: string | null;
    durationText?: string | null;
    confidence?: number | null;
    questionsAsked?: number;
  },
  env?: Record<string, string | undefined>
): Promise<RustIntakeRulesResult | null> {
  if (!isRustCoreEnabled(env)) return null;
  return rustPostJson<typeof payload, RustIntakeRulesResult>(
    "/v1/intake/rules",
    payload,
    { env, timeoutMs: 1000 }
  );
}

export interface RustCategoryPrediction {
  categoryId: string;
  confidence: number;
  top3: Array<{ categoryId: string; probability: number }>;
  vocabCoverage: number;
  oodScore: number;
  oodFlag: boolean;
  modelVersion: string;
  cached: boolean;
}

export async function predictCategoryViaRust(
  text: string,
  env?: Record<string, string | undefined>
): Promise<RustCategoryPrediction | null> {
  if (!isRustCoreEnabled(env) || !text.trim()) return null;
  return rustPostJson<{ text: string }, RustCategoryPrediction>(
    "/v1/ml/category",
    { text },
    { env, timeoutMs: 1000 }
  );
}

export interface RustSlaMlItem {
  reportId: string;
  elapsedRatio: number;
  p90Ratio: number;
  backlogNorm: number;
  reopenScore: number;
  slaDays: number;
  isSensitive: boolean;
  isHighOrCritical: boolean;
  catBreachRate: number;
}

export interface RustSlaMlBatchResponse {
  results: Array<{
    reportId: string;
    breachProbability: number;
    modelVersion: string;
  }>;
  modelVersion: string;
}

export async function predictSlaBatchViaRust(
  items: RustSlaMlItem[],
  env?: Record<string, string | undefined>
): Promise<RustSlaMlBatchResponse | null> {
  if (!isRustCoreEnabled(env) || items.length === 0) return null;
  return rustPostJson<{ items: RustSlaMlItem[] }, RustSlaMlBatchResponse>(
    "/v1/ml/sla",
    { items },
    { env, timeoutMs: 1500 }
  );
}

function hashIdentifier(raw: string): string {
  return createHash("sha256").update(raw).digest("hex").slice(0, 12);
}

/**
 * Strictly read-only, fire-and-forget shadow telemetry comparing ML category
 * prediction against LLM extraction. Never mutates responses, DB, or PII logs.
 */
export function runCategoryShadowComparison(params: {
  textForModel: string;
  llmCategoryId: string | null;
  llmConfidence: number;
  traceId?: string | null;
  env?: Record<string, string | undefined>;
}): void {
  const startMs = Date.now();
  const refHash = hashIdentifier(
    params.traceId || `${params.llmCategoryId || "none"}:${params.textForModel.slice(0, 64)}`
  );

  void predictCategoryViaRust(params.textForModel, params.env)
    .then((ml) => {
      if (!ml) return;
      console.info(
        JSON.stringify({
          event: "ml_shadow_category",
          refHash,
          modelVersion: ml.modelVersion,
          llmCategoryId: params.llmCategoryId,
          mlCategoryId: ml.categoryId,
          agree: Boolean(params.llmCategoryId && ml.categoryId === params.llmCategoryId),
          llmConfidence: Math.round(params.llmConfidence * 1000) / 1000,
          mlConfidence: ml.confidence,
          oodFlag: ml.oodFlag,
          oodScore: ml.oodScore,
          cached: ml.cached,
          latencyMs: Date.now() - startMs,
        })
      );
    })
    .catch(() => {
      // Shadow telemetry must never affect live request execution
    });
}

/**
 * Strictly read-only, fire-and-forget shadow telemetry comparing PyO3 SLA ML
 * probabilities against deterministic `predictBreachRisk` scores.
 */
export function runSlaShadowComparison(params: {
  items: RustSlaMlItem[];
  deterministicScoresById: Map<string, number>;
  env?: Record<string, string | undefined>;
}): void {
  if (params.items.length === 0) return;
  const startMs = Date.now();

  void predictSlaBatchViaRust(params.items, params.env)
    .then((mlRes) => {
      if (!mlRes) return;
      let totalAbsDiff = 0;
      let compared = 0;
      for (const r of mlRes.results) {
        const det = params.deterministicScoresById.get(r.reportId);
        if (typeof det === "number") {
          totalAbsDiff += Math.abs(det - r.breachProbability);
          compared += 1;
        }
      }
      console.info(
        JSON.stringify({
          event: "ml_shadow_sla",
          modelVersion: mlRes.modelVersion,
          comparedCount: compared,
          meanAbsDiff:
            compared > 0 ? Math.round((totalAbsDiff / compared) * 10000) / 10000 : null,
          latencyMs: Date.now() - startMs,
        })
      );
    })
    .catch(() => {
      // Shadow telemetry must never affect live sweep execution
    });
}
