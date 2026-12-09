import { readFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import {
  getActiveTrace,
  logGeneration,
  type GrievanceTraceContext,
} from "@/lib/observability/langfuse";
import { detectImageMimeFromBytes } from "@/lib/storage/supabaseS3";

export const IMAGE_ANALYSIS_UNVERIFIED_LABEL =
  "AI-generated, unverified" as const;

export const ImageMatchStatusEnum = z.enum([
  "MATCH",
  "PARTIAL_MATCH",
  "MISMATCH",
  "UNABLE_TO_VERIFY",
]);

export type ImageMatchStatus = z.infer<typeof ImageMatchStatusEnum>;

export const SingleImageFindingSchema = z.object({
  index: z.number().int().min(0),
  description: z.string().min(1),
  matchesComplaint: z.boolean(),
  confidence: z.number().min(0).max(1),
  visibleObjects: z.array(z.string()).default([]),
  concernNote: z.string().nullable().optional().default(null),
});

export const GeminiImageVerificationSchema = z.object({
  overallMatch: ImageMatchStatusEnum,
  confidence: z.number().min(0).max(1),
  adminDescription: z.string().min(1),
  verificationSummary: z.string().min(1),
  mismatchReasons: z.array(z.string()).default([]),
  images: z.array(SingleImageFindingSchema).default([]),
});

export interface ImageAnalysisRecord {
  overallMatch: ImageMatchStatus;
  confidence: number;
  adminDescription: string;
  verificationSummary: string;
  mismatchReasons: string[];
  images: Array<z.infer<typeof SingleImageFindingSchema> & { url?: string }>;
  model: string;
  analyzedAt: string;
  label: typeof IMAGE_ANALYSIS_UNVERIFIED_LABEL;
}

export interface LoadedImagePart {
  index: number;
  url: string;
  mimeType: string;
  base64: string;
}

export interface AnalyzeComplaintImagesInput {
  photoUrls: string[];
  complaintText: string;
  structuredDescription?: string | null;
  category?: string | null;
  subcategory?: string | null;
  locationText?: string | null;
  trace?: GrievanceTraceContext | null;
  /** Optional injected parts/analyzer for deterministic unit testing */
  loadedPartsOverride?: LoadedImagePart[];
  visionCallerOverride?: (params: {
    systemPrompt: string;
    userPrompt: string;
    parts: LoadedImagePart[];
    model: string;
  }) => Promise<unknown>;
}

const MAX_ANALYZED_IMAGES = 5;
const MAX_FETCH_BYTES = 10 * 1024 * 1024;

function cleanEnvVal(val: string | undefined): string | undefined {
  return val?.trim().replace(/^["']|["']$/g, "").trim() || undefined;
}

function parseJsonSafe(text: string): unknown {
  const cleaned = text
    .trim()
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/\s*```$/i, "");
  return JSON.parse(cleaned);
}

/**
 * Loads an evidence photo (from local public/uploads or remote HTTP/HTTPS URL such as Supabase S3)
 * and encodes it as base64 for multimodal Gemini inspection.
 */
export async function loadImagePart(
  url: string,
  index: number
): Promise<LoadedImagePart | null> {
  const trimmed = url.trim();
  if (!trimmed) return null;

  try {
    let buffer: Buffer;
    let fallbackMime: string | null = null;

    if (trimmed.startsWith("/uploads/")) {
      const uploadsRoot = path.resolve(process.cwd(), "public", "uploads");
      const relative = trimmed.replace(/^\/uploads\//, "");
      const resolved = path.resolve(uploadsRoot, relative);
      if (
        !resolved.startsWith(uploadsRoot + path.sep) &&
        resolved !== uploadsRoot
      ) {
        return null;
      }
      buffer = await readFile(resolved);
    } else if (/^https?:\/\//i.test(trimmed)) {
      const res = await fetch(trimmed, {
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) return null;
      const contentLen = Number(res.headers.get("content-length") || 0);
      if (contentLen > MAX_FETCH_BYTES) return null;
      const arr = await res.arrayBuffer();
      if (arr.byteLength === 0 || arr.byteLength > MAX_FETCH_BYTES) return null;
      buffer = Buffer.from(arr);
      const headerMime = res.headers.get("content-type")?.split(";")[0]?.trim();
      if (headerMime?.startsWith("image/")) {
        fallbackMime = headerMime;
      }
    } else {
      return null;
    }

    const detectedMime = detectImageMimeFromBytes(buffer) || fallbackMime;
    if (!detectedMime) return null;

    return {
      index,
      url: trimmed,
      mimeType: detectedMime,
      base64: buffer.toString("base64"),
    };
  } catch {
    return null;
  }
}

export function buildUnableToVerifyRecord(
  photoUrls: string[],
  reason: string,
  model = "manual-fallback"
): ImageAnalysisRecord {
  return {
    overallMatch: "UNABLE_TO_VERIFY",
    confidence: 0,
    adminDescription:
      "Uploaded photo(s) could not be automatically analyzed; manual officer visual review is required.",
    verificationSummary: reason,
    mismatchReasons: [],
    images: photoUrls.slice(0, MAX_ANALYZED_IMAGES).map((url, idx) => ({
      index: idx,
      url,
      description: "Image pending manual officer visual verification.",
      matchesComplaint: false,
      confidence: 0,
      visibleObjects: [],
      concernNote: reason,
    })),
    model,
    analyzedAt: new Date().toISOString(),
    label: IMAGE_ANALYSIS_UNVERIFIED_LABEL,
  };
}

export function parseStoredImageAnalysis(
  raw: string | null | undefined
): ImageAnalysisRecord | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<ImageAnalysisRecord>;
    if (!parsed || typeof parsed.adminDescription !== "string") return null;
    return {
      overallMatch: ImageMatchStatusEnum.catch("UNABLE_TO_VERIFY").parse(
        parsed.overallMatch
      ),
      confidence:
        typeof parsed.confidence === "number" ? parsed.confidence : 0,
      adminDescription: parsed.adminDescription,
      verificationSummary:
        typeof parsed.verificationSummary === "string"
          ? parsed.verificationSummary
          : parsed.adminDescription,
      mismatchReasons: Array.isArray(parsed.mismatchReasons)
        ? parsed.mismatchReasons.map(String)
        : [],
      images: Array.isArray(parsed.images) ? parsed.images : [],
      model: typeof parsed.model === "string" ? parsed.model : "gemini-vision",
      analyzedAt:
        typeof parsed.analyzedAt === "string"
          ? parsed.analyzedAt
          : new Date().toISOString(),
      label: IMAGE_ANALYSIS_UNVERIFIED_LABEL,
    };
  } catch {
    return null;
  }
}

async function defaultCallGeminiVision(params: {
  systemPrompt: string;
  userPrompt: string;
  parts: LoadedImagePart[];
  model: string;
}): Promise<unknown> {
  const { GoogleGenAI } = await import("@google/genai");
  const apiKey = cleanEnvVal(process.env.GEMINI_API_KEY);
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY not set");
  }

  const ai = new GoogleGenAI({ apiKey });
  const contentsParts = [
    ...params.parts.map((p) => ({
      inlineData: {
        mimeType: p.mimeType,
        data: p.base64,
      },
    })),
    { text: params.userPrompt },
  ];

  const response = await ai.models.generateContent({
    model: params.model,
    contents: [{ role: "user", parts: contentsParts }],
    config: {
      systemInstruction: params.systemPrompt,
      temperature: 0.2,
      maxOutputTokens: 2048,
      responseMimeType: "application/json",
    },
  });

  const text = response.text || "";
  return parseJsonSafe(text);
}

/**
 * Verifies citizen-uploaded photo evidence against the complaint text using Gemini multimodal vision
 * and generates a concise officer-facing description of each image (Zod-validated with 1 retry).
 */
export async function analyzeComplaintImages(
  input: AnalyzeComplaintImagesInput
): Promise<ImageAnalysisRecord | null> {
  const urls = (input.photoUrls || [])
    .map((u) => u.trim())
    .filter(Boolean)
    .slice(0, MAX_ANALYZED_IMAGES);

  if (urls.length === 0) return null;

  const parts =
    input.loadedPartsOverride ??
    (
      await Promise.all(urls.map((url, idx) => loadImagePart(url, idx)))
    ).filter((p): p is LoadedImagePart => p !== null);

  if (parts.length === 0) {
    return buildUnableToVerifyRecord(
      urls,
      "Attached photo URLs could not be downloaded or decoded for AI inspection."
    );
  }

  const model =
    cleanEnvVal(process.env.GEMINI_VISION_MODEL) ||
    cleanEnvVal(process.env.GEMINI_MODEL) ||
    "gemini-2.0-flash";
  const caller = input.visionCallerOverride ?? defaultCallGeminiVision;

  const systemPrompt = `You are a civic grievance evidence inspector assisting municipal officers.
Inspect the attached citizen photo(s) carefully and compare them against the submitted complaint.
Return STRICT JSON matching this schema:
{
  "overallMatch": "MATCH" | "PARTIAL_MATCH" | "MISMATCH" | "UNABLE_TO_VERIFY",
  "confidence": number between 0 and 1,
  "adminDescription": "Objective 2-4 sentence description of what is visibly shown across the uploaded image(s) for an admin/officer.",
  "verificationSummary": "1-3 sentences explaining whether and why the visual evidence aligns with or contradicts the complaint text.",
  "mismatchReasons": ["string", ...],
  "images": [
    {
      "index": 0,
      "description": "What this specific photo shows",
      "matchesComplaint": true | false,
      "confidence": number between 0 and 1,
      "visibleObjects": ["short object/condition tags"],
      "concernNote": "optional note about blur, unrelated scene, screenshot/stock image, or hazard severity"
    }
  ]
}
Guidelines:
- Never fabricate details not visible in the image(s).
- Note clear mismatches (e.g., complaint reports pothole/flooding/garbage, photo shows an unrelated indoor selfie, blank screen, or totally different issue).
- Partial match when location/issue context is plausible but ambiguous or blurry.
- Never leak personal PII (faces/license plates/names) into descriptions; describe civic assets/conditions objectively.`;

  const userPrompt = `Complaint details to verify photos against:
- Category: ${input.category || "Unspecified"}${input.subcategory ? ` / ${input.subcategory}` : ""}
- Location: ${input.locationText || "Unspecified"}
- Structured Description: ${input.structuredDescription || input.complaintText}
- Original Citizen Complaint: ${input.complaintText}
- Attached Image Count: ${parts.length} (ordered 0..${parts.length - 1})`;

  const trace = input.trace ?? getActiveTrace();
  const runOnce = async (attemptLabel: string) => {
    const startTime = new Date();
    try {
      const raw = await caller({ systemPrompt, userPrompt, parts, model });
      const parsed = GeminiImageVerificationSchema.parse(raw);
      logGeneration(trace, {
        name: attemptLabel,
        model,
        input: {
          imageCount: parts.length,
          category: input.category || null,
        },
        output: {
          overallMatch: parsed.overallMatch,
          confidence: parsed.confidence,
        },
        startTime,
        endTime: new Date(),
      });
      return parsed;
    } catch (err) {
      logGeneration(trace, {
        name: attemptLabel,
        model,
        input: { imageCount: parts.length },
        output: err instanceof Error ? err.message : String(err),
        startTime,
        endTime: new Date(),
        level: "ERROR",
        statusMessage: err instanceof Error ? err.message : String(err),
      });
      throw err;
    }
  };

  try {
    let parsed: z.infer<typeof GeminiImageVerificationSchema>;
    try {
      parsed = await runOnce("gemini-image-verification");
    } catch {
      parsed = await runOnce("gemini-image-verification-retry");
    }

    const enrichedImages = parts.map((part, idx) => {
      const found =
        parsed.images.find((im) => im.index === idx) ?? parsed.images[idx];
      return {
        index: idx,
        url: part.url,
        description:
          found?.description ||
          parsed.adminDescription,
        matchesComplaint:
          found?.matchesComplaint ?? parsed.overallMatch === "MATCH",
        confidence: found?.confidence ?? parsed.confidence,
        visibleObjects: found?.visibleObjects ?? [],
        concernNote: found?.concernNote ?? null,
      };
    });

    return {
      overallMatch: parsed.overallMatch,
      confidence: parsed.confidence,
      adminDescription: parsed.adminDescription,
      verificationSummary: parsed.verificationSummary,
      mismatchReasons: parsed.mismatchReasons,
      images: enrichedImages,
      model,
      analyzedAt: new Date().toISOString(),
      label: IMAGE_ANALYSIS_UNVERIFIED_LABEL,
    };
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    console.warn("[Image Analysis] Gemini Vision failed, using manual fallback:", msg);
    return buildUnableToVerifyRecord(
      urls,
      `Automated image verification unavailable (${msg.slice(0, 120)}).`,
      model
    );
  }
}
