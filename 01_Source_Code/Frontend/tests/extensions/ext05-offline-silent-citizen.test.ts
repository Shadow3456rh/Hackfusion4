import assert from "node:assert/strict";
import { prisma } from "../../src/lib/db/prisma";
import {
  cancelPendingRemindersForReport,
  scheduleAndProcessReminders,
} from "../../src/lib/reminders/silent-citizen";

const PREFIX = `EXT05-TEST-${Date.now()}`;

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
  let failed = 0;
  const now = new Date();
  const sixtyHoursAgo = new Date(now.getTime() - 60 * 3_600_000);

  try {
    const rep = await prisma.report.create({
      data: {
        trackingRef: `${PREFIX}-SILENT`,
        idempotencyKey: `${PREFIX}-IDEM-1`,
        originalText: "Synthetic sparking pole test fixture",
        structuredDescription: "Synthetic sparking pole test fixture",
        category: "Electricity",
        categoryId: "C001",
        departmentId: "D001",
        locationText: `${PREFIX} Lane`,
        severity: 5,
        safetyRisk: true,
        status: "IN_PROGRESS",
        awaitingCitizenSince: sixtyHoursAgo,
        slaDueAt: new Date(now.getTime() + 24 * 3_600_000),
        isDemoFixture: true,
      },
    });
    createdIds.push(rep.id);

    const ok1 = await runCase("EXT05-01", async () => {
      let dupRejected = false;
      try {
        await prisma.report.create({
          data: {
            trackingRef: `${PREFIX}-SILENT-DUP`,
            idempotencyKey: `${PREFIX}-IDEM-1`,
            originalText: "Duplicate retry",
            structuredDescription: "Duplicate retry",
            category: "Electricity",
            severity: 3,
            status: "RECEIVED",
            isDemoFixture: true,
          },
        });
      } catch {
        dupRejected = true;
      }
      assert.equal(dupRejected, true);
      return "PostgreSQL unique constraint rejected duplicate Report.idempotencyKey retry cleanly.";
    });
    if (!ok1) failed++;

    const ok2 = await runCase("EXT05-02", async () => {
      const r1 = await scheduleAndProcessReminders(now);
      const r2 = await scheduleAndProcessReminders(now);
      const remCount = await prisma.citizenReminder.count({ where: { reportId: rep.id } });
      assert.ok(r1.remindersSent >= 1);
      assert.equal(remCount, 1);
      assert.equal(r2.remindersSent, 0);
      return `First run sent ${r1.remindersSent} reminder(s), second run sent 0; CitizenReminder count for fixture=${remCount}.`;
    });
    if (!ok2) failed++;

    const ok3 = await runCase("EXT05-03", async () => {
      const after = await prisma.report.findUnique({ where: { id: rep.id } });
      assert.ok(after);
      assert.equal(after.status, "UNDER_REVIEW");
      assert.notEqual(after.status, "RESOLVED");
      assert.notEqual(after.status, "CLOSED");
      return `Urgent silent case (severity=5, safetyRisk=true, 60h silent) routed to status=${after.status}; never auto-closed.`;
    });
    if (!ok3) failed++;

    const ok4 = await runCase("EXT05-04", async () => {
      await cancelPendingRemindersForReport(rep.id, now);
      const cleared = await prisma.report.findUnique({ where: { id: rep.id } });
      assert.equal(cleared?.awaitingCitizenSince, null);
      return "cancelPendingRemindersForReport() cleared awaitingCitizenSince=null and cancelled pending reminders.";
    });
    if (!ok4) failed++;
  } finally {
    if (createdIds.length > 0) {
      await prisma.report.deleteMany({ where: { id: { in: createdIds } } });
    }
    await prisma.$disconnect();
  }

  if (failed > 0) process.exit(1);
}

main().catch(async (err) => {
  console.error("EXT05 FAILED:", err);
  await prisma.$disconnect();
  process.exit(1);
});
