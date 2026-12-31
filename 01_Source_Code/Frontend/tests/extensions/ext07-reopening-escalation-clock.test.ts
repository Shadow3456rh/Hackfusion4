import assert from "node:assert/strict";
import { prisma } from "../../src/lib/db/prisma";
import {
  advanceClockMs,
  getEffectiveNow,
  resetClock,
} from "../../src/lib/clock/sim-clock";
import { escalateGrievanceOnce } from "../../src/lib/escalation/engine";

const PREFIX = `EXT07-TEST-${Date.now()}`;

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
  const createdIds: string[] = [];
  const originalOffset = await prisma.clockState.findUnique({ where: { id: "default" } });
  let failed = 0;

  try {
    let eff = new Date();

    const ok1 = await runCase("EXT07-01", async () => {
      const osBefore = Date.now();
      await resetClock();
      const adv = await advanceClockMs(48 * 3_600_000);
      assert.equal(adv.simulated, true);
      eff = await getEffectiveNow(true);
      const osDelta = Math.abs(Date.now() - osBefore);
      assert.ok(eff.getTime() >= osBefore + 47.9 * 3_600_000);
      assert.ok(osDelta < 5_000);
      return `Simulated clock advanced +48h (simulated=true); OS clock delta=${osDelta}ms (<5000ms).`;
    });
    if (!ok1) failed++;

    const rep = await prisma.report.create({
      data: {
        trackingRef: `${PREFIX}-ESC`,
        originalText: "Synthetic overdue escalation fixture",
        structuredDescription: "Synthetic overdue escalation fixture",
        category: "Water Supply",
        categoryId: "C001",
        departmentId: "D001",
        locationText: `${PREFIX} Ward`,
        severity: 4,
        status: "IN_PROGRESS",
        slaDueAt: new Date(eff.getTime() - 2 * 3_600_000),
        escalationLevel: 1,
        isDemoFixture: true,
      },
    });
    createdIds.push(rep.id);

    const ok2 = await runCase("EXT07-02", async () => {
      const e1 = await escalateGrievanceOnce({
        reportId: rep.id,
        triggerType: "MISSED_DEADLINE",
        triggerKey: `${PREFIX}:dead:1`,
        reason: "SLA missed level 1",
        nextDeadlineHours: 24,
        now: eff,
      });
      const e1Dup = await escalateGrievanceOnce({
        reportId: rep.id,
        triggerType: "MISSED_DEADLINE",
        triggerKey: `${PREFIX}:dead:1`,
        reason: "Duplicate retry trigger",
        now: eff,
      });
      assert.equal(e1.escalated, true);
      assert.equal(e1Dup.escalated, false);
      assert.equal(e1Dup.duplicate, true);
      return "First MISSED_DEADLINE trigger escalated L1->L2; repeated identical triggerKey rejected (duplicate=true).";
    });
    if (!ok2) failed++;

    const ok3 = await runCase("EXT07-03", async () => {
      const stale = await escalateGrievanceOnce({
        reportId: rep.id,
        triggerType: "MISSED_DEADLINE",
        triggerKey: `${PREFIX}:dead:stale`,
        reason: "Stale trigger on future deadline",
        now: eff,
      });
      assert.equal(stale.escalated, false);
      return `Premature MISSED_DEADLINE on extended future slaDueAt ignored (escalated=false, reason=${stale.reason || "stale guard"}).`;
    });
    if (!ok3) failed++;

    const ok4 = await runCase("EXT07-04", async () => {
      await escalateGrievanceOnce({ reportId: rep.id, triggerType: "DISPUTE", triggerKey: `${PREFIX}:disp:1`, reason: "Citizen dispute #1", now: eff });
      await escalateGrievanceOnce({ reportId: rep.id, triggerType: "DISPUTE", triggerKey: `${PREFIX}:disp:2`, reason: "Citizen dispute #2", now: eff });
      const capped = await escalateGrievanceOnce({ reportId: rep.id, triggerType: "DISPUTE", triggerKey: `${PREFIX}:disp:3`, reason: "Overflow attempt", now: eff });
      assert.equal(capped.escalated, false);
      const finalRep = await prisma.report.findUnique({ where: { id: rep.id } });
      assert.equal(finalRep?.escalationLevel, 4);
      assert.equal(finalRep?.humanInterventionRequired, true);
      return "Escalated L2->L3->L4 (humanInterventionRequired=true); 5th overflow trigger capped safely (escalated=false).";
    });
    if (!ok4) failed++;
  } finally {
    if (createdIds.length > 0) {
      await prisma.report.deleteMany({ where: { id: { in: createdIds } } });
    }
    if (originalOffset) {
      await prisma.clockState.update({
        where: { id: "default" },
        data: { offsetMs: originalOffset.offsetMs },
      });
    } else {
      await resetClock();
    }
    await prisma.$disconnect();
  }

  if (failed > 0) process.exit(1);
}

main().catch(async (err) => {
  console.error("EXT07 FAILED:", err);
  await prisma.$disconnect();
  process.exit(1);
});
