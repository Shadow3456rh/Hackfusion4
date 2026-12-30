import type { Category } from "@prisma/client";
import {
  createManualReviewReport,
  extractReportWithMeta,
} from "@/lib/ai/extract";
import { getFollowUp } from "@/lib/ai/followup";
import type { ExtractionResult, FollowUpResult } from "@/lib/ai/schemas";
import { getTalukas, resolveCategory } from "@/lib/catalog/categories";
import type { GrievanceTraceContext } from "@/lib/observability/langfuse";
import {
  getCategoryMlMode,
  predictCategoryViaRust,
  runCategoryShadowComparison,
} from "@/lib/rust/ml";

export interface IntakeAgentInput {
  transcript: string;
  originalLanguage?: string;
  gpsCoords?: { lat: number; lng: number } | null;
  locationText?: string | null;
  address?: string | null;
  trace?: GrievanceTraceContext | null;
  preExtracted?: Partial<ExtractionResult> & {
    needsManualReview?: boolean;
    model?: string | null;
    translatedText?: string | null;
    summary?: string | null;
  };
}

export interface IntakeAgentOutput {
  category_id: string | null;
  category: string;
  subcategory: string | null;
  resolvedCategory: Category | null;
  description: string;
  originalText: string;
  originalLanguage: string;
  translatedText: string | null;
  structuredDescriptionHi: string | null;
  structuredDescriptionMr: string | null;
  summary: string | null;
  location: {
    taluka: string | null;
    locationText: string | null;
    coordinates: { lat: number | null; lng: number | null };
    address: string | null;
  };
  urgency: {
    severity: number;
    urgencyReason: string | null;
    safetyRisk: boolean;
    durationText: string | null;
  };
  missing_details: string[];
  confidence: number;
  model: string;
  needsManualReview: boolean;
  emotion: {
    sentiment: string | null;
    emotionTags: string[];
    emotionIntensity: string | null;
    abusiveLanguage: boolean;
    escalationFlag: boolean;
    toneRewriteNote: string | null;
    citizenVoiceSummary: string;
  };
}

function detectTalukaFromText(
  textParts: Array<string | null | undefined>,
  talukas: string[]
): string | null {
  const combined = textParts
    .filter((v): v is string => Boolean(v && v.trim()))
    .join(" ")
    .toLowerCase();
  if (!combined) return null;
  return talukas.find((t) => combined.includes(t.toLowerCase())) ?? null;
}

export async function runIntakeFollowUp(
  currentReport: Partial<ExtractionResult>,
  conversationHistory: Array<{ role: "citizen" | "assistant"; text: string }>,
  questionsAsked: number
): Promise<FollowUpResult> {
  return getFollowUp(currentReport, conversationHistory, questionsAsked);
}

