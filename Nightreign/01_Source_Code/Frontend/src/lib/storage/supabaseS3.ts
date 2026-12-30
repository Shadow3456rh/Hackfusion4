import { mkdir, writeFile } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import {
  RustValidationError,
  isRustCoreEnabled,
  rustPostBinary,
} from "@/lib/rust/client";
import { isMediaQualityPrecheckEnabled } from "@/lib/rust/ml";
import {
  verifyImageAuthenticity,
  type LocalImageForensics,
} from "./aiImageDetector";

export const MAX_IMAGE_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 MB

export const ALLOWED_IMAGE_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
] as const;

export type AllowedImageMimeType = (typeof ALLOWED_IMAGE_MIME_TYPES)[number];

const EXTENSION_BY_MIME: Record<AllowedImageMimeType, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
};

export interface SupabaseS3Config {
  enabled: boolean;
  accessKeyId?: string;
  secretAccessKey?: string;
  bucket: string;
  region: string;
  endpoint?: string;
  publicBaseUrl?: string;
  projectRef?: string;
}

export interface S3ClientLike {
  send(command: PutObjectCommand): Promise<unknown>;
}

export interface UploadEvidenceResult {
  url: string;
  key: string;
  bucket: string;
  storage: "supabase-s3" | "supabase-storage" | "local";
  contentType: AllowedImageMimeType;
  size: number;
}

export class ImageValidationError extends Error {
  readonly statusCode = 400;
  constructor(message: string) {
    super(message);
    this.name = "ImageValidationError";
  }
}

export class SupabaseS3ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SupabaseS3ConfigError";
  }
}

export class SupabaseS3UploadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SupabaseS3UploadError";
  }
}

