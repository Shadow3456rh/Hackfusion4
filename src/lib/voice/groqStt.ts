import { z } from "zod";
import {
  detectIndianLanguage,
  getDetectedLanguageByCode,
  type DetectedLanguage,
} from "@/lib/ai/detectLanguage";
import {
  logGeneration,
  type GrievanceTraceContext,
} from "@/lib/observability/langfuse";

const GROQ_TRANSCRIBE_URL =
  "https://api.groq.com/openai/v1/audio/transcriptions";

export const DEFAULT_GROQ_STT_MODEL = "whisper-large-v3-turbo";

export const MAX_AUDIO_BYTES = 25 * 1024 * 1024; // 25 MB Groq Whisper limit

const WHISPER_NAME_TO_CODE: Record<string, string> = {
  english: "en",
  hindi: "hi",
  marathi: "mr",
  tamil: "ta",
  telugu: "te",
  kannada: "kn",
  malayalam: "ml",
  bengali: "bn",
  gujarati: "gu",
  punjabi: "pa",
  odia: "or",
  oriya: "or",
  urdu: "ur",
};

const GroqWhisperSegmentSchema = z.object({
  text: z.string(),
  no_speech_prob: z.number().optional(),
  avg_logprob: z.number().optional(),
  compression_ratio: z.number().optional(),
});

export const GroqWhisperResponseSchema = z.object({
  text: z.string(),
  language: z.string().optional(),
  duration: z.number().optional(),
  segments: z.array(GroqWhisperSegmentSchema).optional(),
});

const WHISPER_SILENCE_HALLUCINATION_RE =
  /^(?:thank\s*you(?:\s+(?:very\s+much|so\s+much|for\s+(?:watching|listening)))?|thanks(?:\s+for\s+watching)?|you'?re\s+welcome|bye(?:\s+bye)?|goodbye|see\s+you|please\s+subscribe|subtitles?\s+by\b.*|transcribed\s+by\b.*|amara\.?org|mbc|shukriya|dhanyawad|dhanyavaad|धन्यवाद|शुक्रिया)$/i;

/**
 * Strips known Whisper silence/outro hallucinations and high no_speech_prob segments.
 */
export function filterWhisperTranscript(
  parsed: z.infer<typeof GroqWhisperResponseSchema>
): string {
  let candidate = parsed.text.trim();

  if (parsed.segments && parsed.segments.length > 0) {
    const validSegments = parsed.segments.filter((seg) => {
      const noSpeech = seg.no_speech_prob ?? 0;
      const avgLogprob = seg.avg_logprob ?? 0;
      const compression = seg.compression_ratio ?? 1;
      if (noSpeech > 0.65) return false;
      if (noSpeech > 0.45 && avgLogprob < -1.0) return false;
      if (compression > 2.6) return false;
      return true;
    });

    if (validSegments.length === 0) {
      return "";
    }
    candidate = validSegments
      .map((s) => s.text.trim())
      .filter(Boolean)
      .join(" ")
      .trim();
  }

  const normalized = candidate
    .replace(/[.!?,;:"'()\[\]।॥]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (!normalized || WHISPER_SILENCE_HALLUCINATION_RE.test(normalized)) {
    return "";
  }

  return candidate;
}

export interface GroqTranscriptionResult {
  text: string;
  language: string;
  detectedLanguage: DetectedLanguage;
  duration?: number;
  model: string;
}

export class GroqConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GroqConfigError";
  }
}

