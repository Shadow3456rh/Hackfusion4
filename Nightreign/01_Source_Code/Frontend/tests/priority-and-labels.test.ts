import assert from "node:assert/strict";
import {
  compareIncidentPriority,
  computeIncidentPriority,
  PRIORITY_FORMULA_TOOLTIP,
} from "../src/lib/grievances/priority";

function runTests() {
  console.log("Running Priority Score & Tiebreaker verification...");

  const highSeveritySingle = {
    id: "inc-high-single",
    maxSeverity: 5,
    reportCount: 1,
    hasEscalation: true,
    reports: [
      {
        severity: 5,
        safetyRisk: true,
        escalationFlag: true,
        emotionIntensity: "high",
        urgencyReason: "Exposed high-voltage transformer near school",
        locationText: "Main Road Junction near School",
      },
    ],
  };

  const lowSeverityClusterOf10 = {
    id: "inc-low-10",
    maxSeverity: 1,
    reportCount: 10,
    hasEscalation: false,
    reports: Array.from({ length: 10 }, (_, idx) => ({
      severity: 1,
      safetyRisk: false,
      escalationFlag: false,
      emotionIntensity: "low",
      urgencyReason: null,
      locationText: `Lane ${idx + 1}`,
    })),
  };

  const highScore = computeIncidentPriority(highSeveritySingle);
  const lowClusterScore = computeIncidentPriority(lowSeverityClusterOf10);

  assert.ok(
    highScore.score > lowClusterScore.score,
    `Expected high-severity single (${highScore.score}) > low-severity cluster of 10 (${lowClusterScore.score})`
  );

  const ranked = [lowSeverityClusterOf10, highSeveritySingle].sort(
    compareIncidentPriority
  );
  assert.equal(ranked[0].id, "inc-high-single");
  assert.equal(ranked[1].id, "inc-low-10");

  // Verify reportCount works ONLY as a tiebreaker when severity x urgency x populationFactor tie
  const tieA = {
    id: "tie-1",
    maxSeverity: 3,
    reportCount: 1,
    hasEscalation: false,
    reports: [{ severity: 3, locationText: "Lane 1" }],
  };
  const tieB = {
    id: "tie-5",
    maxSeverity: 3,
    reportCount: 5,
    hasEscalation: false,
    reports: Array.from({ length: 5 }, () => ({ severity: 3, locationText: "Lane 1" })),
  };
  assert.equal(
    computeIncidentPriority(tieA).score,
    computeIncidentPriority(tieB).score
  );
  const tieRanked = [tieA, tieB].sort(compareIncidentPriority);
  assert.equal(tieRanked[0].id, "tie-5", "Report count must break ties cleanly");

  console.log("\n=== VERIFY 2: High-Severity Single vs Low-Severity Cluster of 10 ===");
  console.log(
    JSON.stringify(
      {
        rankingOrder: ranked.map((r) => r.id),
        highSeveritySingle: {
          id: highSeveritySingle.id,
          reportCount: 1,
          ...highScore,
        },
        lowSeverityClusterOf10: {
          id: lowSeverityClusterOf10.id,
          reportCount: 10,
          ...lowClusterScore,
        },
      },
      null,
      2
    )
  );

  console.log("\n=== VERIFY 3: Formula & UI Tooltip Text ===");
  console.log(PRIORITY_FORMULA_TOOLTIP);
  console.log("\n✅ Priority Score & Tiebreaker verification passed!");
}

runTests();
