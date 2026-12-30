import assert from "node:assert/strict";
import { haversineDistance } from "../src/lib/geo/distance";
import { computeClusterAgreementScores } from "../src/lib/geo/cluster";
import { maskProfanity, containsProfanity } from "../src/lib/utils/profanity";

function runTests() {
  console.log("Running geo-clustering & utility unit tests...");

  // 1. Same point => 0 meters
  const d0 = haversineDistance(21.1458, 79.0882, 21.1458, 79.0882);
  assert.equal(d0, 0, "Identical coordinates should have 0m distance");

  // 2. Sitabuldi Square to Sitabuldi Main Road (~90m, within 150m cluster radius)
  const dNear = haversineDistance(21.1458, 79.0882, 21.1462, 79.0890);
  assert.ok(dNear > 50 && dNear < 150, `Expected 50-150m, got ${dNear.toFixed(1)}m`);

  // 3. Sitabuldi to Dharampeth (~2km, outside 150m cluster radius)
  const dFar = haversineDistance(21.1458, 79.0882, 21.1397, 79.0696);
  assert.ok(dFar > 1500 && dFar < 2500, `Expected 1500-2500m, got ${dFar.toFixed(1)}m`);

  // 4. 14-day window boundary check
  const now = Date.now();
  const thirteenDaysAgo = new Date(now - 13 * 24 * 60 * 60 * 1000);
  const fifteenDaysAgo = new Date(now - 15 * 24 * 60 * 60 * 1000);
  const cutoff = new Date(now - 14 * 24 * 60 * 60 * 1000);
  assert.ok(thirteenDaysAgo >= cutoff, "13 days ago should be within 14-day window");
  assert.ok(fifteenDaysAgo < cutoff, "15 days ago should be outside 14-day window");

  // 5. Profanity detection & masking (English, Hindi, Marathi)
  assert.equal(containsProfanity("Ye saala road kharab hai"), true);
  assert.equal(containsProfanity("This is shit infrastructure"), true);
  assert.equal(containsProfanity("Zhavnya lok kahi karat nahi"), true);
  assert.equal(containsProfanity("Please fix the pothole near Sitabuldi"), false);

  const masked = maskProfanity("Ye saala road ban chuka hai");
  assert.ok(masked.includes("s****"), `Expected masked profanity, got: ${masked}`);
  assert.ok(!masked.includes("saala"), "Original profanity should be masked");

  // 6. 3-factor agreement unit tests (geo + time + semantic)
  const nowDate = new Date(now);
  const twoHoursEarlier = new Date(now - 2 * 60 * 60 * 1000);
  const twentyDaysEarlier = new Date(now - 20 * 24 * 60 * 60 * 1000);

  const agree = computeClusterAgreementScores({
    latA: 21.1458,
    lngA: 79.0882,
    timeA: nowDate,
    embeddingA: [0.95, 0.25, 0.1],
    latB: 21.146,
    lngB: 79.0884,
    timeB: twoHoursEarlier,
    embeddingB: [0.94, 0.27, 0.12],
    radiusMeters: 150,
    timeWindowDays: 14,
    minSemanticSimilarity: 0.87,
  });
  assert.equal(agree.grouped, true);
  assert.equal(agree.geoPass && agree.timePass && agree.semanticPass, true);

  const failSemantic = computeClusterAgreementScores({
    latA: 21.1458,
    lngA: 79.0882,
    timeA: nowDate,
    embeddingA: [1, 0, 0],
    latB: 21.1458,
    lngB: 79.0882,
    timeB: twoHoursEarlier,
    embeddingB: [0, 1, 0],
    radiusMeters: 150,
    timeWindowDays: 14,
    minSemanticSimilarity: 0.87,
  });
  assert.equal(failSemantic.grouped, false);
  assert.equal(failSemantic.geoPass, true);
  assert.equal(failSemantic.timePass, true);
  assert.equal(failSemantic.semanticPass, false);

  const failGeo = computeClusterAgreementScores({
    latA: 21.1458,
    lngA: 79.0882,
    timeA: nowDate,
    embeddingA: [1, 0, 0],
    latB: 21.1397,
    lngB: 79.0696,
    timeB: twoHoursEarlier,
    embeddingB: [1, 0, 0],
    radiusMeters: 150,
    timeWindowDays: 14,
    minSemanticSimilarity: 0.87,
  });
  assert.equal(failGeo.grouped, false);
  assert.equal(failGeo.geoPass, false);

  const failTime = computeClusterAgreementScores({
    latA: 21.1458,
    lngA: 79.0882,
    timeA: nowDate,
    embeddingA: [1, 0, 0],
    latB: 21.1458,
    lngB: 79.0882,
    timeB: twentyDaysEarlier,
    embeddingB: [1, 0, 0],
    radiusMeters: 150,
    timeWindowDays: 14,
    minSemanticSimilarity: 0.87,
  });
  assert.equal(failTime.grouped, false);
  assert.equal(failTime.timePass, false);

  console.log("✅ All geo-clustering & utility unit tests passed!");
}

runTests();
