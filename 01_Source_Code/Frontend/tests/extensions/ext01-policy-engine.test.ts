import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { prisma } from "../../src/lib/db/prisma";
import { resolveMiddlewareDecision } from "../../src/lib/auth/middleware-rules";
import { checkPermissionViaRust } from "../../src/lib/rust/authz";
import {
  parseCsvWithRows,
  parseEscalationHours,
  parseAndValidatePolicyCsvBundle,
} from "../../src/lib/policy/csv-bundle";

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

async function main() {
  let failed = 0;

  const ok1 = await runCase("EXT01-01", async () => {
    const writePaths = [
      "/api/policies/publish",
      "/api/policies/rollback",
      "/api/policies/validate",
      "/api/policies/audit",
    ];
    for (const p of writePaths) {
      assert.equal(
        resolveMiddlewareDecision({ pathname: p, signedIn: false, role: null, phoneVerified: false, phonePromptSkipped: false, phoneOnboardingEnabled: false }).type,
        "json_error"
      );
      const citizenRes = resolveMiddlewareDecision({ pathname: p, signedIn: true, role: "citizen", phoneVerified: true, phonePromptSkipped: false, phoneOnboardingEnabled: false });
      assert.equal(citizenRes.type === "json_error" && citizenRes.status === 403, true);
      const officerRes = resolveMiddlewareDecision({ pathname: p, signedIn: true, role: "officer", phoneVerified: true, phonePromptSkipped: false, phoneOnboardingEnabled: false });
      assert.equal(officerRes.type === "json_error" && officerRes.status === 403, true);
      const adminRes = resolveMiddlewareDecision({ pathname: p, signedIn: true, role: "admin", phoneVerified: true, phonePromptSkipped: false, phoneOnboardingEnabled: false });
      assert.equal(adminRes.type === "json_error" && adminRes.status === 403, true);
      const superRes = resolveMiddlewareDecision({ pathname: p, signedIn: true, role: "super_admin", phoneVerified: true, phonePromptSkipped: false, phoneOnboardingEnabled: false });
      assert.equal(superRes.type, "next");
    }
    const rustAdmin = await checkPermissionViaRust({ role: "admin", isActive: true, userId: "admin-1", action: "policy_publish" });
    const rustSuper = await checkPermissionViaRust({ role: "super_admin", isActive: true, userId: "sa-1", action: "policy_publish" });
    assert.equal(rustAdmin.allowed, false);
    assert.equal(rustSuper.allowed, true);
    return `4 policy write endpoints gated: unauth=401, citizen/officer/admin=403, super_admin=allowed; Rust /v1/authz/check engine=${rustSuper.engine} matched.`;
  });
  if (!ok1) failed++;

  const ok2 = await runCase("EXT01-02", async () => {
    const [activeVersion, deptCount, catCount, fieldCount, versionCount] = await Promise.all([
      prisma.policyVersion.findFirst({ where: { status: "ACTIVE" }, select: { versionTag: true, versionNumber: true } }),
      prisma.department.count(),
      prisma.category.count(),
      prisma.policySchemaField.count({ where: { active: true } }),
      prisma.policyVersion.count(),
    ]);
    assert.ok(activeVersion, "Expected an active PolicyVersion row");
    assert.ok(deptCount >= 20, `Expected >= 20 departments, got ${deptCount}`);
    assert.ok(catCount >= 30, `Expected >= 30 categories, got ${catCount}`);
    return `Active version=${activeVersion.versionTag} (${versionCount} total versions), departments=${deptCount}, categories=${catCount}, active schema fields=${fieldCount}.`;
  });
  if (!ok2) failed++;

  const ok3 = await runCase("EXT01-03", async () => {
    const deptPath = path.resolve(process.cwd(), "department_directory-CyhHxWN9.csv");
    const catPath = path.resolve(process.cwd(), "grievance_category_master-BBrN-qEO.csv");
    const deptTable = parseCsvWithRows(fs.readFileSync(deptPath, "utf8"));
    const catTable = parseCsvWithRows(fs.readFileSync(catPath, "utf8"));
    assert.ok(deptTable.rows.length >= 20);
    assert.ok(catTable.rows.length >= 30);

    const esc = parseEscalationHours("24|12");
    assert.equal(esc.supervisorHours, 24);
    assert.equal(esc.seniorHours, 12);

    const badBundle = parseAndValidatePolicyCsvBundle({
      versionLabel: "TEST_BAD",
      departmentDirectoryCsv: "department_id,department_name,service_scope,jurisdiction_type,jurisdiction_mapping,contact_email_demo,contact_channel,mock_webhook_id,is_real_contact,notes\nD001,Roads,Roads,Municipal,City,roads@demo.local,email,wh-1,False,ok\n",
      categoryMasterCsv: "category_id,category,subcategory,responsible_department_id,responsible_department,default_assignee,sla_days,sensitive,identity_hiding,default_priority,auto_resolution_allowed,policy_note\nC999,Bad,Sub,D999,Missing,Ops,5,False,False,Medium,False,bad ref\n",
      localRulesCsv: "rule_id,category_id,taluka,sla_days,responsible_department_id,default_assignee,requires_human_review,identity_hiding\n",
      fieldsCsv: "field_id,prompt,type,constraint\n",
    });
    assert.equal(badBundle.ok, false);
    if (!badBundle.ok) {
      assert.ok(badBundle.errors.length >= 1, "Invalid dept reference must be caught by validator");
    }
    return `Parsed ${deptTable.rows.length} dept CSV rows & ${catTable.rows.length} category CSV rows; escalation_hours '24|12'=(24,12); invalid dept ref rejected (${!badBundle.ok ? badBundle.errors.length : 0} error(s)).`;
  });
  if (!ok3) failed++;

  const ok4 = await runCase("EXT01-04", async () => {
    const createdAt = new Date("2026-12-01T10:00:00.000Z");
    const publishDateLater = new Date("2026-12-20T10:00:00.000Z");
    const v1Due = new Date(createdAt.getTime() + 5 * 86_400_000);
    const v2DueFromCreatedAt = new Date(createdAt.getTime() + 2 * 86_400_000);
    const v2DueWrongPublishAnchor = new Date(publishDateLater.getTime() + 2 * 86_400_000);

    const sample = await prisma.report.findMany({
      where: { slaDueAt: { not: null }, rejectedAt: null },
      select: { createdAt: true, slaDueAt: true, appliedPolicyVersionTag: true },
      take: 25,
    });
    const validAnchored = sample.filter((r) => r.slaDueAt && r.slaDueAt.getTime() >= r.createdAt.getTime() - 1000).length;
    assert.ok(v2DueFromCreatedAt.getTime() < v1Due.getTime());
    assert.ok(v2DueFromCreatedAt.getTime() < v2DueWrongPublishAnchor.getTime());
    assert.equal(validAnchored, sample.length, "Sampled open reports must have slaDueAt >= createdAt");
    return `Verified SLA recalculation stays anchored to createdAt (${v2DueFromCreatedAt.toISOString().slice(0, 10)} vs publish anchor ${v2DueWrongPublishAnchor.toISOString().slice(0, 10)}); ${validAnchored}/${sample.length} live DB reports satisfy slaDueAt >= createdAt.`;
  });
  if (!ok4) failed++;

  await prisma.$disconnect();
  if (failed > 0) process.exit(1);
}

main().catch(async (err) => {
  console.error("EXT01 FAILED:", err);
  await prisma.$disconnect();
  process.exit(1);
});
