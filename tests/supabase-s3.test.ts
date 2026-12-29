import assert from "node:assert/strict";
import { existsSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import type { PutObjectCommand } from "@aws-sdk/client-s3";
import {
  ImageValidationError,
  SupabaseS3ConfigError,
  SupabaseS3UploadError,
  buildEvidenceObjectKey,
  buildSupabasePublicObjectUrl,
  detectImageMimeFromBytes,
  resolveSupabaseS3Config,
  uploadEvidenceImage,
} from "../src/lib/storage/supabaseS3";

function makePngBuffer(): Buffer {
  return Buffer.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  ]);
}

function makeJpegBuffer(): Buffer {
  return Buffer.from([
    0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46,
    0x49, 0x46, 0x00, 0x01, 0x01, 0x01, 0x00, 0x48,
  ]);
}

function makeWebpBuffer(): Buffer {
  const buf = Buffer.alloc(16);
  buf.write("RIFF", 0, "ascii");
  buf.write("WEBP", 8, "ascii");
  return buf;
}

function makeGifBuffer(): Buffer {
  return Buffer.from("GIF89a\x01\x00\x01\x00\x80\x00\x00", "ascii");
}

async function runTests() {
  console.log("Running Supabase S3 storage tests...");

  // 1. Magic-byte image verification
  assert.equal(detectImageMimeFromBytes(makePngBuffer()), "image/png");
  assert.equal(detectImageMimeFromBytes(makeJpegBuffer()), "image/jpeg");
  assert.equal(detectImageMimeFromBytes(makeWebpBuffer()), "image/webp");
  assert.equal(detectImageMimeFromBytes(makeGifBuffer()), "image/gif");
  assert.equal(
    detectImageMimeFromBytes(Buffer.from("<html>not an image</html>", "utf8")),
    null
  );

  // 2. Config derivation from DATABASE_URL / NEXT_PUBLIC_SUPABASE_URL
  const derived = resolveSupabaseS3Config({
    SUPABASE_S3_ACCESS_KEY_ID: "key-123",
    SUPABASE_S3_SECRET_ACCESS_KEY: "sec-456",
    DATABASE_URL:
      "postgresql://postgres.abcdefghijklmnopqrst:pw@aws-0-ap-south-1.pooler.supabase.com:6543/postgres",
  });
  assert.equal(derived.enabled, true);
  assert.equal(derived.projectRef, "abcdefghijklmnopqrst");
  assert.equal(derived.region, "ap-south-1");
  assert.equal(derived.bucket, "grievance-uploads");
  assert.equal(
    derived.endpoint,
    "https://abcdefghijklmnopqrst.storage.supabase.co/storage/v1/s3"
  );
  assert.equal(
    derived.publicBaseUrl,
    "https://abcdefghijklmnopqrst.supabase.co"
  );

  // 3. Object key & public URL formatting
  const key = buildEvidenceObjectKey({
    userId: "user/../admin?x",
    extension: "png",
    timestampMs: 1700000000000,
    randomHex: "ab12cd34",
  });
  assert.equal(key, "grievances/useradminx/1700000000000-ab12cd34.png");
  assert.equal(
    buildSupabasePublicObjectUrl(derived, key),
    "https://abcdefghijklmnopqrst.supabase.co/storage/v1/object/public/grievance-uploads/grievances/useradminx/1700000000000-ab12cd34.png"
  );

  // 4. Reject spoofed non-image bytes even if MIME says image/png
  await assert.rejects(
    () =>
      uploadEvidenceImage({
        buffer: Buffer.from("MZ-fake-executable-payload-1234", "utf8"),
        declaredMimeType: "image/png",
        env: {},
      }),
    ImageValidationError
  );

  // 5. Upload via Supabase S3 client (PutObjectCommand)
  const sentCommands: PutObjectCommand[] = [];
  const s3Result = await uploadEvidenceImage({
    buffer: makePngBuffer(),
    declaredMimeType: "image/png",
    userId: "cit-user-1",
    env: {
      SUPABASE_S3_ACCESS_KEY_ID: "s3-key",
      SUPABASE_S3_SECRET_ACCESS_KEY: "s3-secret",
      SUPABASE_S3_BUCKET: "citizen-evidence",
      SUPABASE_S3_REGION: "ap-south-1",
      SUPABASE_S3_ENDPOINT: "https://myproj.storage.supabase.co/storage/v1/s3",
      NEXT_PUBLIC_SUPABASE_URL: "https://myproj.supabase.co",
    },
    s3Client: {
      send: async (cmd: PutObjectCommand) => {
        sentCommands.push(cmd);
        return { ETag: '"mock-etag"' };
      },
    },
  });

  assert.equal(sentCommands.length, 1);
  assert.equal(sentCommands[0].input.Bucket, "citizen-evidence");
  assert.equal(sentCommands[0].input.ContentType, "image/png");
  assert.ok(sentCommands[0].input.Key?.startsWith("grievances/cit-user-1/"));
  assert.equal(s3Result.storage, "supabase-s3");
  assert.equal(s3Result.bucket, "citizen-evidence");
  assert.ok(
    s3Result.url.startsWith(
      "https://myproj.supabase.co/storage/v1/object/public/citizen-evidence/grievances/cit-user-1/"
    )
  );

  // 6. S3 failure bubbles cleanly as SupabaseS3UploadError (never silently ignored)
  await assert.rejects(
    () =>
      uploadEvidenceImage({
        buffer: makeJpegBuffer(),
        declaredMimeType: "image/jpeg",
        env: {
          SUPABASE_S3_ACCESS_KEY_ID: "s3-key",
          SUPABASE_S3_SECRET_ACCESS_KEY: "s3-secret",
          SUPABASE_S3_ENDPOINT: "https://myproj.storage.supabase.co/storage/v1/s3",
        },
        s3Client: {
          send: async () => {
            throw new Error("AccessDenied");
          },
        },
      }),
    SupabaseS3UploadError
  );

  // 7. Strict mode throws SupabaseS3ConfigError when S3 keys are missing
  await assert.rejects(
    () =>
      uploadEvidenceImage({
        buffer: makePngBuffer(),
        declaredMimeType: "image/png",
        env: { SUPABASE_S3_REQUIRED: "true" },
      }),
    SupabaseS3ConfigError
  );

  // 8. Local fallback works when S3 keys are unset and SUPABASE_S3_REQUIRED is not true
  const localResult = await uploadEvidenceImage({
    buffer: makeJpegBuffer(),
    declaredMimeType: "image/jpeg",
    env: {},
  });
  assert.equal(localResult.storage, "local");
  assert.ok(localResult.url.startsWith("/uploads/"));
  const writtenPath = join(process.cwd(), "public", "uploads", localResult.key);
  assert.equal(existsSync(writtenPath), true);
  unlinkSync(writtenPath);

  // 9. Placeholder values from .env.example are ignored safely
  const placeholderCfg = resolveSupabaseS3Config({
    SUPABASE_S3_ACCESS_KEY_ID: "your-supabase-s3-access-key-id",
    SUPABASE_S3_SECRET_ACCESS_KEY: "your-supabase-s3-secret-access-key",
    SUPABASE_S3_ENDPOINT: "https://YOUR_PROJECT_REF.storage.supabase.co/storage/v1/s3",
    NEXT_PUBLIC_SUPABASE_URL: "https://realproj123.supabase.co",
  });
  assert.equal(placeholderCfg.enabled, false);
  assert.equal(
    placeholderCfg.endpoint,
    "https://realproj123.storage.supabase.co/storage/v1/s3"
  );

  const realKeysPlaceholderEndpoint = resolveSupabaseS3Config({
    SUPABASE_S3_ACCESS_KEY_ID: "real-key-abc",
    SUPABASE_S3_SECRET_ACCESS_KEY: "real-secret-xyz",
    SUPABASE_S3_ENDPOINT: "https://YOUR_PROJECT_REF.storage.supabase.co/storage/v1/s3",
    NEXT_PUBLIC_SUPABASE_URL: "https://realproj123.supabase.co",
  });
  assert.equal(realKeysPlaceholderEndpoint.enabled, true);
  assert.equal(
    realKeysPlaceholderEndpoint.endpoint,
    "https://realproj123.storage.supabase.co/storage/v1/s3"
  );

  console.log("ALL SUPABASE S3 TESTS PASSED");
}

runTests().catch((err) => {
  console.error("Supabase S3 test failed:", err);
  process.exit(1);
});
