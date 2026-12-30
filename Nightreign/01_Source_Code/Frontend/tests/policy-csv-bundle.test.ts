import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  evaluateAnswersAgainstFields,
  extractTalukaFromText,
  parseAndValidatePolicyCsvBundle,
  parseEscalationHours,
  parseStrictCsvBoolean,
  resolveEffectivePolicyRule,
  type PolicyFieldDefinition,
} from "../src/lib/policy/csv-bundle";
import { validateDynamicFieldValue } from "../src/lib/policy/validator";

const PACK_DIR = process.env.POLICY_PACK_DIR || "/Users/yash/Downloads/HackFusion_Policy_Updates";

function readBundle(versionDir: string, overrideMasterPath?: string) {
  const base = path.join(PACK_DIR, versionDir);
  return {
    versionLabel: versionDir,
    departmentDirectoryCsv: fs.readFileSync(path.join(base, "department_directory.csv"), "utf8"),
    categoryMasterCsv: fs.readFileSync(
      overrideMasterPath ?? path.join(base, "grievance_category_master.csv"),
      "utf8"
    ),
    localRulesCsv: fs.readFileSync(path.join(base, "local_rules.csv"), "utf8"),
    fieldsCsv: fs.readFileSync(path.join(base, "fields.csv"), "utf8"),
  };
}

let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`PASS: ${name}`);
}

test("parseStrictCsvBoolean accepts True/False only", () => {
  assert.equal(parseStrictCsvBoolean("True"), true);
  assert.equal(parseStrictCsvBoolean("false"), false);
  assert.equal(parseStrictCsvBoolean("  TRUE "), true);
  assert.equal(parseStrictCsvBoolean("yes"), null);
  assert.equal(parseStrictCsvBoolean("1"), null);
  assert.equal(parseStrictCsvBoolean(""), null);
});

test("parseEscalationHours validates positive supervisor|senior pairs", () => {
  assert.deepEqual(parseEscalationHours(""), {
    supervisorHours: 24,
    seniorHours: 12,
    normalized: "24|12",
    valid: true,
  });
  assert.deepEqual(parseEscalationHours("12|6"), {
    supervisorHours: 12,
    seniorHours: 6,
    normalized: "12|6",
    valid: true,
  });
  assert.equal(parseEscalationHours("0|6").valid, false);
  assert.equal(parseEscalationHours("12").valid, false);
  assert.equal(parseEscalationHours("abc|6").valid, false);
});

test("resolveEffectivePolicyRule respects local override without weakening master protections", () => {
  const depts = new Map([
    ["D001", { departmentName: "Public Works Department" }],
    ["D017", { departmentName: "District Women Support Cell" }],
    ["D021", { departmentName: "Road Inspection Cell" }],
  ]);

  const pothole = resolveEffectivePolicyRule({
    category: {
      categoryId: "C001",
      departmentId: "D021",
      departmentName: "Road Inspection Cell",
      defaultAssignee: "Road Inspection Cell - Duty Officer (Demo)",
      slaDays: 4,
      sensitive: false,
      identityHiding: false,
      autoResolutionAllowed: true,
      evidenceMode: "before_after",
      escalationHours: "12|6",
    },
    localRule: { departmentId: "D001", slaDays: 3, requireReview: false },
    departmentsById: depts,
  });
  assert.equal(pothole.departmentId, "D001");
  assert.equal(pothole.slaDays, 3);
  assert.equal(pothole.defaultAssignee, "Public Works Department - Duty Officer (Demo)");
  assert.equal(pothole.requiresHumanReview, false);
  assert.equal(pothole.matchedLocalRule, true);
  assert.equal(pothole.evidenceMode, "before_after");
  assert.equal(pothole.escalationHours, "12|6");

  const protectedCat = resolveEffectivePolicyRule({
    category: {
      categoryId: "C017",
      departmentId: "D017",
      departmentName: "District Women Support Cell",
      defaultAssignee: "District Women Support Cell - Duty Officer (Demo)",
      slaDays: 1,
      sensitive: true,
      identityHiding: true,
      autoResolutionAllowed: false,
    },
    localRule: { departmentId: "D017", slaDays: 1, requireReview: false },
    departmentsById: depts,
  });
  assert.equal(protectedCat.requiresHumanReview, true);
  assert.equal(protectedCat.identityHidden, true);
});