function cleanEnvVal(val: string | undefined): string | undefined {
  return val?.trim().replace(/^["']|["']$/g, "").trim() || undefined;
}

const PLACEHOLDER_ENV_RE =
  /YOUR_PROJECT_REF|^your-supabase-|^replace-with-|^your-[a-z0-9-]+-here$/i;

function cleanRealEnvVal(val: string | undefined): string | undefined {
  const cleaned = cleanEnvVal(val);
  if (!cleaned || PLACEHOLDER_ENV_RE.test(cleaned)) return undefined;
  return cleaned;
}

function extractProjectRefFromUrlOrDb(env: Record<string, string | undefined>): string | undefined {
  const supabaseUrl = cleanEnvVal(env.NEXT_PUBLIC_SUPABASE_URL);
  if (supabaseUrl) {
    const m = supabaseUrl.match(/^https?:\/\/([a-z0-9-]+)\.supabase\.(?:co|in)/i);
    if (m?.[1]) return m[1];
  }

  const endpoint = cleanRealEnvVal(env.SUPABASE_S3_ENDPOINT);
  if (endpoint) {
    const m = endpoint.match(/^https?:\/\/([a-z0-9-]+)\.(?:storage\.)?supabase\.(?:co|in)/i);
    if (m?.[1]) return m[1];
  }

  for (const dbKey of ["DATABASE_URL", "DIRECT_URL"] as const) {
    const dbUrl = cleanEnvVal(env[dbKey]);
    if (!dbUrl) continue;
    const poolerMatch = dbUrl.match(/postgres\.([a-z0-9-]+)[:@]/i);
    if (poolerMatch?.[1]) return poolerMatch[1];
    const directMatch = dbUrl.match(/@db\.([a-z0-9-]+)\.supabase\.(?:co|in)/i);
    if (directMatch?.[1]) return directMatch[1];
  }

  return undefined;
}

function extractDbPoolerRegion(env: Record<string, string | undefined>): string | undefined {
  for (const dbKey of ["DATABASE_URL", "DIRECT_URL"] as const) {
    const dbUrl = cleanEnvVal(env[dbKey]);
    if (!dbUrl) continue;
    const m = dbUrl.match(/aws-\d+-([a-z]{2}-[a-z]+-\d+)\.pooler\.supabase\.com/i);
    if (m?.[1]) return m[1];
  }
  return undefined;
}

function inferRegionFromEnv(env: Record<string, string | undefined>): string {
  const hasRealExplicitEndpoint = Boolean(cleanRealEnvVal(env.SUPABASE_S3_ENDPOINT));
  const explicit = cleanEnvVal(env.SUPABASE_S3_REGION);
  const dbRegion = extractDbPoolerRegion(env);

  // If SUPABASE_S3_ENDPOINT was omitted or inherited a placeholder from .env.example,
  // prefer the real pooler region from DATABASE_URL to avoid SigV4 region mismatches.
  if (!hasRealExplicitEndpoint && dbRegion) {
    return dbRegion;
  }

  return explicit || dbRegion || "us-east-1";
}

/**
 * Resolves Supabase Storage S3 credentials, bucket, region, endpoint, and public URL base.
 */
export function resolveSupabaseS3Config(
  env: Record<string, string | undefined> = process.env
): SupabaseS3Config {
  const accessKeyId = cleanRealEnvVal(env.SUPABASE_S3_ACCESS_KEY_ID);
  const secretAccessKey = cleanRealEnvVal(env.SUPABASE_S3_SECRET_ACCESS_KEY);
  const bucket = cleanEnvVal(env.SUPABASE_S3_BUCKET) || "grievance-uploads";
  const projectRef = extractProjectRefFromUrlOrDb(env);
  const region = inferRegionFromEnv(env);

  const endpoint =
    cleanRealEnvVal(env.SUPABASE_S3_ENDPOINT) ||
    (projectRef ? `https://${projectRef}.storage.supabase.co/storage/v1/s3` : undefined);

  const publicBaseUrl =
    cleanRealEnvVal(env.SUPABASE_S3_PUBLIC_BASE_URL) ||
    cleanRealEnvVal(env.NEXT_PUBLIC_SUPABASE_URL) ||
    (projectRef ? `https://${projectRef}.supabase.co` : undefined);

  const enabled = Boolean(accessKeyId && secretAccessKey && endpoint && bucket);

  return {
    enabled,
    accessKeyId,
    secretAccessKey,
    bucket,
    region,
    endpoint,
    publicBaseUrl,
    projectRef,
  };
}

/**
 * Validates image magic bytes so disguised non-image uploads cannot reach storage.
 */
export function detectImageMimeFromBytes(buffer: Buffer): AllowedImageMimeType | null {
  if (buffer.length < 12) return null;

  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return "image/jpeg";
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return "image/png";
  }

  // GIF: GIF87a or GIF89a
  const header6 = buffer.subarray(0, 6).toString("ascii");
  if (header6 === "GIF87a" || header6 === "GIF89a") {
    return "image/gif";
  }

  // WebP: RIFF....WEBP
  const riff = buffer.subarray(0, 4).toString("ascii");
  const webp = buffer.subarray(8, 12).toString("ascii");
  if (riff === "RIFF" && webp === "WEBP") {
    return "image/webp";
  }

  return null;
}

export function buildEvidenceObjectKey(params: {
  userId?: string;
  extension: string;
  timestampMs?: number;
  randomHex?: string;
}): string {
  const safeUser =
    (params.userId || "citizen")
      .replace(/[^a-zA-Z0-9_-]/g, "")
      .slice(0, 64) || "citizen";
  const ts = params.timestampMs ?? Date.now();
  const rand = params.randomHex ?? randomBytes(4).toString("hex");
  return `grievances/${safeUser}/${ts}-${rand}.${params.extension}`;
}

export function buildSupabasePublicObjectUrl(
  config: Pick<SupabaseS3Config, "bucket" | "publicBaseUrl" | "endpoint">,
  key: string
): string {
  const encodedKey = key
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
  const encodedBucket = encodeURIComponent(config.bucket);

  if (config.publicBaseUrl) {
    const base = config.publicBaseUrl.replace(/\/+$/, "");
    return `${base}/storage/v1/object/public/${encodedBucket}/${encodedKey}`;
  }

  if (config.endpoint) {
    const endpoint = config.endpoint.replace(/\/+$/, "");
    return `${endpoint}/${encodedBucket}/${encodedKey}`;
  }

  throw new SupabaseS3ConfigError(
    "Cannot construct public image URL: set SUPABASE_S3_PUBLIC_BASE_URL or NEXT_PUBLIC_SUPABASE_URL."
  );
}

let cachedS3Client: { cacheKey: string; client: S3Client } | null = null;

function getOrCreateS3Client(config: SupabaseS3Config): S3Client {
  if (!config.accessKeyId || !config.secretAccessKey || !config.endpoint) {
    throw new SupabaseS3ConfigError(
      "Supabase S3 credentials or endpoint are missing."
    );
  }

  const cacheKey = `${config.endpoint}|${config.region}|${config.accessKeyId}`;
  if (cachedS3Client && cachedS3Client.cacheKey === cacheKey) {
    return cachedS3Client.client;
  }

  const client = new S3Client({
    region: config.region,
    endpoint: config.endpoint,
    forcePathStyle: true,
    maxAttempts: 2,
    credentials: {
      accessKeyId: config.accessKeyId,
      secretAccessKey: config.secretAccessKey,
    },
  });

  cachedS3Client = { cacheKey, client };
  return client;
}

let warnedLocalFallback = false;
let warnedRustMediaFallback = false;

async function sanitizeImageViaRust(
  buffer: Buffer,
  declaredMime: AllowedImageMimeType,
  env: Record<string, string | undefined>
): Promise<{ buffer: Buffer; contentType: AllowedImageMimeType } | null> {
  if (!isRustCoreEnabled(env)) return null;

  try {
    const res = await rustPostBinary(
      "/v1/media/sanitize",
      buffer,
      { "x-declared-mime": declaredMime },
      { env, timeoutMs: 10_000 }
    );
    if (!res) return null;

    const mimeHeader = res.headers.get("x-sanitized-mime") as AllowedImageMimeType | null;
    const contentType =
      mimeHeader && (ALLOWED_IMAGE_MIME_TYPES as readonly string[]).includes(mimeHeader)
        ? mimeHeader
        : declaredMime;

    if (isMediaQualityPrecheckEnabled(env)) {
      const isBlurry = res.headers.get("x-image-is-blurry") === "true";
      const isBlank = res.headers.get("x-image-is-blank") === "true";
      if (isBlurry || isBlank) {
        console.info(
          JSON.stringify({
            event: "media_quality_precheck",
            isBlurry,
            isBlank,
            blurScore: res.headers.get("x-image-blur-score"),
            phash: res.headers.get("x-image-phash"),
          })
        );
      }
    }

    return { buffer: res.buffer, contentType };
  } catch (err) {
    if (err instanceof RustValidationError) {
      throw new ImageValidationError(err.message);
    }
    throw err;
  }
}

/**
 * Validates an uploaded image buffer and stores it in Supabase S3 when configured,
 * falling back to local public/uploads when S3 credentials are not yet configured.
 */
export async function uploadEvidenceImage(params: {
  buffer: Buffer;
  declaredMimeType?: string;
  userId?: string;
  env?: Record<string, string | undefined>;
  s3Client?: S3ClientLike;
  visionAuthOverride?: (input: {
    buffer: Buffer;
    mimeType: string;
    forensics: LocalImageForensics;
    model: string;
  }) => Promise<unknown>;
}): Promise<UploadEvidenceResult> {
  const { buffer, declaredMimeType, userId } = params;
  const env = params.env ?? process.env;

  if (!buffer || buffer.length === 0) {
    throw new ImageValidationError("Uploaded file is empty.");
  }

  if (buffer.length > MAX_IMAGE_UPLOAD_BYTES) {
    throw new ImageValidationError("File too large. Maximum size is 10MB.");
  }

  if (
    declaredMimeType &&
    !(ALLOWED_IMAGE_MIME_TYPES as readonly string[]).includes(declaredMimeType)
  ) {
    throw new ImageValidationError(
      "Invalid file type. Please upload a JPEG, PNG, WebP, or GIF image."
    );
  }

  const detectedMime = detectImageMimeFromBytes(buffer);
  if (!detectedMime) {
    throw new ImageValidationError(
      "Invalid image content. Please upload a valid JPEG, PNG, WebP, or GIF image."
    );
  }

  // 3-layer strict authenticity gate (metadata + local header forensics + vision AI/stock/watermark check)
  // Runs BEFORE Rust sanitization strips EXIF/XMP/PNG/C2PA segments and BEFORE S3 storage.
  const authCheck = await verifyImageAuthenticity({
    buffer,
    mimeType: detectedMime,
    env,
    visionCallerOverride: params.visionAuthOverride,
  });
  if (!authCheck.allowed) {
    throw new ImageValidationError(authCheck.userMessage);
  }

  let bufferToUpload = buffer;
  let finalMime: AllowedImageMimeType = detectedMime;

  if (isRustCoreEnabled(env)) {
    const sanitized = await sanitizeImageViaRust(buffer, detectedMime, env);
    if (sanitized) {
      bufferToUpload = sanitized.buffer;
      finalMime = sanitized.contentType;
    } else if (cleanEnvVal(env.RUST_MEDIA_REQUIRED) === "true") {
      throw new ImageValidationError("Image security scanner unavailable.");
    } else if (!warnedRustMediaFallback) {
      warnedRustMediaFallback = true;
      console.warn(
        "[Upload] rust-core media sanitizer unavailable; falling back to magic-byte validated buffer."
      );
    }
  } else if (cleanEnvVal(env.RUST_MEDIA_REQUIRED) === "true") {
    throw new ImageValidationError("Image security scanner unavailable.");
  }

  const extension = EXTENSION_BY_MIME[finalMime];
  const key = buildEvidenceObjectKey({ userId, extension });
  const config = resolveSupabaseS3Config(env);

  if (config.enabled) {
    const client = params.s3Client ?? getOrCreateS3Client(config);
    const putCmd = new PutObjectCommand({
      Bucket: config.bucket,
      Key: key,
      Body: bufferToUpload,
      ContentType: finalMime,
      CacheControl: "public, max-age=31536000, immutable",
    });

    try {
      await client.send(putCmd);
    } catch (firstErr) {
      let lastErr: unknown = firstErr;
      let s3Succeeded = false;

      // Retry once with a fresh S3 client (and DB pooler region if it differs from configured region)
      if (!params.s3Client) {
        const dbRegion = extractDbPoolerRegion(env);
        const retryRegion = dbRegion && dbRegion !== config.region ? dbRegion : config.region;
        try {
          cachedS3Client = null;
          const retryClient = getOrCreateS3Client({ ...config, region: retryRegion });
          await retryClient.send(putCmd);
          s3Succeeded = true;
        } catch (retryErr) {
          lastErr = retryErr;
        }
      }

      if (!s3Succeeded) {
        // Fallback to Supabase Storage REST API when service role credentials are configured
        const supaUrl = cleanRealEnvVal(env.NEXT_PUBLIC_SUPABASE_URL);
        const serviceKey = cleanRealEnvVal(env.SUPABASE_SERVICE_ROLE_KEY);
        if (!params.s3Client && supaUrl && serviceKey) {
          try {
            const supa = createSupabaseClient(supaUrl, serviceKey, {
              auth: { persistSession: false, autoRefreshToken: false },
            });
            const { error: restErr } = await supa.storage
              .from(config.bucket)
              .upload(key, bufferToUpload, {
                contentType: finalMime,
                cacheControl: "31536000",
                upsert: false,
              });
            if (!restErr) {
              const url = buildSupabasePublicObjectUrl(config, key);
              return {
                url,
                key,
                bucket: config.bucket,
                storage: "supabase-storage",
                contentType: finalMime,
                size: bufferToUpload.length,
              };
            }
            lastErr = new Error(restErr.message);
          } catch (restThrown) {
            lastErr = restThrown;
          }
        }

        const msg = lastErr instanceof Error ? lastErr.message : String(lastErr);
        throw new SupabaseS3UploadError(
          `Supabase S3 upload failed for bucket "${config.bucket}": ${msg}`
        );
      }
    }

    const url = buildSupabasePublicObjectUrl(config, key);
    return {
      url,
      key,
      bucket: config.bucket,
      storage: "supabase-s3",
      contentType: finalMime,
      size: bufferToUpload.length,
    };
  }

  if (cleanEnvVal(env.SUPABASE_S3_REQUIRED) === "true") {
    throw new SupabaseS3ConfigError(
      "Supabase S3 is required but SUPABASE_S3_ACCESS_KEY_ID / SUPABASE_S3_SECRET_ACCESS_KEY are not configured."
    );
  }

  if (!warnedLocalFallback) {
    warnedLocalFallback = true;
    console.warn(
      "[Upload] SUPABASE_S3_ACCESS_KEY_ID / SUPABASE_S3_SECRET_ACCESS_KEY missing; falling back to local public/uploads."
    );
  }

  const uploadsDir = join(process.cwd(), "public", "uploads");
  await mkdir(uploadsDir, { recursive: true });
  const localFilename = `${Date.now()}-${randomBytes(4).toString("hex")}.${extension}`;
  await writeFile(join(uploadsDir, localFilename), bufferToUpload);

  return {
    url: `/uploads/${localFilename}`,
    key: localFilename,
    bucket: "local",
    storage: "local",
    contentType: finalMime,
    size: bufferToUpload.length,
  };
}
