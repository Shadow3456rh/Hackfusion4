import assert from "node:assert/strict";
import { existsSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import {
  resetRustCircuitBreaker,
  rustHealthCheck,
  rustPostJson,
  RustValidationError,
} from "../src/lib/rust/client";
import {
  ImageValidationError,
  uploadEvidenceImage,
} from "../src/lib/storage/supabaseS3";
import {
  scrubIdentityFromText,
  scrubIdentityTextsAsync,
  serializeReportForOfficer,
  serializeReportsForOfficerAsync,
} from "../src/lib/privacy/identity";
import { checkRateLimitAsync } from "../src/lib/utils/rateLimit";
import { computeClusterAgreementScores } from "../src/lib/geo/cluster";
import { predictBreachRisk } from "../src/lib/sla/predictor";
import {
  computeIncidentPrioritiesAsync,
  computeIncidentPriority,
} from "../src/lib/grievances/priority";

const RUST_URL = process.env.RUST_CORE_URL || "http://127.0.0.1:4100";
const RUST_SECRET =
  process.env.RUST_INTERNAL_SECRET || "dev-rust-internal-secret-change-in-prod";

const rustEnv: Record<string, string> = {
  RUST_CORE_ENABLED: "true",
  RUST_CORE_URL: RUST_URL,
  RUST_INTERNAL_SECRET: RUST_SECRET,
  RUST_CORE_TIMEOUT_MS: "5000",
};

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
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

function makeValidPngWithMetadata(): Buffer {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(2, 0); // width
  ihdr.writeUInt32BE(2, 4); // height
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const rawScanlines = Buffer.from([
    0, 255, 0, 0, 255, 0, 255, 0, 255,
    0, 0, 0, 255, 255, 255, 255, 255, 255,
  ]);
  const idat = deflateSync(rawScanlines);
  const textChunk = pngChunk("tEXt", Buffer.from("Author\0EXIF_SECRET_CITIZEN_GPS"));
  const iend = pngChunk("IEND", Buffer.alloc(0));
  const png = Buffer.concat([
    sig,
    pngChunk("IHDR", ihdr),
    textChunk,
    pngChunk("IDAT", idat),
    iend,
  ]);
  return Buffer.concat([png, Buffer.from("TRAILING_POLYGLOT_BYTES")]);
}

async function main() {
  console.log(`Running Rust sidecar parity tests against ${RUST_URL}...`);
  resetRustCircuitBreaker();

  // 1. Healthcheck
  const health = await rustHealthCheck(rustEnv);
  assert.equal(health.ok, true, `Expected /healthz ok, got ${JSON.stringify(health)}`);
  assert.equal(health.service, "civitas-rust-core");

  // 2. Unauthorized /v1/* rejected with 401
  const unauthRes = await fetch(`${RUST_URL}/v1/ratelimit/check`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ key: "parity", maxRequests: 5, windowMs: 60000 }),
  });
  assert.equal(unauthRes.status, 401, "Missing Bearer token must return 401");

  // 3. Media sanitizer strips metadata & trailing polyglot bytes, and rejects corrupt payload
  const dirtyPng = makeValidPngWithMetadata();
  const uploadRes = await uploadEvidenceImage({
    buffer: dirtyPng,
    declaredMimeType: "image/png",
    env: rustEnv,
  });
  assert.equal(uploadRes.contentType, "image/png");
  const writtenPath = join(process.cwd(), "public", "uploads", uploadRes.key);
  assert.equal(existsSync(writtenPath), true);
  const { readFileSync } = await import("node:fs");
  const sanitizedBytes = readFileSync(writtenPath);
  unlinkSync(writtenPath);
  assert.equal(
    sanitizedBytes.includes(Buffer.from("EXIF_SECRET_CITIZEN_GPS")),
    false,
    "Rust sanitizer must strip tEXt metadata"
  );
  assert.equal(
    sanitizedBytes.includes(Buffer.from("TRAILING_POLYGLOT_BYTES")),
    false,
    "Rust sanitizer must strip trailing polyglot bytes"
  );

  // Corrupt PNG header fails closed with ImageValidationError
  const corruptPng = Buffer.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0xde, 0xad, 0xbe, 0xef, 0x00, 0x00,
  ]);
  await assert.rejects(
    () =>
      uploadEvidenceImage({
        buffer: corruptPng,
        declaredMimeType: "image/png",
        env: rustEnv,
      }),
    ImageValidationError,
    "Corrupt PNG must fail closed when rust-core is enabled"
  );

  // 4. Privacy scrubbing exact parity
  const identity = {
    name: "Asha Verma",
    phone: "+91 98765-43210",
    email: "asha@nagpur.gov",
  };
  const samples = [
    "Caller asha verma (+91 98765-43210 / 919876543210) emailed ASHA@nagpur.gov",
    "No PII here at all.",
    null,
  ];
  const tsScrubbed = samples.map((s) => scrubIdentityFromText(s, identity));
  const rustScrubbed = await scrubIdentityTextsAsync(samples, identity, {
    env: rustEnv,
  });
  assert.deepEqual(rustScrubbed, tsScrubbed, "Rust PII scrub must match TS exactly");

  const incidentalOut = await scrubIdentityTextsAsync(
    ["Email leak@example.com phone 9123456789 id 1234 5678 9012"],
    null,
    { scrubIncidentalPii: true, env: rustEnv }
  );
  assert.ok(incidentalOut[0]?.includes("l***@example.com"));
  assert.ok(incidentalOut[0]?.includes("******89"));
  assert.ok(incidentalOut[0]?.includes("[REDACTED_ID]"));

  const reportFixture = {
    id: "rep-1",
    trackingRef: "CL-2026-CIV-00001",
    originalText: "My name is Asha Verma, phone 919876543210",
    structuredDescription: "Complaint filed by asha@nagpur.gov",
    identityHidden: true,
    citizenIdentity: identity,
    statusUpdates: [{ note: "Called +91 98765-43210" }],
    auditLogs: [{ reasoning: "Asha Verma verified", metadata: "{\"email\":\"asha@nagpur.gov\"}" }],
    notifications: [{ recipient: "asha@nagpur.gov", body: "Hello Asha Verma" }],
  };
  const tsSerialized = serializeReportForOfficer(reportFixture);
  const [rustSerialized] = await serializeReportsForOfficerAsync([reportFixture], {
    env: rustEnv,
  });
  assert.deepEqual(rustSerialized, tsSerialized, "Officer batch serialization must match TS");

  // 5. Rate limiter allow & block
  const rlKey = `rust-parity-${Date.now()}`;
  const r1 = await checkRateLimitAsync(rlKey, 2, 60_000, rustEnv);
  const r2 = await checkRateLimitAsync(rlKey, 2, 60_000, rustEnv);
  const r3 = await checkRateLimitAsync(rlKey, 2, 60_000, rustEnv);
  assert.equal(r1.allowed, true);
  assert.equal(r1.remaining, 1);
  assert.equal(r2.allowed, true);
  assert.equal(r2.remaining, 0);
  assert.equal(r3.allowed, false);
  assert.equal(r3.remaining, 0);
  assert.ok(r3.retryAfterMs > 0);

  // 6. Geo clustering parity
  const nowMs = 1_700_000_000_000;
  const twoHoursAgoMs = nowMs - 2 * 60 * 60 * 1000;
  const embA = [0.95, 0.25, 0.1];
  const embB = [0.94, 0.27, 0.12];
  const tsCluster = computeClusterAgreementScores({
    latA: 21.1458,
    lngA: 79.0882,
    timeA: new Date(nowMs),
    embeddingA: embA,
    latB: 21.146,
    lngB: 79.0884,
    timeB: new Date(twoHoursAgoMs),
    embeddingB: embB,
    radiusMeters: 150,
    timeWindowDays: 14,
    minSemanticSimilarity: 0.87,
  });
  const rustCluster = await rustPostJson<
    Record<string, unknown>,
    {
      matchedIncidentId: string | null;
      matchedScores: typeof tsCluster | null;
    }
  >(
    "/v1/geo/cluster-match",
    {
      reportLat: 21.1458,
      reportLng: 79.0882,
      reportTimeMs: nowMs,
      reportEmbedding: embA,
      radiusMeters: 150,
      timeWindowDays: 14,
      minSemanticSimilarity: 0.87,
      candidates: [
        {
          incidentId: "inc-1",
          centroidLat: 21.146,
          centroidLng: 79.0884,
          lastReportedAtMs: twoHoursAgoMs,
          memberEmbeddings: [embB],
        },
      ],
    },
    { env: rustEnv }
  );
  assert.equal(rustCluster?.matchedIncidentId, "inc-1");
  assert.deepEqual(
    rustCluster?.matchedScores,
    tsCluster,
    "Rust cluster scores must match TS exactly"
  );

  // 7. SLA breach predictor parity across all bands
  const DAY = 24 * 60 * 60 * 1000;
  const nowDate = new Date(nowMs);
  const slaCases = [
    {
      reportId: "sla-resolved",
      status: "RESOLVED",
      createdAt: new Date(nowMs - 5 * DAY),
      slaDueAt: new Date(nowMs - DAY),
      slaDays: 3,
      disputeCount: 1,
      departmentBacklogCount: 10,
      benchmark: { p90_resolution_days: 5, median_resolution_days: 2, benchmarkKey: "CAT:1" },
    },
    {
      reportId: "sla-low",
      status: "RECEIVED",
      createdAt: new Date(nowMs - 0.1 * DAY),
      slaDueAt: new Date(nowMs + 6.9 * DAY),
      slaDays: 7,
      disputeCount: 0,
      departmentBacklogCount: 1,
      benchmark: { p90_resolution_days: 3, median_resolution_days: 2, benchmarkKey: "CAT:2" },
    },
    {
      reportId: "sla-high",
      status: "IN_PROGRESS",
      createdAt: new Date(nowMs - 2 * DAY),
      slaDueAt: new Date(nowMs + 2 * 3_600_000),
      slaDays: 3,
      disputeCount: 0,
      departmentBacklogCount: 5,
      benchmark: { p90_resolution_days: 4, median_resolution_days: 2.5, benchmarkKey: "CAT:3" },
    },
    {
      reportId: "sla-breached",
      status: "REOPENED",
      createdAt: new Date(nowMs - 4 * DAY),
      slaDueAt: new Date(nowMs - 2.55 * 3_600_000),
      slaDays: 3,
      disputeCount: 1,
      departmentBacklogCount: 15,
      benchmark: null,
    },
  ];
  const rustSla = await rustPostJson<
    Record<string, unknown>,
    {
      results: Array<{
        reportId: string;
        breachRisk: number;
        breachRiskBand: string;
        breachRiskLabel: string;
        shouldEscalateBeforeDeadline: boolean;
        breakdown: Record<string, unknown>;
      }>;
    }
  >(
    "/v1/sla/batch-predict",
    {
      nowMs,
      highRiskThreshold: 0.7,
      items: slaCases.map((c) => ({
        reportId: c.reportId,
        status: c.status,
        createdAtMs: c.createdAt.getTime(),
        slaDueAtMs: c.slaDueAt.getTime(),
        slaDays: c.slaDays,
        disputeCount: c.disputeCount,
        departmentBacklogCount: c.departmentBacklogCount,
        p90ResolutionDays: c.benchmark?.p90_resolution_days ?? null,
        medianResolutionDays: c.benchmark?.median_resolution_days ?? null,
        benchmarkKey: c.benchmark?.benchmarkKey ?? null,
      })),
    },
    { env: rustEnv }
  );
  assert.equal(rustSla?.results.length, slaCases.length);
  for (let i = 0; i < slaCases.length; i++) {
    const c = slaCases[i];
    const tsPred = predictBreachRisk({
      status: c.status,
      createdAt: c.createdAt,
      slaDueAt: c.slaDueAt,
      slaDays: c.slaDays,
      disputeCount: c.disputeCount,
      departmentBacklogCount: c.departmentBacklogCount,
      benchmark: c.benchmark as never,
      now: nowDate,
    });
    const rawRustPred = rustSla!.results[i];
    const rustPred: Record<string, unknown> = {
      breachRisk: rawRustPred.breachRisk,
      breachRiskBand: rawRustPred.breachRiskBand,
      breachRiskLabel: rawRustPred.breachRiskLabel,
      shouldEscalateBeforeDeadline: rawRustPred.shouldEscalateBeforeDeadline,
      breakdown: rawRustPred.breakdown,
    };
    assert.deepEqual(
      rustPred,
      tsPred,
      `SLA prediction mismatch for ${c.reportId}`
    );
  }

  // 8. Priority batch scoring parity
  const priorityInputs = [
    {
      id: "high",
      maxSeverity: 5,
      reportCount: 1,
      hasEscalation: true,
      reports: [
        {
          severity: 5,
          safetyRisk: true,
          escalationFlag: true,
          emotionIntensity: "high",
          urgencyReason: "Transformer spark",
          locationText: "Main Road Junction",
        },
      ],
    },
    {
      id: "low",
      maxSeverity: 1,
      reportCount: 10,
      hasEscalation: false,
      reports: [{ severity: 1, locationText: "Lane 1" }],
    },
  ];
  const rustPriorities = await computeIncidentPrioritiesAsync(priorityInputs, rustEnv);
  for (let i = 0; i < priorityInputs.length; i++) {
    const tsP = computeIncidentPriority(priorityInputs[i]);
    const { id: _drop, ...rustP } = rustPriorities[i] as typeof tsP & { id?: string };
    void _drop;
    assert.deepEqual(rustP, tsP, `Priority mismatch for ${priorityInputs[i].id}`);
  }

  // 9. Boundaries allowlist rejects SSRF URL with HTTP 400
  await assert.rejects(
    () =>
      rustPostJson(
        "/v1/boundaries/fetch",
        { cacheKey: "evil", url: "http://169.254.169.254/latest/meta-data/" },
        { env: rustEnv }
      ),
    (err: unknown) => err instanceof RustValidationError && err.statusCode === 400
  );

  // 10. Fail-open fallback when sidecar is unreachable
  const downEnv = {
    RUST_CORE_ENABLED: "true",
    RUST_CORE_URL: "http://127.0.0.1:49999",
    RUST_INTERNAL_SECRET: "any-secret",
    RUST_CORE_TIMEOUT_MS: "250",
  };
  const fallbackScrub = await scrubIdentityTextsAsync(samples, identity, {
    env: downEnv,
  });
  assert.deepEqual(fallbackScrub, tsScrubbed, "Must fall back cleanly to TS scrubber");
  const fallbackRl = await checkRateLimitAsync(`fallback-${Date.now()}`, 5, 60_000, downEnv);
  assert.equal(fallbackRl.allowed, true, "Must fall back cleanly to local limiter");

  console.log("ALL RUST SIDECAR PARITY & SECURITY TESTS PASSED");
}

main().catch((err) => {
  console.error("Rust parity test failed:", err);
  process.exit(1);
});