function cleanEnvVal(val: string | undefined): string | undefined {
  return val?.trim().replace(/^["']|["']$/g, "").trim() || undefined;
}

/**
 * Normalizes a Whisper language field (full name or ISO code) to our Indian language descriptor,
 * falling back to text-based script detection if Whisper omits or blurs the code.
 */
export function normalizeWhisperLanguage(
  rawLanguage: string | undefined | null,
  transcriptText: string
): DetectedLanguage {
  const cleaned = rawLanguage?.trim().toLowerCase();
  if (cleaned) {
    const mapped = WHISPER_NAME_TO_CODE[cleaned];
    if (mapped) {
      return getDetectedLanguageByCode(mapped);
    }
    const iso = cleaned.split(/[-_]/)[0];
    if (iso && iso.length === 2 && iso !== "auto") {
      return getDetectedLanguageByCode(iso);
    }
  }
  return detectIndianLanguage(transcriptText);
}

/**
 * Converts a browser locale/code hint (e.g. "mr-IN", "hi", "auto") into a Whisper ISO-639-1 hint,
 * returning undefined when auto-detection should run.
 */
export function toWhisperLanguageHint(
  languageHint?: string | null
): string | undefined {
  if (!languageHint) return undefined;
  const normalized = languageHint.trim().toLowerCase().split(/[-_]/)[0];
  if (!normalized || normalized === "auto" || normalized === "mixed") {
    return undefined;
  }
  return WHISPER_NAME_TO_CODE[normalized] || (normalized.length === 2 ? normalized : undefined);
}

function resolveAudioFilename(originalName: string | undefined, mimeType: string): string {
  const safeBase = originalName?.trim();
  if (safeBase && /\.(flac|mp3|mp4|mpeg|mpga|m4a|ogg|opus|wav|webm)$/i.test(safeBase)) {
    return safeBase;
  }
  const lowerMime = mimeType.toLowerCase();
  if (lowerMime.includes("wav")) return "recording.wav";
  if (lowerMime.includes("mp4") || lowerMime.includes("m4a")) return "recording.m4a";
  if (lowerMime.includes("ogg")) return "recording.ogg";
  if (lowerMime.includes("mpeg") || lowerMime.includes("mp3")) return "recording.mp3";
  return "recording.webm";
}

/**
 * Transcribes an audio Blob/File using Groq's Whisper API with Zod validation and Langfuse tracking.
 */
export async function transcribeAudioWithGroq(params: {
  audio: Blob;
  filename?: string;
  languageHint?: string | null;
  trace?: GrievanceTraceContext | null;
}): Promise<GroqTranscriptionResult> {
  const apiKey = cleanEnvVal(process.env.GROQ_API_KEY);
  if (!apiKey) {
    throw new GroqConfigError("GROQ_API_KEY is not configured.");
  }

  const model = cleanEnvVal(process.env.GROQ_STT_MODEL) || DEFAULT_GROQ_STT_MODEL;
  const hint = toWhisperLanguageHint(params.languageHint);
  const resolvedFilename = resolveAudioFilename(params.filename, params.audio.type || "");

  const form = new FormData();
  form.append("file", params.audio, resolvedFilename);
  form.append("model", model);
  form.append("response_format", "verbose_json");
  form.append("temperature", "0");
  form.append(
    "prompt",
    "Civic grievance report spoken in Marathi, Hindi, or English."
  );
  if (hint) {
    form.append("language", hint);
  }

  const startTime = new Date();
  const response = await fetch(GROQ_TRANSCRIBE_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
    },
    body: form,
  });

  const endTime = new Date();

  if (!response.ok) {
    const errorText = await response.text().catch(() => "");
    logGeneration(params.trace, {
      name: "groq-whisper-transcribe",
      model,
      input: {
        audioBytes: params.audio.size,
        mimeType: params.audio.type || "unknown",
        languageHint: hint ?? "auto",
      },
      output: errorText.slice(0, 500),
      startTime,
      endTime,
      level: "ERROR",
      statusMessage: `HTTP ${response.status}`,
    });
    throw new Error(
      `Groq transcription failed (${response.status}): ${errorText.slice(0, 300) || response.statusText}`
    );
  }

  const rawJson: unknown = await response.json();
  const parsed = GroqWhisperResponseSchema.parse(rawJson);
  const text = filterWhisperTranscript(parsed);
  const detectedLanguage = normalizeWhisperLanguage(
    parsed.language ?? hint,
    text
  );

  logGeneration(params.trace, {
    name: "groq-whisper-transcribe",
    model,
    input: {
      audioBytes: params.audio.size,
      mimeType: params.audio.type || "unknown",
      languageHint: hint ?? "auto",
    },
    output: {
      textLength: text.length,
      detectedLanguage: detectedLanguage.code,
      duration: parsed.duration,
    },
    startTime,
    endTime,
  });

  return {
    text,
    language: detectedLanguage.code,
    detectedLanguage,
    duration: parsed.duration,
    model,
  };
}
