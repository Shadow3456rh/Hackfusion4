import assert from "node:assert/strict";
import {
  parseCsvBoolean,
  parseCsvFile,
  resolveDataCsvPath,
} from "../src/lib/csv/parseCsv";
import { parseTalukasFromDepartments } from "../src/lib/catalog/categories";
import {
  evaluatePolicyGate,
  maskIdentityValue,
} from "../src/lib/grievances/policy";
import {
  StatusTransitionError,
  validateStatusTransition,
} from "../src/lib/grievances/status-transition";
import { createExtractionSchema } from "../src/lib/ai/schemas";

function runTests() {
  console.log("Running CSV catalog, policy gate & status transition tests...");

  // 1. Resolve & parse the 3 CSVs generically
  const deptCsv = resolveDataCsvPath({
    envVar: "DEPARTMENT_DIRECTORY_CSV",
    basePrefix: "department_directory",
  });
  const catCsv = resolveDataCsvPath({
    envVar: "CATEGORY_MASTER_CSV",
    basePrefix: "grievance_category_master",
  });
  const histCsv = resolveDataCsvPath({
    envVar: "GRIEVANCE_HISTORY_CSV",
    basePrefix: "mock_grievance_history",
  });

  const depts = parseCsvFile(deptCsv);
  const cats = parseCsvFile(catCsv);
  const hist = parseCsvFile(histCsv);

  assert.equal(depts.length, 20, `Expected 20 departments, got ${depts.length}`);
  assert.equal(cats.length, 30, `Expected 30 categories, got ${cats.length}`);
  assert.equal(hist.length, 800, `Expected 800 history rows, got ${hist.length}`);

  // Verify BOM was stripped cleanly
  assert.ok("department_id" in depts[0], "department_id header should exist without BOM");
  assert.ok("category_id" in cats[0], "category_id header should exist without BOM");
  assert.ok("grievance_id" in hist[0], "grievance_id header should exist without BOM");

  // 2. Taluka extraction from jurisdiction_mapping
  const talukas = parseTalukasFromDepartments(
    depts.map((d) => ({ jurisdiction_mapping: d.jurisdiction_mapping }))
  );
  assert.equal(talukas.length, 16, `Expected 16 talukas, got ${talukas.length}`);
  assert.ok(talukas.includes("Nanded"));
  assert.ok(talukas.includes("Kinwat"));

  // 3. Policy gate determinism
  const sensitiveCat = cats.find((c) => parseCsvBoolean(c.sensitive));
  assert.ok(sensitiveCat, "Expected at least one sensitive category in CSV");
  const sensitiveDecision = evaluatePolicyGate({
    category: {
      category_id: sensitiveCat.category_id,
      sensitive: true,
      auto_resolution_allowed: parseCsvBoolean(sensitiveCat.auto_resolution_allowed),
      policy_note: sensitiveCat.policy_note,
      sla_days: Number(sensitiveCat.sla_days),
      identity_hiding: parseCsvBoolean(sensitiveCat.identity_hiding),
    },
    confidence: 0.99,
  });
  assert.equal(sensitiveDecision.policyDecision, "HUMAN_REVIEW");

  const normalCat = cats.find(
    (c) => !parseCsvBoolean(c.sensitive) && parseCsvBoolean(c.auto_resolution_allowed)
  );
  assert.ok(normalCat, "Expected a non-sensitive auto-resolvable category");
  const lowConfDecision = evaluatePolicyGate({
    category: {
      category_id: normalCat.category_id,
      sensitive: false,
      auto_resolution_allowed: true,
      policy_note: normalCat.policy_note,
      sla_days: Number(normalCat.sla_days),
      identity_hiding: false,
    },
    confidence: 0.4,
  });
  assert.equal(lowConfDecision.policyDecision, "HUMAN_REVIEW");

  const highConfDecision = evaluatePolicyGate({
    category: {
      category_id: normalCat.category_id,
      sensitive: false,
      auto_resolution_allowed: true,
      policy_note: normalCat.policy_note,
      sla_days: Number(normalCat.sla_days),
      identity_hiding: false,
    },
    confidence: 0.95,
  });
  assert.equal(highConfDecision.policyDecision, "AUTO_RESOLVE");

  // 4. Status-transition guardrails
  assert.throws(
    () =>
      validateStatusTransition({
        actor: "AI_SYSTEM",
        targetStatus: "RESOLVED",
        categorySensitive: true,
      }),
    StatusTransitionError
  );
  assert.throws(
    () =>
      validateStatusTransition({
        actor: "AI_SYSTEM",
        targetStatus: "CLOSED",
        categorySensitive: true,
      }),
    StatusTransitionError
  );
  assert.throws(
    () =>
      validateStatusTransition({
        actor: "HUMAN_OFFICER",
        targetStatus: "REJECTED",
        categorySensitive: false,
      }),
    StatusTransitionError
  );
  assert.equal(
    validateStatusTransition({
      actor: "HUMAN_OFFICER",
      targetStatus: "RESOLVED",
      categorySensitive: true,
    }),
    "RESOLVED"
  );
  assert.equal(
    validateStatusTransition({
      actor: "AI_SYSTEM",
      targetStatus: "UNDER_REVIEW",
      categorySensitive: true,
    }),
    "UNDER_REVIEW"
  );
  assert.equal(
    validateStatusTransition({
      actor: "HUMAN_OFFICER",
      targetStatus: "REOPENED",
      categorySensitive: false,
    }),
    "REOPENED"
  );

  // 5. Identity masking
  assert.equal(maskIdentityValue("9876543210", "phone"), "******10");
  assert.equal(maskIdentityValue("citizen@example.com", "email"), "c***@example.com");

  // 6. Dynamic Zod extraction schema
  const schema = createExtractionSchema(
    cats.map((c) => c.category_id),
    Array.from(new Set(cats.map((c) => c.category)))
  );
  const parsed = schema.parse({
    categoryId: cats[0].category_id,
    category: cats[0].category,
    structuredDescription: "Test civic description",
  });
  assert.equal(parsed.categoryId, cats[0].category_id);
  assert.equal(parsed.category, cats[0].category);

  console.log("✅ All CSV catalog, policy gate & status transition tests passed!");
}

runTests();
