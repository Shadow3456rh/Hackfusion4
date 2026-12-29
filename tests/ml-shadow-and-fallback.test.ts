import assert from "node:assert/strict";
import { deflateSync } from "node:zlib";
import { resetRustCircuitBreaker, rustHealthCheck, rustPostBinary } from "../src/lib/rust/client";
import {
  evaluateIntakeRulesViaRust,
  parseStatusQueryViaRust,
  predictCategoryViaRust,
  predictSlaBatchViaRust,
  renderStatusResponseViaRust,
} from "../src/lib/rust/ml";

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

function makeSolidBlankPng(): Buffer {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(8, 0);
  ihdr.writeUInt32BE(8, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const rows: number[] = [];
  for (let y = 0; y < 8; y++) {
    rows.push(0); // filter byte
    for (let x = 0; x < 8; x++) {
      rows.push(128, 128, 128, 255);
    }
  }
  return Buffer.concat([
    sig,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", deflateSync(Buffer.from(rows))),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

async function main() {
  console.log(`Running ML + deterministic + concurrency tests against ${RUST_URL}...`);
  resetRustCircuitBreaker();

  // 1. Healthz reports ML ready with verified models
  const rawHealth = await fetch(`${RUST_URL}/healthz`);
  assert.equal(rawHealth.status, 200);
  const healthJson = (await rawHealth.json()) as {
    status: string;
    ml?: { status: string; engine?: string; categoryModelVersion?: string; slaModelVersion?: string };
  };
  assert.equal(healthJson.status, "ok");
  assert.equal(healthJson.ml?.status, "ready", `Expected ML ready, got ${JSON.stringify(healthJson.ml)}`);
  assert.equal(healthJson.ml?.engine, "pyo3-numpy-pickle-free");
  console.log("  ML health:", JSON.stringify(healthJson.ml));

  const h = await rustHealthCheck(rustEnv);
  assert.equal(h.ok, true);

  // 2. Deterministic status parse & localized render
  const parsedRef = await parseStatusQueryViaRust(
    "please check cl-2026-civ-00421",
    ["Kinwat", "Bhokar"],
    rustEnv
  );
  assert.equal(parsedRef?.trackingRef, "CL-2026-CIV-00421");
  assert.equal(parsedRef?.resolvedDeterministically, true);

  const parsedArea = await parseStatusQueryViaRust(
    "mere kinwat area ka pani issue batao",
    ["Kinwat", "Bhokar"],
    rustEnv
  );
  assert.equal(parsedArea?.area, "Kinwat");
  assert.equal(parsedArea?.resolvedDeterministically, true);
  assert.equal(parsedArea?.language, "hi");

  const parsedVague = await parseStatusQueryViaRust(
    "what happened to my complaint",
    ["Kinwat"],
    rustEnv
  );
  assert.equal(parsedVague?.resolvedDeterministically, false);

  const renderedEn = await renderStatusResponseViaRust(
    {
      language: "en",
      trackingRef: "CL-2026-CIV-00421",
      status: "IN_PROGRESS",
      category: "Roads",
      locationText: "Sitabuldi",
      clusterReportCount: 3,
      lastStatusNote: "Crew assigned",
    },
    rustEnv
  );
  assert.ok(renderedEn?.includes("CL-2026-CIV-00421"));
  assert.ok(renderedEn?.includes("3 citizens"));
  assert.ok(renderedEn?.includes("Crew assigned"));

  const renderedMr = await renderStatusResponseViaRust(
    {
      language: "mr",
      trackingRef: "CL-2026-CIV-00009",
      status: "UNDER_REVIEW",
      category: "Water",
    },
    rustEnv
  );
  assert.ok(renderedMr?.includes("मानवी अधिकाऱ्याच्या"));

  // 3. Deterministic intake rules & FSM
  const vagueRules = await evaluateIntakeRulesViaRust(
    { transcript: "hello", questionsAsked: 0 },
    rustEnv
  );
  assert.equal(vagueRules?.isVagueOrBrief, true);
  assert.equal(vagueRules?.shouldForceFollowup, true);
  assert.equal(vagueRules?.shouldCompleteFollowup, false);

  const maxTurnRules = await evaluateIntakeRulesViaRust(
    { transcript: "still missing details", questionsAsked: 3 },
    rustEnv
  );
  assert.equal(maxTurnRules?.shouldCompleteFollowup, true);

  const dangerRules = await evaluateIntakeRulesViaRust(
    {
      transcript: "Damn live wire sparking near school, he threatened to kill someone",
      questionsAsked: 0,
    },
    rustEnv
  );
  assert.equal(dangerRules?.abusiveLanguage, true);
  assert.equal(dangerRules?.safetyFloor, true);
  assert.equal(dangerRules?.escalationFloor, true);

  // 4. Media quality pre-check headers (non-breaking)
  const mediaRes = await rustPostBinary(
    "/v1/media/sanitize",
    makeSolidBlankPng(),
    { "x-declared-mime": "image/png" },
    { env: rustEnv }
  );
  assert.ok(mediaRes);
  assert.equal(mediaRes.headers.get("x-metadata-stripped"), "true");
  assert.equal(mediaRes.headers.get("x-image-is-blank"), "true");
  assert.equal(mediaRes.headers.get("x-image-is-blurry"), "true");
  assert.ok(mediaRes.headers.get("x-image-phash")?.length === 16);

  // 5. PyO3 Category ML prediction + OOD detection + LRU cache hit
  const catInDist = await predictCategoryViaRust(
    "Large pothole on the main road causing traffic accident risk",
    rustEnv
  );
  assert.ok(catInDist);
  assert.ok(catInDist.categoryId.startsWith("C"));
  assert.ok(catInDist.confidence >= 0 && catInDist.confidence <= 1);
  assert.equal(catInDist.top3.length, 3);
  assert.equal(catInDist.cached, false);

  const catCached = await predictCategoryViaRust(
    "Large pothole on the main road causing traffic accident risk",
    rustEnv
  );
  assert.equal(catCached?.cached, true);

  const catOod = await predictCategoryViaRust("asdf qwer zxcv 12345", rustEnv);
  assert.ok(catOod);
  assert.equal(catOod.oodFlag, true, "Gibberish must trigger OOD abstention");

  // 6. PyO3 SLA batch prediction via rust-numpy zero-copy Array2
  const slaRes = await predictSlaBatchViaRust(
    [
      {
        reportId: "low-risk",
        elapsedRatio: 0.15,
        p90Ratio: 0.6,
        backlogNorm: 0.1,
        reopenScore: 0.0,
        slaDays: 7,
        isSensitive: false,
        isHighOrCritical: false,
        catBreachRate: 0.25,
      },
      {
        reportId: "high-risk",
        elapsedRatio: 0.92,
        p90Ratio: 1.8,
        backlogNorm: 0.85,
        reopenScore: 0.5,
        slaDays: 3,
        isSensitive: true,
        isHighOrCritical: true,
        catBreachRate: 0.9,
      },
    ],
    rustEnv
  );
  assert.ok(slaRes);
  assert.equal(slaRes.results.length, 2);
  for (const r of slaRes.results) {
    assert.ok(r.breachProbability >= 0 && r.breachProbability <= 1);
  }
  assert.ok(
    slaRes.results[1].breachProbability > slaRes.results[0].breachProbability,
    "High-risk report must score higher breach probability than low-risk report"
  );

  // 7. Concurrency / GIL non-blocking test (20 parallel ML calls + rate-limit checks)
  const concurrentStart = Date.now();
  const tasks: Array<Promise<unknown>> = [];
  for (let i = 0; i < 10; i++) {
    tasks.push(
      predictCategoryViaRust(`Water pipe leakage near ward ${i} main road`, rustEnv)
    );
    tasks.push(
      predictSlaBatchViaRust(
        [
          {
            reportId: `c-${i}`,
            elapsedRatio: 0.5,
            p90Ratio: 1.1,
            backlogNorm: 0.3,
            reopenScore: 0.0,
            slaDays: 5,
            isSensitive: false,
            isHighOrCritical: false,
            catBreachRate: 0.5,
          },
        ],
        rustEnv
      )
    );
  }
  const rlPromise = fetch(`${RUST_URL}/v1/ratelimit/check`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${RUST_SECRET}`,
    },
    body: JSON.stringify({ key: `gil-check-${Date.now()}`, maxRequests: 100, windowMs: 60000 }),
  }).then(async (res) => ({ status: res.status, ms: Date.now() - concurrentStart }));
  tasks.push(rlPromise);
  const results = await Promise.all(tasks);
  const rlResult = results[results.length - 1] as { status: number; ms: number };
  assert.equal(rlResult.status, 200);
  assert.ok(rlResult.ms < 1000, `Expected non-blocked rate limiter under ML load, got ${rlResult.ms}ms`);
  console.log(`  Concurrency check passed (20 ML + rate-limit completed in ${Date.now() - concurrentStart}ms, RL=${rlResult.ms}ms)`);

  // 8. Fail-open fallback when rust-core unreachable
  const downEnv = {
    RUST_CORE_ENABLED: "true",
    RUST_CORE_URL: "http://127.0.0.1:49999",
    RUST_INTERNAL_SECRET: "any",
    RUST_CORE_TIMEOUT_MS: "250",
  };
  assert.equal(await parseStatusQueryViaRust("CL-2026-CIV-00001", [], downEnv), null);
  assert.equal(await predictCategoryViaRust("pothole on road", downEnv), null);
  assert.equal(await predictSlaBatchViaRust([], downEnv), null);

  console.log("ALL ML, DETERMINISTIC, OOD, CONCURRENCY & FALLBACK TESTS PASSED");
}

main().catch((err) => {
  console.error("ML verification failed:", err);
  process.exit(1);
});
