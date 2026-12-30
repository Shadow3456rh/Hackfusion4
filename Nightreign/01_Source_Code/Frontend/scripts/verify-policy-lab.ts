import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  evaluateAnswersAgainstFields,
  parseAndValidatePolicyCsvBundle,
  parseCsvWithRows,
  parseEscalationHours,
  resolveEffectivePolicyRule,
} from "../src/lib/policy/csv-bundle";

const PACK_DIR = process.env.POLICY_PACK_DIR || "/Users/yash/Downloads/HackFusion_Policy_Updates";
const DEMO_DATE_MS = Date.parse("2026-12-29T00:00:00.000Z");
const DAY_MS = 24 * 60 * 60 * 1000;

if (!fs.existsSync(PACK_DIR)) {
  console.error(`Pack directory not found: ${PACK_DIR}`);
  process.exit(1);
}

let grandTotal = 0;

for (const version of ["V2", "V3", "V4"] as const) {
  const dir = path.join(PACK_DIR, version);
  const parsed = parseAndValidatePolicyCsvBundle({
    versionLabel: version,
    departmentDirectoryCsv: fs.readFileSync(path.join(dir, "department_directory.csv"), "utf8"),
    categoryMasterCsv: fs.readFileSync(path.join(dir, "grievance_category_master.csv"), "utf8"),
    localRulesCsv: fs.readFileSync(path.join(dir, "local_rules.csv"), "utf8"),
    fieldsCsv: fs.readFileSync(path.join(dir, "fields.csv"), "utf8"),
  });

  assert.equal(parsed.ok, true, `${version} bundle failed validation`);
  if (!parsed.ok) continue;

  const { bundle } = parsed;
  const deptsById = new Map(
    bundle.departments.map((d) => [d.departmentId, { departmentName: d.departmentName }])
  );
  const catsById = new Map(bundle.categories.map((c) => [c.categoryId, c]));
  const localByKey = new Map(
    bundle.localRules.map((lr) => [`${lr.categoryId}::${lr.taluka.toLowerCase()}`, lr])
  );
  const fieldMap = new Map(bundle.fieldDefinitions.map((f) => [f.fieldId, f]));

  const casesTable = parseCsvWithRows(
    fs.readFileSync(path.join(dir, "policy_cases.csv"), "utf8")
  );

  let localMatches = 0;
  let reviewRequired = 0;
  let identityMasked = 0;
  let overdueCount = 0;
  let missingFieldCases = 0;
  let invalidFieldCases = 0;
  const evidenceModes = new Map<string, number>();
  const escalationWindows = new Map<string, number>();

  for (const { rowNumber, data } of casesTable.rows) {
    const cat = catsById.get(data.category_id);
    assert.ok(cat, `${version} policy_cases row ${rowNumber}: unknown category ${data.category_id}`);

    const localRule =
      localByKey.get(`${data.category_id}::${(data.taluka || "").toLowerCase()}`) ?? null;
    const eff = resolveEffectivePolicyRule({
      category: cat,
      localRule,
      departmentsById: deptsById,
    });

    assert.ok(eff.departmentId && deptsById.has(eff.departmentId), `${version} invalid effective dept`);
    assert.ok(eff.slaDays >= 1, `${version} nonpositive effective slaDays`);

    const submittedMs = Date.parse(`${data.submitted_on}T00:00:00.000Z`);
    assert.ok(Number.isFinite(submittedMs), `${version} row ${rowNumber} invalid submitted_on`);
    const dueMs = submittedMs + eff.slaDays * DAY_MS;
    if (dueMs < DEMO_DATE_MS) overdueCount++;

    if (eff.matchedLocalRule) localMatches++;
    if (eff.requiresHumanReview) reviewRequired++;
    if (eff.identityHidden) identityMasked++;

    evidenceModes.set(eff.evidenceMode, (evidenceModes.get(eff.evidenceMode) ?? 0) + 1);
    const esc = parseEscalationHours(eff.escalationHours);
    assert.equal(esc.valid, true, `${version} invalid escalation_hours ${eff.escalationHours}`);
    escalationWindows.set(esc.normalized, (escalationWindows.get(esc.normalized) ?? 0) + 1);

    const answers = JSON.parse(data.answers_json || "{}") as Record<string, unknown>;
    const ansCheck = evaluateAnswersAgainstFields(
      answers,
      cat.requiredFields ?? [],
      fieldMap
    );
    if (ansCheck.missingFields.length > 0) missingFieldCases++;
    if (ansCheck.invalidFields.length > 0) invalidFieldCases++;
  }

  grandTotal += casesTable.rows.length;
  console.log(
    `\n=== ${version} Batch Check (${casesTable.rows.length} cases, read-only) ===\n` +
      `  depts=${bundle.departments.length} cats=${bundle.categories.length} localRules=${bundle.localRules.length} fields=${bundle.fieldDefinitions.length}\n` +
      `  localRuleMatches=${localMatches} reviewRequired=${reviewRequired} identityMasked=${identityMasked} overdueVsDemoDate=${overdueCount}\n` +
      `  missingFieldCases=${missingFieldCases} invalidFieldCases=${invalidFieldCases}\n` +
      `  evidenceModes=${JSON.stringify(Object.fromEntries(evidenceModes))}\n` +
      `  escalationWindows=${JSON.stringify(Object.fromEntries(escalationWindows))}`
  );
}

console.log(`\nDONE: ${grandTotal} policy_cases.csv rows verified cleanly (0 DB mutations).`);
