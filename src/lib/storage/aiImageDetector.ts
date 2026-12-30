import { inflateSync } from "node:zlib";
import { z } from "zod";

export interface AiImageDetectionResult {
  isAiGenerated: boolean;
  detectedSource: string | null;
  matchedMarker: string | null;
}

export interface LocalImageForensics {
  width: number | null;
  height: number | null;
  aspectRatio: number | null;
  hasCameraExif: boolean;
  hasGpsExif: boolean;
  isTypicalAiCanvas: boolean;
  fileSizeBytes: number;
  bytesPerPixel: number | null;
  suspicionFlags: string[];
}

export const ImageAuthenticityVerdictSchema = z.object({
  verdict: z.enum([
    "REAL_PHOTO",
    "AI_GENERATED",
    "STOCK_OR_WATERMARKED",
    "SCREENSHOT_OR_MEME",
    "UNCERTAIN",
  ]),
  isAuthenticRealPhoto: z.boolean(),
  aiProbability: z.number().min(0).max(1),
  stockOrWatermarkDetected: z.boolean().default(false),
  syntheticLightingOrTexture: z.boolean().default(false),
  detectedArtifacts: z.array(z.string()).default([]),
  userReason: z.string().min(1),
});

export type ImageAuthenticityVerdict = z.infer<typeof ImageAuthenticityVerdictSchema>;

export interface ImageAuthenticityResult {
  allowed: boolean;
  layer: "METADATA" | "VISION" | "PASSED" | "VISION_UNAVAILABLE" | "VISION_ERROR";
  category:
    | "REAL_PHOTO"
    | "AI_OR_STOCK_METADATA"
    | "AI_GENERATED"
    | "STOCK_OR_WATERMARKED"
    | "SCREENSHOT_OR_MEME"
    | "UNCERTAIN";
  userMessage: string;
  forensics: LocalImageForensics;
  modelUsed?: string;
  aiProbability?: number;
  detectedArtifacts?: string[];
}

const MAX_ZTXT_INFLATE_BYTES = 2 * 1024 * 1024; // 2 MB zip-bomb safety cap
const MAX_SCANNED_BYTES = 2 * 1024 * 1024; // Inspect up to 2 MB of raw metadata

function inflateBounded(data: Buffer): string | null {
  try {
    const out = inflateSync(data, { maxOutputLength: MAX_ZTXT_INFLATE_BYTES });
    return out.toString("latin1");
  } catch {
    return null;
  }
}

function extractPngMetadataText(buffer: Buffer): string[] {
  const chunks: string[] = [];
  // Skip 8-byte PNG signature
  let offset = 8;
  while (offset + 8 <= buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.subarray(offset + 4, offset + 8).toString("ascii");
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd > buffer.length) break;

    const payload = buffer.subarray(dataStart, dataEnd);
    if (type === "tEXt") {
      chunks.push(payload.toString("latin1"));
    } else if (type === "zTXt") {
      const nul = payload.indexOf(0);
      if (nul !== -1 && nul + 2 < payload.length) {
        const keyword = payload.subarray(0, nul).toString("latin1");
        const inflated = inflateBounded(payload.subarray(nul + 2));
        if (inflated) chunks.push(`${keyword}\0${inflated}`);
      }
    } else if (type === "iTXt") {
      const nul1 = payload.indexOf(0);
      if (nul1 !== -1 && nul1 + 3 <= payload.length) {
        const keyword = payload.subarray(0, nul1).toString("utf8");
        const compFlag = payload[nul1 + 1];
        let cursor = nul1 + 3;
        const nul2 = payload.indexOf(0, cursor);
        if (nul2 !== -1) {
          cursor = nul2 + 1;
          const nul3 = payload.indexOf(0, cursor);
          if (nul3 !== -1) {
            cursor = nul3 + 1;
            const body = payload.subarray(cursor);
            if (compFlag === 1) {
              const inflated = inflateBounded(body);
              if (inflated) chunks.push(`${keyword}\0${inflated}`);
            } else {
              chunks.push(`${keyword}\0${body.toString("utf8")}`);
            }
          }
        }
      }
    } else if (type === "eXIf" || type === "caBX" || type === "c2pa") {
      chunks.push(payload.toString("latin1"));
    } else if (type === "IEND") {
      break;
    }

    offset = dataEnd + 4; // skip CRC
  }
  return chunks;
}

