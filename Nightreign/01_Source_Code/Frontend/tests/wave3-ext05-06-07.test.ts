import assert from "node:assert/strict";
import { prisma } from "../src/lib/db/prisma";
import {
  advanceClockMs,
  getEffectiveNow,
  resetClock,
} from "../src/lib/clock/sim-clock";
import {
  cancelPendingRemindersForReport,
  scheduleAndProcessReminders,
} from "../src/lib/reminders/silent-citizen";
import { analyzeRecurringHotspots } from "../src/lib/intelligence/recurrence";
import { escalateGrievanceOnce } from "../src/lib/escalation/engine";

const PREFIX = `W3-TEST-${Date.now()}`;

async function main() {
  const createdReportIds: string[] = [];
  const createdPatternIds: string[] = [];
  const originalOffset = await prisma.clockState.findUnique({ where: { id: "default" } });

  try {
    // ── Extension 07a: Simulated clock advances without modifying OS clock ──
    const osBefore = Date.now();
    await resetClock();
    const adv = await advanceClockMs(48 * 3_600_000);
    assert.equal(adv.simulated, true);
    const eff = await getEffectiveNow(true);
    assert.ok(eff.getTime() >= osBefore + 47.9 * 3_600_000);
    assert.ok(Math.abs(Date.now() - osBefore) < 5_000, "OS clock must never change");
    console.log("PASS: Ext 07a — Simulated clock advances cleanly without altering OS clock");

    // Seed synthetic urgent silent report (awaiting citizen 60h ago)
    const sixtyHoursAgo = new Date(eff.getTime() - 60 * 3_600_000);
    const silentRep = await prisma.report.create({
      data: {
        trackingRef: `${PREFIX}-SILENT`,
        idempotencyKey: `${PREFIX}-IDEM-KEY-1`,
        originalText: "Broken electrical pole sparking near school",
        structuredDescription: "Broken electrical pole sparking near school",
        category: "Electricity",
        categoryId: "C001",
        departmentId: "D001",
        locationText: `${PREFIX} Square`,
        severity: 5,
        safetyRisk: true,
        status: "IN_PROGRESS",
        awaitingCitizenSince: sixtyHoursAgo,
        slaDueAt: new Date(eff.getTime() - 2 * 3_600_000), // already overdue by 2h
        escalationLevel: 1,
        isDemoFixture: true,
      },
    });
    createdReportIds.push(silentRep.id);

    // ── Extension 05a: DB-level idempotencyKey uniqueness ──
    let dupRejected = false;
    try {
      await prisma.report.create({
        data: {
          trackingRef: `${PREFIX}-SILENT-DUP`,
          idempotencyKey: `${PREFIX}-IDEM-KEY-1`,
          originalText: "Duplicate retry",
          structuredDescription: "Duplicate retry",
          category: "Electricity",
          severity: 3,
          status: "RECEIVED",
        },
      });
    } catch {
      dupRejected = true;
    }
    assert.equal(dupRejected, true, "Duplicate idempotencyKey must be rejected by DB unique constraint");
    console.log("PASS: Ext 05a — Unique idempotencyKey prevents duplicate report creation");

    // ── Extension 05b: Silent citizen reminders & urgent routing (never closes!) ──
    const rem1 = await scheduleAndProcessReminders(eff);
    assert.ok(rem1.remindersSent >= 1);
    const rem2 = await scheduleAndProcessReminders(eff);
    const remCount = await prisma.citizenReminder.count({ where: { reportId: silentRep.id } });
    assert.equal(remCount, 1, "Duplicate reminder must be prevented (60h => only 24h reminder)");
    assert.equal(rem2.remindersSent, 0);

    const silentAfter = await prisma.report.findUnique({ where: { id: silentRep.id } });
    assert.ok(silentAfter);
    assert.equal(silentAfter.status, "UNDER_REVIEW", "Urgent silent case must route to HUMAN_REVIEW");
    assert.notEqual(silentAfter.status, "RESOLVED");
    assert.notEqual(silentAfter.status, "CLOSED");

    await cancelPendingRemindersForReport(silentRep.id, eff);
    const cleared = await prisma.report.findUnique({ where: { id: silentRep.id } });
    assert.equal(cleared?.awaitingCitizenSince, null);
    console.log("PASS: Ext 05b — Silent reminders idempotent, urgent routed to review, never auto-closed");

    // ── Extension 07b: Exactly-once Escalation Ladder (L1 -> L2 -> L3 -> L4 Human Intervention) ──
    const e1 = await escalateGrievanceOnce({
      reportId: silentRep.id,
      triggerType: "MISSED_DEADLINE",
      triggerKey: `${PREFIX}:dead:1`,
      reason: "SLA missed level 1",
      nextDeadlineHours: 24,
      now: eff,
    });
    assert.equal(e1.escalated, true);
    const e1Dup = await escalateGrievanceOnce({
      reportId: silentRep.id,
      triggerType: "MISSED_DEADLINE",
      triggerKey: `${PREFIX}:dead:1`,
      reason: "Duplicate worker trigger",
      now: eff,
    });
    assert.equal(e1Dup.escalated, false);
    assert.equal(e1Dup.duplicate, true);

    // Stale future deadline trigger must be ignored
    const stale = await escalateGrievanceOnce({
      reportId: silentRep.id,
      triggerType: "MISSED_DEADLINE",
      triggerKey: `${PREFIX}:dead:stale`,
      reason: "Stale trigger on future deadline",
      now: eff,
    });
    assert.equal(stale.escalated, false);

    // Advance via disputes to L3 then L4 (Final Stage: Human Intervention Required)
    await escalateGrievanceOnce({
      reportId: silentRep.id,
      triggerType: "DISPUTE",
      triggerKey: `${PREFIX}:disp:1`,
      reason: "Dispute #1",
      now: eff,
    });
    await escalateGrievanceOnce({
      reportId: silentRep.id,
      triggerType: "DISPUTE",
      triggerKey: `${PREFIX}:disp:2`,
      reason: "Dispute #2",
      now: eff,
    });
    const capped = await escalateGrievanceOnce({
      reportId: silentRep.id,
      triggerType: "DISPUTE",
      triggerKey: `${PREFIX}:disp:3`,
      reason: "Should stop at Level 4",
      now: eff,
    });
    assert.equal(capped.escalated, false);
    const finalRep = await prisma.report.findUnique({ where: { id: silentRep.id } });
    assert.equal(finalRep?.escalationLevel, 4);
    assert.equal(finalRep?.humanInterventionRequired, true);
    console.log("PASS: Ext 07b — Exactly-once 4-level ladder, stale guard, infinite escalation stopped");

    // ── Extension 06: Recurrence Intelligence uses real DB records only ──
    const patterns = await analyzeRecurringHotspots();
    assert.ok(Array.isArray(patterns));
    for (const p of patterns) {
      assert.ok(p.uncertaintyNote.length > 10, "Must communicate uncertainty");
      if (p.patternKey.includes(PREFIX.toLowerCase().slice(0, 12))) {
        createdPatternIds.push(p.id);
      }
    }
    console.log(`PASS: Ext 06 — Recurrence analysis returned ${patterns.length} grounded pattern(s)`);

    console.log("ALL WAVE 3 (EXTENSIONS 05–07) TESTS PASSED.");
  } finally {
    if (createdReportIds.length > 0) {
      await prisma.report.deleteMany({ where: { id: { in: createdReportIds } } });
    }
    if (createdPatternIds.length > 0) {
      await prisma.recurrencePattern.deleteMany({ where: { id: { in: createdPatternIds } } });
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
}

main().catch((err) => {
  console.error("WAVE 3 TEST FAILED:", err);
  process.exit(1);
});
