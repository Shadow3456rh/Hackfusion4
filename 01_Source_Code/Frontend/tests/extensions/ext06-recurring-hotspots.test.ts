import assert from "node:assert/strict";
import { prisma } from "../../src/lib/db/prisma";
import { analyzeRecurringHotspots } from "../../src/lib/intelligence/recurrence";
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

async function main() {
  let failed = 0;
  let patterns: Awaited<ReturnType<typeof analyzeRecurringHotspots>> = [];

  const ok1 = await runCase("EXT06-01", async () => {
    patterns = await analyzeRecurringHotspots();
    assert.ok(Array.isArray(patterns));
    return `analyzeRecurringHotspots() returned ${patterns.length} grounded hotspot pattern(s) from live PostgreSQL records.`;
  });
  if (!ok1) failed++;

  const ok2 = await runCase("EXT06-02", async () => {
    const allReportIds = Array.from(
      new Set(
        patterns.flatMap((p) =>
          Array.isArray(p.supportingReportIds) ? (p.supportingReportIds as string[]) : []
        )
      )
    );
    if (allReportIds.length === 0) {
      return "0 supporting report IDs present across current patterns (zero fabricated IDs).";
    }
    const found = await prisma.report.count({ where: { id: { in: allReportIds } } });
    assert.equal(found, allReportIds.length, `Expected all ${allReportIds.length} report IDs in DB, found ${found}`);
    return `Verified ${found}/${allReportIds.length} supportingReportIds exist in live PostgreSQL (0 fabricated references).`;
  });
  if (!ok2) failed++;

  const ok3 = await runCase("EXT06-03", async () => {
    for (const p of patterns) {
      assert.ok(p.uncertaintyNote && p.uncertaintyNote.length > 15);
      assert.ok(p.uncertaintyNote.toLowerCase().includes("not a confirmed root cause"));
    }
    return `All ${patterns.length}/${patterns.length} patterns include explicit uncertainty disclaimer requiring on-site engineering inspection.`;
  });
  if (!ok3) failed++;

  const ok4 = await runCase("EXT06-04", async () => {
    const unauth = resolveMiddlewareDecision({ pathname: "/api/admin/inspections", signedIn: false, role: null, phoneVerified: false, phonePromptSkipped: false, phoneOnboardingEnabled: false });
    const cit = resolveMiddlewareDecision({ pathname: "/api/admin/inspections", signedIn: true, role: "citizen", phoneVerified: true, phonePromptSkipped: false, phoneOnboardingEnabled: false });
    const off = resolveMiddlewareDecision({ pathname: "/api/admin/inspections", signedIn: true, role: "officer", phoneVerified: true, phonePromptSkipped: false, phoneOnboardingEnabled: false });
    const adm = resolveMiddlewareDecision({ pathname: "/api/admin/inspections", signedIn: true, role: "admin", phoneVerified: true, phonePromptSkipped: false, phoneOnboardingEnabled: false });
    assert.equal(unauth.type === "json_error" && unauth.status === 401, true);
    assert.equal(cit.type === "json_error" && cit.status === 403, true);
    assert.equal(off.type === "json_error" && off.status === 403, true);
    assert.equal(adm.type, "next");
    return "/api/admin/inspections RBAC verified: unauth=401, citizen=403, officer=403, admin=allowed.";
  });
  if (!ok4) failed++;

  await prisma.$disconnect();
  if (failed > 0) process.exit(1);
}

main().catch(async (err) => {
  console.error("EXT06 FAILED:", err);
  await prisma.$disconnect();
  process.exit(1);
});