function extractJpegMetadataText(buffer: Buffer): string[] {
  const chunks: string[] = [];
  let offset = 2; // skip SOI (FF D8)
  while (offset + 4 <= buffer.length) {
    if (buffer[offset] !== 0xff) {
      offset += 1;
      continue;
    }
    const marker = buffer[offset + 1];
    // Stop scanning at Start of Scan (entropy-coded image data)
    if (marker === 0xda || marker === 0xd9) break;
    if (marker === 0x00 || (marker >= 0xd0 && marker <= 0xd8)) {
      offset += 2;
      continue;
    }
    const segLen = buffer.readUInt16BE(offset + 2);
    if (segLen < 2 || offset + 2 + segLen > buffer.length) break;
    const payload = buffer.subarray(offset + 4, offset + 2 + segLen);

    // APP1 (EXIF/XMP), APP11 (JUMBF/C2PA), APP13 (IPTC), COM (Comment)
    if (marker === 0xe1 || marker === 0xeb || marker === 0xed || marker === 0xfe) {
      chunks.push(payload.toString("utf8"));
    }
    offset += 2 + segLen;
  }
  return chunks;
}

function extractWebpMetadataText(buffer: Buffer): string[] {
  const chunks: string[] = [];
  let offset = 12; // skip RIFF....WEBP
  while (offset + 8 <= buffer.length) {
    const fourCc = buffer.subarray(offset, offset + 4).toString("ascii");
    const size = buffer.readUInt32LE(offset + 4);
    const dataStart = offset + 8;
    const dataEnd = dataStart + size;
    if (dataEnd > buffer.length) break;

    if (
      fourCc === "EXIF" ||
      fourCc === "XMP " ||
      fourCc === "ICCP" ||
      fourCc === "c2pa" ||
      fourCc === "jumb"
    ) {
      chunks.push(buffer.subarray(dataStart, dataEnd).toString("utf8"));
    }
    offset = dataEnd + (size % 2);
  }
  return chunks;
}

function extractGifMetadataText(buffer: Buffer): string[] {
  const chunks: string[] = [];
  // Look for XMP / comment markers safely in GIF binary
  const slice = buffer.subarray(0, Math.min(buffer.length, MAX_SCANNED_BYTES));
  chunks.push(slice.toString("latin1"));
  return chunks;
}

interface AiMarkerRule {
  source: string;
  pattern: RegExp;
}