test("evaluateAnswersAgainstFields and validateDynamicFieldValue enforce integer range & narrowing", () => {
  const fieldMap = new Map<string, PolicyFieldDefinition>([
    [
      "affected_sites",
      {
        fieldId: "affected_sites",
        prompt: "How many sites are affected?",
        type: "integer",
        constraint: "1..100",
        min: 1,
        max: 100,
      },
    ],
    [
      "impact",
      {
        fieldId: "impact",
        prompt: "How widespread is the issue?",
        type: "enum",
        constraint: "single|street|area|district",
        options: ["single", "street", "area", "district"],
      },
    ],
  ]);

  const check = evaluateAnswersAgainstFields(
    { affected_sites: 250, impact: "district" },
    ["affected_sites", "impact"],
    fieldMap
  );
  assert.deepEqual(check.missingFields, []);
  assert.deepEqual(check.invalidFields, ["affected_sites"]);

  const checkFloat = evaluateAnswersAgainstFields(
    { affected_sites: 2.5, impact: "single" },
    ["affected_sites", "impact"],
    fieldMap
  );
  assert.deepEqual(checkFloat.invalidFields, ["affected_sites"]);

  assert.equal(
    validateDynamicFieldValue(
      {
        fieldName: "affected_sites",
        fieldLabel: "How many sites are affected?",
        fieldType: "number",
        required: true,
        validationRules: { min: 1, max: 100, integerOnly: true },
      },
      250
    ).valid,
    false
  );
  assert.equal(
    validateDynamicFieldValue(
      {
        fieldName: "affected_sites",
        fieldLabel: "How many sites are affected?",
        fieldType: "number",
        required: true,
        validationRules: { min: 1, max: 100, integerOnly: true },
      },
      "12.5"
    ).valid,
    false
  );
  assert.equal(
    validateDynamicFieldValue(
      {
        fieldName: "affected_sites",
        fieldLabel: "How many sites are affected?",
        fieldType: "number",
        required: true,
        validationRules: { min: 1, max: 100, integerOnly: true },
      },
      42
    ).valid,
    true
  );
});

test("extractTalukaFromText matches word boundaries safely", () => {
  const talukas = ["Nanded", "Bhokar", "Hadgaon", "Loha"];
  assert.equal(extractTalukaFromText("Main road, Hadgaon, Nanded", talukas), "Hadgaon");
  assert.equal(extractTalukaFromText("Near Loha market", talukas), "Loha");
  assert.equal(extractTalukaFromText("Aloha street", talukas), null);
});

if (fs.existsSync(PACK_DIR)) {
  test("Official V2, V3, V4 bundles parse cleanly with expected counts and stable payloadHash", () => {
    const v2a = parseAndValidatePolicyCsvBundle(readBundle("V2"));
    const v2b = parseAndValidatePolicyCsvBundle(readBundle("V2"));
    assert.equal(v2a.ok, true);
    assert.equal(v2b.ok, true);
    if (v2a.ok && v2b.ok) {
      assert.equal(v2a.bundle.departments.length, 28);
      assert.equal(v2a.bundle.categories.length, 40);
      assert.equal(v2a.bundle.localRules.length, 160);
      assert.equal(v2a.bundle.fieldDefinitions.length, 4);
      assert.equal(v2a.bundle.payloadHash, v2b.bundle.payloadHash);
    }

    const v3 = parseAndValidatePolicyCsvBundle(readBundle("V3"));
    assert.equal(v3.ok, true);
    if (v3.ok) {
      assert.equal(v3.bundle.categories.length, 50);
      assert.equal(v3.bundle.localRules.length, 200);
      assert.equal(v3.bundle.fieldDefinitions.length, 6);
      assert.equal(v3.bundle.hasEvidenceModeColumn, true);
    }

    const v4 = parseAndValidatePolicyCsvBundle(readBundle("V4"));
    assert.equal(v4.ok, true);
    if (v4.ok) {
      assert.equal(v4.bundle.categories.length, 60);
      assert.equal(v4.bundle.localRules.length, 240);
      assert.equal(v4.bundle.fieldDefinitions.length, 8);
      assert.equal(v4.bundle.hasEvidenceModeColumn, true);
      assert.equal(v4.bundle.hasEscalationHoursColumn, true);
    }
  });

  const invalidCases: Array<{ file: string; row: number; code: string }> = [
    { file: "duplicate_id.csv", row: 52, code: "DUPLICATE_CATEGORY_ID" },
    { file: "unknown_department.csv", row: 9, code: "UNKNOWN_DEPARTMENT" },
    { file: "unknown_field.csv", row: 8, code: "UNKNOWN_REQUIRED_FIELD" },
    { file: "unsafe_closure.csv", row: 18, code: "UNSAFE_AUTO_RESOLUTION" },
  ];

  for (const tc of invalidCases) {
    test(`invalid_V3/${tc.file} rejected atomically at row ${tc.row} (${tc.code})`, () => {
      const res = parseAndValidatePolicyCsvBundle(
        readBundle("V3", path.join(PACK_DIR, "invalid_V3", tc.file))
      );
      assert.equal(res.ok, false);
      if (!res.ok) {
        const hit = res.errors.find((e) => e.row === tc.row && e.code === tc.code);
        assert.ok(
          hit,
          `Expected error (${tc.code} at row ${tc.row}), got: ${JSON.stringify(res.errors)}`
        );
      }
    });
  }
} else {
  console.log("SKIP: HackFusion_Policy_Updates folder not present.");
}

console.log(`\nALL ${passed} policy CSV bundle tests PASSED.`);