export async function runIntakeAgent(
  input: IntakeAgentInput
): Promise<IntakeAgentOutput> {
  let extracted: ExtractionResult;
  let modelName =
    input.preExtracted?.model || process.env.GEMINI_MODEL || "gemini-2.5-flash";
  let needsManualReview = Boolean(input.preExtracted?.needsManualReview);

  if (input.preExtracted) {
    extracted = {
      language: input.preExtracted.language || input.originalLanguage || "en",
      categoryId: input.preExtracted.categoryId ?? null,
      category: input.preExtracted.category || "Uncategorized",
      subcategory: input.preExtracted.subcategory ?? null,
      confidence:
        typeof input.preExtracted.confidence === "number"
          ? input.preExtracted.confidence
          : needsManualReview
          ? 0.2
          : 0.85,
      locationText:
        input.preExtracted.locationText ?? input.locationText ?? null,
      durationText: input.preExtracted.durationText ?? null,
      severity: input.preExtracted.severity ?? 3,
      urgencyReason: input.preExtracted.urgencyReason ?? null,
      safetyRisk: Boolean(input.preExtracted.safetyRisk),
      sentiment: input.preExtracted.sentiment ?? null,
      emotionTags: input.preExtracted.emotionTags ?? [],
      emotionIntensity: input.preExtracted.emotionIntensity ?? "medium",
      abusiveLanguage: Boolean(input.preExtracted.abusiveLanguage),
      escalationFlag: Boolean(input.preExtracted.escalationFlag),
      toneRewriteNote: input.preExtracted.toneRewriteNote ?? null,
      structuredDescription:
        input.preExtracted.structuredDescription || input.transcript,
      structuredDescriptionHi:
        input.preExtracted.structuredDescriptionHi ?? null,
      structuredDescriptionMr:
        input.preExtracted.structuredDescriptionMr ?? null,
      citizenVoiceSummary:
        input.preExtracted.citizenVoiceSummary || input.transcript,
      missingFields: input.preExtracted.missingFields ?? [],
    };
  } else {
    try {
      const res = await extractReportWithMeta(
        input.transcript,
        input.gpsCoords,
        input.trace
      );
      extracted = res.data;
      modelName = res.meta.model;
    } catch {
      extracted = createManualReviewReport(
        input.transcript,
        input.originalLanguage || "en"
      );
      needsManualReview = true;
    }
  }

  const [resolvedCategory, talukas] = await Promise.all([
    resolveCategory({
      categoryId: extracted.categoryId,
      category: extracted.category,
      subcategory: extracted.subcategory,
    }).catch(() => null),
    getTalukas().catch(() => [] as string[]),
  ]);

  const finalLocationText =
    extracted.locationText ?? input.locationText ?? input.address ?? null;
  const matchedTaluka = detectTalukaFromText(
    [finalLocationText, input.address, input.transcript],
    talukas
  );

  // Feature-flagged ML category prediction (shadow = read-only telemetry; hybrid = safe non-sensitive assist)
  const mlCategoryMode = getCategoryMlMode();
  const textForModel = extracted.structuredDescription || input.transcript;
  let finalCategory = resolvedCategory;
  let finalConfidence =
    typeof extracted.confidence === "number" ? extracted.confidence : 0;

  if (mlCategoryMode === "shadow") {
    runCategoryShadowComparison({
      textForModel,
      llmCategoryId: resolvedCategory?.category_id ?? null,
      llmConfidence: finalConfidence,
      traceId: input.trace?.traceId ?? null,
    });
  } else if (
    mlCategoryMode === "hybrid" &&
    !resolvedCategory?.sensitive &&
    (!resolvedCategory || finalConfidence < 0.7)
  ) {
    const mlPred = await predictCategoryViaRust(textForModel);
    if (mlPred && !mlPred.oodFlag && mlPred.confidence >= 0.85) {
      const mlResolved = await resolveCategory({
        categoryId: mlPred.categoryId,
      }).catch(() => null);
      if (mlResolved && !mlResolved.sensitive) {
        finalCategory = mlResolved;
        finalConfidence = mlPred.confidence;
        modelName = `${modelName}+${mlPred.modelVersion}`;
      }
    }
  }

  return {
    category_id: finalCategory?.category_id ?? null,
    category: finalCategory?.category ?? extracted.category ?? "Uncategorized",
    subcategory: finalCategory?.subcategory ?? extracted.subcategory ?? null,
    resolvedCategory: finalCategory,
    description: extracted.structuredDescription || input.transcript,
    originalText: input.transcript,
    originalLanguage: extracted.language || input.originalLanguage || "en",
    translatedText:
      input.preExtracted?.translatedText ??
      extracted.structuredDescription ??
      null,
    structuredDescriptionHi: extracted.structuredDescriptionHi ?? null,
    structuredDescriptionMr: extracted.structuredDescriptionMr ?? null,
    summary:
      input.preExtracted?.summary ??
      extracted.citizenVoiceSummary ??
      extracted.structuredDescription ??
      null,
    location: {
      taluka: matchedTaluka,
      locationText: finalLocationText,
      coordinates: {
        lat: input.gpsCoords?.lat ?? null,
        lng: input.gpsCoords?.lng ?? null,
      },
      address: input.address ?? finalLocationText,
    },
    urgency: {
      severity: extracted.severity ?? 3,
      urgencyReason: extracted.urgencyReason ?? null,
      safetyRisk:
        Boolean(extracted.safetyRisk) || Boolean(finalCategory?.sensitive),
      durationText: extracted.durationText ?? null,
    },
    missing_details: extracted.missingFields ?? [],
    confidence: finalConfidence,
    model: modelName,
    needsManualReview,
    emotion: {
      sentiment: extracted.sentiment ?? null,
      emotionTags: extracted.emotionTags ?? [],
      emotionIntensity: extracted.emotionIntensity ?? null,
      abusiveLanguage: Boolean(extracted.abusiveLanguage),
      escalationFlag: Boolean(extracted.escalationFlag),
      toneRewriteNote: extracted.toneRewriteNote ?? null,
      citizenVoiceSummary: extracted.citizenVoiceSummary || input.transcript,
    },
  };
}