const AI_MARKER_RULES: AiMarkerRule[] = [
  // IPTC / XMP / C2PA standard digitalSourceType markers
  {
    source: "IPTC/XMP trainedAlgorithmicMedia",
    pattern: /digitalsourcetype\/trainedalgorithmicmedia|trainedalgorithmicmedia/i,
  },
  {
    source: "IPTC/XMP compositeWithTrainedAlgorithmicMedia",
    pattern: /compositewithtrainedalgorithmicmedia/i,
  },
  {
    source: "IPTC/XMP algorithmicMedia",
    pattern: /digitalsourcetype\/algorithmicmedia/i,
  },
  {
    source: "C2PA Generative AI",
    pattern: /c2pa\.ai_generative_training|c2pa\.created.*?(trainedalgorithmic|generative)/i,
  },
  {
    source: "Google AI / SynthID",
    pattern: /made with google ai|synthid|google\s+imagen|\bimagen\s*[34]\b/i,
  },
  {
    source: "Google Gemini AI",
    pattern: /gemini[\s\S]{0,160}(made with google ai|c2pa|trainedalgorithmicmedia|google ai)/i,
  },
  // OpenAI / DALL-E / ChatGPT
  {
    source: "DALL-E",
    pattern: /\bdall[\s·-]*e(?:\s*[23])?\b/i,
  },
  {
    source: "OpenAI / ChatGPT",
    pattern: /\bchatgpt\b|openai[\s\S]{0,200}(c2pa|dall|gpt-image|trainedalgorithmic|actions|software)/i,
  },
  // Major commercial AI image generators
  { source: "Midjourney", pattern: /\bmidjourney\b/i },
  { source: "Adobe Firefly", pattern: /adobe\s+firefly/i },
  { source: "Nano Banana", pattern: /nano[\s_-]*banana/i },
  { source: "Ideogram", pattern: /\bideogram(?:\.ai)?\b/i },
  { source: "Leonardo.ai", pattern: /\bleonardo\.ai\b|\bleonardo\s+ai\b/i },
  { source: "Flux / Black Forest Labs", pattern: /\bblack\s+forest\s+labs\b|\bflux\.1\b/i },
  { source: "Playground AI", pattern: /\bplayground\s+ai\b/i },
  { source: "Bing Image Creator", pattern: /bing\s+image\s+creator|microsoft\s+designer/i },
  { source: "DreamStudio", pattern: /\bdreamstudio\b|\bstability\s+ai\b/i },
  { source: "Craiyon", pattern: /\bcraiyon\b/i },
  { source: "NightCafe", pattern: /\bnightcafe\b/i },
  { source: "StarryAI", pattern: /\bstarryai\b/i },
  {
    source: "Meta AI",
    pattern: /(c2pa|software|credit|digitalsourcetype|imagined)[\s\S]{0,120}\bmeta\s+ai\b|\bmeta\s+ai\b[\s\S]{0,120}(c2pa|trainedalgorithmic|generated)/i,
  },
  { source: "Recraft", pattern: /\brecraft(?:\.ai)?\b/i },
  { source: "Grok Imagine", pattern: /\bgrok\s+imagine\b/i },
  { source: "RunwayML", pattern: /\brunwayml\b|\brunway\s+gen-/i },
  // Open-source diffusion tools
  { source: "Stable Diffusion", pattern: /stable\s+diffusion|automatic1111|sd-webui/i },
  { source: "Fooocus", pattern: /\bfooocus\b/i },
  { source: "InvokeAI", pattern: /\binvokeai\b|\binvoke-ai\b/i },
  { source: "NovelAI", pattern: /\bnovelai\b/i },
  {
    source: "ComfyUI",
    pattern: /"class_type"\s*:\s*"(?:KSampler|CLIPTextEncode|CheckpointLoaderSimple)"|\bcomfyui\b/i,
  },
  // Stock-agency metadata / credit markers
  { source: "Stock Photo (Shutterstock)", pattern: /\bshutterstock\b/i },
  { source: "Stock Photo (Getty Images)", pattern: /\bgetty\s+images\b/i },
  { source: "Stock Photo (iStock)", pattern: /\bistockphoto\b|\bistock\b/i },
  { source: "Stock Photo (Vecteezy)", pattern: /\bvecteezy\b/i },
  { source: "Stock Photo (Freepik)", pattern: /\bfreepik\b/i },
  { source: "Stock Photo (Adobe Stock)", pattern: /\badobe\s+stock\b/i },
  { source: "Stock Photo (Dreamstime)", pattern: /\bdreamstime\b/i },
  { source: "Stock Photo (123RF)", pattern: /\b123rf\b/i },
  { source: "Stock Photo (Alamy)", pattern: /\balamy\b/i },
  { source: "Stock Photo (Depositphotos)", pattern: /\bdepositphotos\b/i },
  // AI editors / synthetic media platforms
  { source: "Canva AI / Edited Graphic", pattern: /\bcanva\b/i },
  { source: "Photopea", pattern: /\bphotopea\b/i },
  { source: "PicsArt AI", pattern: /\bpicsart\b/i },
  { source: "Remini AI", pattern: /\bremini\b/i },
  { source: "Bria AI", pattern: /\bbria\s*ai\b/i },
  { source: "Kling AI", pattern: /\bkling\s*ai\b/i },
  { source: "Luma AI", pattern: /\bluma\s*ai\b/i },
  { source: "OpenAI Sora", pattern: /\bsora\b[\s\S]{0,80}(openai|generated|ai)/i },
  { source: "Pika Labs", pattern: /\bpika\s*labs\b/i },
  { source: "Tensor.Art", pattern: /\btensor\.art\b/i },
  { source: "Civitai", pattern: /\bcivitai\b/i },
  { source: "SeaArt AI", pattern: /\bseaart\b/i },
];

