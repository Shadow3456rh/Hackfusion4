import assert from "node:assert/strict";
import crypto from "node:crypto";
import zlib from "node:zlib";
import { checkPermissionViaRust } from "../../src/lib/rust/authz";
import { rustPostJson } from "../../src/lib/rust/client";
import { resolveMiddlewareDecision } from "../../src/lib/auth/middleware-rules";

function emit(id: string, status: "PASS" | "FAIL", actual: string) {
  console.log(`RESULT_JSON:${JSON.stringify({ id, status, actual })}`);
}

async function runCase(id: string, fn: () => Promise<string>) {
  try {
    const actual = await fn();
    emit(id, "PASS", actual);
    return true;
  } catch (err) {
    emit(id, "FAIL", err instanceof Error ? err.message : String(err));
    return false;
  }
}

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, "ascii");
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function makeValidPngBuffer(w = 16, h = 16): Buffer {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  const raw = Buffer.alloc(h * (1 + w * 3));
  for (let y = 0; y < h; y++) {
    const rowStart = y * (1 + w * 3);
    raw[rowStart] = 0; // filter None
    for (let x = 0; x < w; x++) {
      raw[rowStart + 1 + x * 3] = (x * 16) % 256;
      raw[rowStart + 2 + x * 3] = (y * 16) % 256;
      raw[rowStart + 3 + x * 3] = 128;
    }
  }
  const idat = zlib.deflateSync(raw);
  return Buffer.concat([sig, pngChunk("IHDR", ihdr), pngChunk("IDAT", idat), pngChunk("IEND", Buffer.alloc(0))]);
}

const VALID_PNG_BUFFER = makeValidPngBuffer(16, 16);
const SAMPLE_PNG_BASE64 = VALID_PNG_BUFFER.toString("base64");

async function main() {
  let failed = 0;

  const ok1 = await runCase("EXT04-01", async () => {
    const selfApp = await checkPermissionViaRust({
      role: "admin",
      isActive: true,
      userId: "officer-42",
      action: "approve_repair_evidence",
      evidenceSubmittedByUserId: "officer-42",
    });
    assert.equal(selfApp.allowed, false);
    return `engine=${selfApp.engine}: self-approval blocked for officer-42 (allowed=false, reason=${selfApp.reason || "self-approval forbidden"}).`;
  });
  if (!ok1) failed++;

  const ok2 = await runCase("EXT04-02", async () => {
    const crossApp = await checkPermissionViaRust({
      role: "admin",
      isActive: true,
      userId: "reviewer-99",
      action: "approve_repair_evidence",
      evidenceSubmittedByUserId: "officer-42",
    });
    assert.equal(crossApp.allowed, true);
    return `engine=${crossApp.engine}: independent reviewer-99 permitted to approve officer-42 evidence (allowed=true).`;
  });
  if (!ok2) failed++;

  const ok3 = await runCase("EXT04-03", async () => {
    const buf = Buffer.from(SAMPLE_PNG_BASE64, "base64");
    const sha = crypto.createHash("sha256").update(buf).digest("hex");
    const res = await rustPostJson<
      Record<string, unknown>,
      {
        status: string;
        exactReuseDetected: boolean;
        distanceMeters: number | null;
        uncertaintyNotes?: string[];
        flags?: string[];
      }
    >("/v1/media/verify-repair", {
      beforeBase64: SAMPLE_PNG_BASE64,
      afterBase64: SAMPLE_PNG_BASE64,
      knownSha256s: [sha],
      knownPhashes: [],
      reportLat: 21.1458,
      reportLng: 79.0882,
      captureLat: 21.1558,
      captureLng: 79.0882,
      exifPresent: false,
    });
    assert.ok(res, "Expected response from Rust /v1/media/verify-repair");
    assert.equal(res.exactReuseDetected, true, "Exact SHA-256 reuse must be detected");
    assert.ok(res.distanceMeters !== null && res.distanceMeters > 300, `Expected >300m delta, got ${res.distanceMeters}`);
    return `Rust /v1/media/verify-repair returned status=${res.status}, exactReuseDetected=${res.exactReuseDetected}, distanceMeters=${Math.round(res.distanceMeters ?? 0)}m (>300m), exifPresent=false handled.`;
  });
  if (!ok3) failed++;

  const ok4 = await runCase("EXT04-04", async () => {
    const dash = resolveMiddlewareDecision({ pathname: "/dashboard", signedIn: true, role: "officer", phoneVerified: true, phonePromptSkipped: false, phoneOnboardingEnabled: false });
    const revApi = resolveMiddlewareDecision({ pathname: "/api/officer/review", signedIn: true, role: "officer", phoneVerified: true, phonePromptSkipped: false, phoneOnboardingEnabled: false });
    const offPage = resolveMiddlewareDecision({ pathname: "/officer", signedIn: true, role: "officer", phoneVerified: true, phonePromptSkipped: false, phoneOnboardingEnabled: false });
    const offApi = resolveMiddlewareDecision({ pathname: "/api/officer/assigned", signedIn: true, role: "officer", phoneVerified: true, phonePromptSkipped: false, phoneOnboardingEnabled: false });
    assert.equal(dash.type === "redirect" && dash.destination === "/officer", true);
    assert.equal(revApi.type === "json_error" && revApi.status === 403, true);
    assert.equal(offPage.type, "next");
    assert.equal(offApi.type, "next");
    return "Officer access verified: /dashboard redirects to /officer, /api/officer/review returns 403, /officer and /api/officer/assigned allowed.";
  });
  if (!ok4) failed++;

  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error("EXT04 FAILED:", err);
  process.exit(1);
});