const AI_CANVAS_DIMENSIONS = new Set([
  "1024x1024",
  "512x512",
  "768x768",
  "1024x1792",
  "1792x1024",
  "1344x768",
  "768x1344",
  "896x1152",
  "1152x896",
  "1024x768",
  "1408x768",
  "768x1408",
  "1536x1024",
  "1024x1536",
  "2048x2048",
  "1280x720",
  "720x1280",
]);

function parseImageDimensions(buffer: Buffer): { width: number | null; height: number | null } {
  if (buffer.length < 24) return { width: null, height: null };

  // PNG: IHDR chunk starts at byte 16 (width uint32BE, height uint32BE)
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47
  ) {
    return {
      width: buffer.readUInt32BE(16),
      height: buffer.readUInt32BE(20),
    };
  }

  // JPEG: scan SOF0..SOF3 / SOF5..SOF7 / SOF9..SOF11 / SOF13..SOF15
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    let offset = 2;
    while (offset + 9 < buffer.length) {
      if (buffer[offset] !== 0xff) {
        offset += 1;
        continue;
      }
      const marker = buffer[offset + 1];
      if (marker === 0xda || marker === 0xd9) break;
      if (marker === 0x00 || (marker >= 0xd0 && marker <= 0xd8)) {
        offset += 2;
        continue;
      }
      const segLen = buffer.readUInt16BE(offset + 2);
      if (
        marker === 0xc0 ||
        marker === 0xc1 ||
        marker === 0xc2
      ) {
        return {
          height: buffer.readUInt16BE(offset + 5),
          width: buffer.readUInt16BE(offset + 7),
        };
      }
      if (segLen < 2) break;
      offset += 2 + segLen;
    }
    return { width: null, height: null };
  }

  // WebP: VP8X / VP8L / VP8
  if (
    buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
    buffer.subarray(8, 12).toString("ascii") === "WEBP" &&
    buffer.length >= 30
  ) {
    const chunk = buffer.subarray(12, 16).toString("ascii");
    if (chunk === "VP8X") {
      const w = 1 + buffer.readUIntLE(24, 3);
      const h = 1 + buffer.readUIntLE(27, 3);
      return { width: w, height: h };
    }
    if (chunk === "VP8L" && buffer.length >= 25) {
      const bits = buffer.readUInt32LE(21);
      return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
    }
    if (chunk === "VP8 " && buffer.length >= 30) {
      return {
        width: buffer.readUInt16LE(26) & 0x3fff,
        height: buffer.readUInt16LE(28) & 0x3fff,
      };
    }
  }

  return { width: null, height: null };
}

function extractCombinedMetadata(buffer: Buffer): string {
  let segments: string[] = [];
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    segments = extractJpegMetadataText(buffer);
  } else if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47
  ) {
    segments = extractPngMetadataText(buffer);
  } else if (
    buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
    buffer.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    segments = extractWebpMetadataText(buffer);
  }
  return segments.join("\n").slice(0, MAX_SCANNED_BYTES);
}

/**
 * Layer 2: Extracts image dimensions, camera EXIF, GPS tags, compression density,
 * and typical AI canvas cues. Feeds into Layer 3 vision forensics.
 */
export function extractLocalImageForensics(buffer: Buffer): LocalImageForensics {
  const { width, height } = parseImageDimensions(buffer);
  const combined = extractCombinedMetadata(buffer);
  const hasExifHeader = Boolean(
    combined &&
      /Exif\0\0|DateTimeOriginal|FNumber|ExposureTime|ISOSpeedRatings/i.test(combined)
  );
  const hasCameraBrand = Boolean(
    combined &&
      /\b(Apple|iPhone|Samsung|SM-[A-Z0-9]+|Xiaomi|Redmi|POCO|OnePlus|Google Pixel|Canon|Nikon|Sony|Fujifilm|Vivo|Oppo|Realme|Motorola)\b/i.test(
        combined
      )
  );
  const hasCameraExif = hasExifHeader && hasCameraBrand;
  const hasGpsExif = Boolean(
    combined && /GPSLatitude|GPSLongitude|GPSInfo/i.test(combined)
  );
  const dimKey = width && height ? `${width}x${height}` : "";
  const isTypicalAiCanvas = Boolean(
    dimKey && AI_CANVAS_DIMENSIONS.has(dimKey) && !hasCameraExif
  );
  const aspectRatio =
    width && height && height > 0 ? Math.round((width / height) * 100) / 100 : null;
  const fileSizeBytes = buffer.length;
  const totalPixels = width && height && width > 0 && height > 0 ? width * height : 0;
  const bytesPerPixel =
    totalPixels > 0 ? Math.round((fileSizeBytes / totalPixels) * 1000) / 1000 : null;

  const suspicionFlags: string[] = [];
  if (!hasCameraExif) suspicionFlags.push("no_camera_exif");
  if (isTypicalAiCanvas) suspicionFlags.push(`typical_ai_canvas_${dimKey}`);
  if (bytesPerPixel !== null && bytesPerPixel < 0.08 && totalPixels > 250_000) {
    suspicionFlags.push("unusually_low_bytes_per_pixel");
  }
  if (width && height && totalPixels >= 4_000_000 && !hasCameraExif) {
    suspicionFlags.push("high_res_stripped_metadata_possible_stock_or_ai");
  }

  return {
    width,
    height,
    aspectRatio,
    hasCameraExif,
    hasGpsExif,
    isTypicalAiCanvas,
    fileSizeBytes,
    bytesPerPixel,
    suspicionFlags,
  };
}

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

const REUPLOAD_INSTRUCTION =
  "Please re-upload a real, unedited photograph captured directly with your camera.";

async function defaultCallGeminiAuthenticity(params: {
  buffer: Buffer;
  mimeType: string;
  forensics: LocalImageForensics;
  model: string;
  apiKey: string;
}): Promise<unknown> {
  const { GoogleGenAI, Type } = await import("@google/genai");
  const ai = new GoogleGenAI({ apiKey: params.apiKey });

  const systemPrompt = `You are a strict digital forensics inspector verifying whether a photo submitted to a municipal civic grievance portal is an AUTHENTIC REAL-WORLD ON-SITE CAMERA PHOTOGRAPH or if it is AI-generated, stock/watermarked, or a screenshot/edited graphic.

Strict inspection checklist:
1. WATERMARKS & STOCK LOGOS (HIGHEST PRIORITY): Look carefully across the ENTIRE image (including faint diagonal repeating text, corners, reflections, and overlays) for stock agency watermarks like Vecteezy, Shutterstock, Getty Images, iStock, Freepik, Adobe Stock, Dreamstime, 123RF, Alamy, Depositphotos, or AI generator badges/sparkles (Gemini sparkle, DALL-E color bar, Meta AI, Midjourney). If ANY watermark or stock overlay is present, verdict MUST be "STOCK_OR_WATERMARKED", stockOrWatermarkDetected=true, isAuthenticRealPhoto=false.
2. AI-GENERATED / SYNTHETIC ARTIFACTS: Hyper-smooth plastic/painterly asphalt/water/skin textures, overly dramatic cinematic lighting/teal-orange HDR color grading, impossible geometry or melted edges, garbled/nonsensical street signs/text/license plates, floating debris, symmetric repeating cracks, unnatural depth-of-field blur, CGI/3D render look, or synthetic studio clarity. If ANY strong AI synthesis cue appears, verdict MUST be "AI_GENERATED", syntheticLightingOrTexture=true, isAuthenticRealPhoto=false, aiProbability >= 0.65.
3. SCREENSHOTS / MEMES / GRAPHICS: Phone status bars, browser UI, chat bubbles, news overlays, overlaid caption text, or digital illustrations -> verdict "SCREENSHOT_OR_MEME", isAuthenticRealPhoto=false.
4. REAL ON-SITE PHOTOS: Natural mobile camera grain, realistic harsh/uneven daylight, imperfect framing, authentic Indian/urban street context, natural reflections and shadows, no watermarks or synthetic smoothing -> verdict "REAL_PHOTO", isAuthenticRealPhoto=true, aiProbability <= 0.25.

Do NOT reject a genuine imperfect phone photo (missing EXIF alone is normal for WhatsApp/compressed uploads). Only flag real watermarks, AI synthesis cues, stock imagery, or screenshots/graphics. Keep userReason concise and plain (no nested double quotes).`;

  const userPrompt = `Inspect this uploaded civic grievance image strictly.
Local forensic cues:
- Dimensions: ${params.forensics.width && params.forensics.height ? `${params.forensics.width}x${params.forensics.height}` : "unknown"}
- Aspect ratio: ${params.forensics.aspectRatio ?? "unknown"}
- Camera EXIF detected: ${params.forensics.hasCameraExif ? "yes" : "no"}
- GPS EXIF detected: ${params.forensics.hasGpsExif ? "yes" : "no"}
- Bytes per pixel: ${params.forensics.bytesPerPixel ?? "unknown"}
- Local suspicion flags: ${params.forensics.suspicionFlags.join(", ") || "none"}`;

  const response = await ai.models.generateContent({
    model: params.model,
    contents: [
      {
        role: "user",
        parts: [
          {
            inlineData: {
              mimeType: params.mimeType,
              data: params.buffer.toString("base64"),
            },
          },
          { text: userPrompt },
        ],
      },
    ],
    config: {
      systemInstruction: systemPrompt,
      temperature: 0,
      maxOutputTokens: 512,
      responseMimeType: "application/json",
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          verdict: {
            type: Type.STRING,
            enum: [
              "REAL_PHOTO",
              "AI_GENERATED",
              "STOCK_OR_WATERMARKED",
              "SCREENSHOT_OR_MEME",
              "UNCERTAIN",
            ],
          },
          isAuthenticRealPhoto: { type: Type.BOOLEAN },
          aiProbability: { type: Type.NUMBER },
          stockOrWatermarkDetected: { type: Type.BOOLEAN },
          syntheticLightingOrTexture: { type: Type.BOOLEAN },
          detectedArtifacts: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          },
          userReason: { type: Type.STRING },
        },
        required: [
          "verdict",
          "isAuthenticRealPhoto",
          "aiProbability",
          "stockOrWatermarkDetected",
          "syntheticLightingOrTexture",
          "detectedArtifacts",
          "userReason",
        ],
      },
    },
  });

  return parseJsonSafe(response.text || "");
}

function evaluateVerdictStrictly(
  parsed: ImageAuthenticityVerdict,
  forensics: LocalImageForensics,
  modelUsed: string
): ImageAuthenticityResult {
  const detail =
    parsed.detectedArtifacts.slice(0, 2).join("; ") || parsed.userReason;

  if (parsed.verdict === "STOCK_OR_WATERMARKED" || parsed.stockOrWatermarkDetected) {
    return {
      allowed: false,
      layer: "VISION",
      category: "STOCK_OR_WATERMARKED",
      userMessage: `Stock or watermarked image detected (${detail}). ${REUPLOAD_INSTRUCTION}`,
      forensics,
      modelUsed,
      aiProbability: parsed.aiProbability,
      detectedArtifacts: parsed.detectedArtifacts,
    };
  }

  if (parsed.verdict === "AI_GENERATED" || parsed.aiProbability >= 0.45) {
    return {
      allowed: false,
      layer: "VISION",
      category: "AI_GENERATED",
      userMessage: `AI-generated or synthetic image detected (${detail}). ${REUPLOAD_INSTRUCTION}`,
      forensics,
      modelUsed,
      aiProbability: parsed.aiProbability,
      detectedArtifacts: parsed.detectedArtifacts,
    };
  }

  if (parsed.verdict === "SCREENSHOT_OR_MEME") {
    return {
      allowed: false,
      layer: "VISION",
      category: "SCREENSHOT_OR_MEME",
      userMessage: `Screenshot or edited graphic detected (${detail}). ${REUPLOAD_INSTRUCTION}`,
      forensics,
      modelUsed,
      aiProbability: parsed.aiProbability,
      detectedArtifacts: parsed.detectedArtifacts,
    };
  }

  if (
    parsed.syntheticLightingOrTexture &&
    !forensics.hasCameraExif &&
    parsed.aiProbability >= 0.35
  ) {
    return {
      allowed: false,
      layer: "VISION",
      category: "AI_GENERATED",
      userMessage: `Synthetic lighting or texture artifacts detected (${detail}). ${REUPLOAD_INSTRUCTION}`,
      forensics,
      modelUsed,
      aiProbability: parsed.aiProbability,
      detectedArtifacts: parsed.detectedArtifacts,
    };
  }

  if (!parsed.isAuthenticRealPhoto) {
    return {
      allowed: false,
      layer: "VISION",
      category: "UNCERTAIN",
      userMessage: `Image could not be verified as a real on-site photograph (${detail}). ${REUPLOAD_INSTRUCTION}`,
      forensics,
      modelUsed,
      aiProbability: parsed.aiProbability,
      detectedArtifacts: parsed.detectedArtifacts,
    };
  }

  return {
    allowed: true,
    layer: "VISION",
    category: "REAL_PHOTO",
    userMessage: "Image verified as an authentic photograph.",
    forensics,
    modelUsed,
    aiProbability: parsed.aiProbability,
    detectedArtifacts: parsed.detectedArtifacts,
  };
}

/**
 * 4-Technique Strict, Fail-Closed Image Authenticity Gate:
 *   1. Binary metadata & provenance scan (EXIF/XMP/PNG/C2PA/AI/stock/editor tags)
 *   2. Structural & statistical header forensics (dimensions, EXIF, GPS, bytes/pixel)
 *   3. Schema-locked dual-model Gemini Vision forensics (fast model + 2nd-opinion escalation)
 *   4. Fail-closed safety policy when GEMINI_API_KEY is configured (no silent accept on errors)
 */
export async function verifyImageAuthenticity(params: {
  buffer: Buffer;
  mimeType: string;
  env?: Record<string, string | undefined>;
  visionCallerOverride?: (input: {
    buffer: Buffer;
    mimeType: string;
    forensics: LocalImageForensics;
    model: string;
  }) => Promise<unknown>;
}): Promise<ImageAuthenticityResult> {
  const env = params.env ?? process.env;
  const forensics = extractLocalImageForensics(params.buffer);

  // Technique 1: Binary metadata check (zero latency)
  const metaCheck = detectAiGeneratedImageMetadata(params.buffer);
  if (metaCheck.isAiGenerated) {
    const isStock = Boolean(metaCheck.detectedSource?.startsWith("Stock Photo"));
    return {
      allowed: false,
      layer: "METADATA",
      category: "AI_OR_STOCK_METADATA",
      userMessage: isStock
        ? `Stock or watermarked image detected (${metaCheck.detectedSource}). ${REUPLOAD_INSTRUCTION}`
        : `AI-generated image detected (${metaCheck.detectedSource}). ${REUPLOAD_INSTRUCTION}`,
      forensics,
      aiProbability: isStock ? 0.2 : 0.99,
      detectedArtifacts: metaCheck.matchedMarker ? [metaCheck.matchedMarker] : [],
    };
  }

  const visionDisabled = cleanEnvVal(env.AI_IMAGE_VISION_CHECK) === "false";
  const strictMode = cleanEnvVal(env.AI_IMAGE_STRICT_MODE) !== "false";
  const apiKey = cleanEnvVal(env.GEMINI_API_KEY);
  const canRunVision = Boolean(params.visionCallerOverride || (apiKey && !visionDisabled));

  if (!canRunVision) {
    return {
      allowed: true,
      layer: "VISION_UNAVAILABLE",
      category: "REAL_PHOTO",
      userMessage: "Image passed metadata checks.",
      forensics,
    };
  }

  // Deduplicated live-verified model fallback chain
  const modelChain = params.visionCallerOverride
    ? ["override-model"]
    : Array.from(
        new Set(
          [
            cleanEnvVal(env.GEMINI_VISION_MODEL),
            cleanEnvVal(env.GEMINI_MODEL),
            "gemini-3.5-flash-lite",
            "gemini-2.5-flash",
          ].filter((m): m is string => Boolean(m))
        )
      );

  const runModel = async (model: string): Promise<ImageAuthenticityVerdict> => {
    const raw = await Promise.race([
      params.visionCallerOverride
        ? params.visionCallerOverride({
            buffer: params.buffer,
            mimeType: params.mimeType,
            forensics,
            model,
          })
        : defaultCallGeminiAuthenticity({
            buffer: params.buffer,
            mimeType: params.mimeType,
            forensics,
            model,
            apiKey: apiKey!,
          }),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error(`Vision check timed out (${model})`)), 10_000)
      ),
    ]);
    return ImageAuthenticityVerdictSchema.parse(raw);
  };

  let lastErr: unknown = null;
  for (let i = 0; i < modelChain.length; i++) {
    const model = modelChain[i];
    try {
      const firstVerdict = await runModel(model);
      const firstEval = evaluateVerdictStrictly(firstVerdict, forensics, model);
      if (!firstEval.allowed) {
        return firstEval;
      }

      // Dual-model 2nd-opinion escalation when primary fast model passes a stripped-metadata image with caution signals
      const needsSecondOpinion =
        !params.visionCallerOverride &&
        model !== "gemini-2.5-flash" &&
        modelChain.includes("gemini-2.5-flash") &&
        !forensics.hasCameraExif &&
        (firstVerdict.aiProbability >= 0.2 ||
          firstVerdict.syntheticLightingOrTexture ||
          forensics.isTypicalAiCanvas);

      if (needsSecondOpinion) {
        try {
          const secondVerdict = await runModel("gemini-2.5-flash");
          return evaluateVerdictStrictly(secondVerdict, forensics, "gemini-2.5-flash");
        } catch (secondErr) {
          console.warn(
            "[ImageAuthenticity] Second-opinion check skipped:",
            secondErr instanceof Error ? secondErr.message : String(secondErr)
          );
        }
      }

      return firstEval;
    } catch (err) {
      lastErr = err;
      console.warn(
        `[ImageAuthenticity] Model ${model} failed:`,
        err instanceof Error ? err.message : String(err)
      );
    }
  }

  // Fail-closed in strict mode when Gemini Vision is configured so fake images never slip past on transient errors
  if (strictMode) {
    return {
      allowed: false,
      layer: "VISION_ERROR",
      category: "UNCERTAIN",
      userMessage: `Unable to verify photo authenticity right now. ${REUPLOAD_INSTRUCTION}`,
      forensics,
      detectedArtifacts: [
        lastErr instanceof Error ? lastErr.message.slice(0, 100) : "verification_error",
      ],
    };
  }

  return {
    allowed: true,
    layer: "VISION_UNAVAILABLE",
    category: "REAL_PHOTO",
    userMessage: "Image passed metadata checks.",
    forensics,
  };
}

/**
 * Inspects image metadata segments (PNG tEXt/iTXt/zTXt/eXIf/caBX, JPEG APP1/APP11/APP13/COM,
 * WebP EXIF/XMP/c2pa/jumb, GIF metadata) for high-confidence AI-generated image markers.
 *
 * IMPORTANT: Never flags or rejects real photos simply because EXIF metadata is missing.
 */
export function detectAiGeneratedImageMetadata(buffer: Buffer): AiImageDetectionResult {
  if (!buffer || buffer.length < 12) {
    return { isAiGenerated: false, detectedSource: null, matchedMarker: null };
  }

  let segments: string[] = [];

  // PNG
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47
  ) {
    segments = extractPngMetadataText(buffer);
  }
  // JPEG
  else if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    segments = extractJpegMetadataText(buffer);
  }
  // WebP
  else if (
    buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
    buffer.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    segments = extractWebpMetadataText(buffer);
  }
  // GIF
  else if (buffer.subarray(0, 3).toString("ascii") === "GIF") {
    segments = extractGifMetadataText(buffer);
  }

  if (segments.length === 0) {
    return { isAiGenerated: false, detectedSource: null, matchedMarker: null };
  }

  const combined = segments.join("\n").slice(0, MAX_SCANNED_BYTES);

  // Check Stable Diffusion A1111 generation parameter signature
  if (
    /\bSteps:\s*\d+/i.test(combined) &&
    (/\bSampler:/i.test(combined) ||
      /\bCFG scale:/i.test(combined) ||
      /\bNegative prompt:/i.test(combined))
  ) {
    return {
      isAiGenerated: true,
      detectedSource: "Stable Diffusion",
      matchedMarker: "parameters:Steps+Sampler/CFG",
    };
  }

  for (const rule of AI_MARKER_RULES) {
    const m = combined.match(rule.pattern);
    if (m?.[0]) {
      return {
        isAiGenerated: true,
        detectedSource: rule.source,
        matchedMarker: m[0].slice(0, 80),
      };
    }
  }

  return { isAiGenerated: false, detectedSource: null, matchedMarker: null };
}
