import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";
import { writeAudit } from "../src/lib/audit/audit";
import { transitionGrievance } from "../src/lib/grievances/status-transition";
import {
  flushLangfuse,
  isLangfuseEnabled,
  startGrievanceTrace,
} from "../src/lib/observability/langfuse";

const prisma = new PrismaClient({
  datasources: {
    db: {
      url: process.env.DIRECT_URL || process.env.DATABASE_URL,
    },
  },
});

async function runTests() {
  console.log("Running AuditLog transaction commit & rollback tests...");

  const testTrackingRef = `CL-TEST-AUDIT-${Date.now()}`;
  let createdReportId: string | null = null;

  try {
    // 1. Atomic commit: create Report + StatusUpdate + AuditLog in one transaction
    const created = await prisma.$transaction(async (tx) => {
      const report = await tx.report.create({
        data: {
          trackingRef: testTrackingRef,
          originalText: "Audit transaction unit test complaint",
          originalLanguage: "en",
          category: "Test Category",
          structuredDescription: "Audit transaction unit test complaint",
          status: "RECEIVED",
        },
      });

      const audit = await writeAudit(
        {
          actor: "AI_SYSTEM",
          model: "test-model",
          confidence: 0.91,
          reasoning: "Initial test intake",
          action: "REPORT_SUBMITTED",
          grievanceId: report.id,
        },
        tx
      );

      return { report, audit };
    });

    createdReportId = created.report.id;

    const committedAudit = await prisma.auditLog.findUnique({
      where: { id: created.audit.id },
    });
    assert.ok(committedAudit, "Committed AuditLog row must exist in DB");
    assert.equal(committedAudit.actor, "AI_SYSTEM");
    assert.equal(committedAudit.model, "test-model");
    assert.equal(committedAudit.confidence, 0.91);
    assert.equal(committedAudit.grievanceId, createdReportId);

    // 2. Rollback test: update status + writeAudit, then throw midway
    let threwError = false;
    try {
      await prisma.$transaction(async (tx) => {
        await tx.report.update({
          where: { id: createdReportId! },
          data: { status: "IN_PROGRESS" },
        });

        await writeAudit(
          {
            actor: "HUMAN_OFFICER",
            userId: "officer-test-1",
            reasoning: "Should roll back on mid-transaction error",
            action: "STATUS_IN_PROGRESS",
            grievanceId: createdReportId!,
          },
          tx
        );

        throw new Error("Simulated mid-transaction failure");
      });
    } catch (err) {
      threwError = true;
      assert.match(
        err instanceof Error ? err.message : String(err),
        /Simulated mid-transaction failure/
      );
    }

    assert.ok(threwError, "Transaction must throw the simulated error");

    const reportAfterRollback = await prisma.report.findUniqueOrThrow({
      where: { id: createdReportId },
    });
    assert.equal(
      reportAfterRollback.status,
      "RECEIVED",
      "Status change must be rolled back when transaction throws"
    );

    const auditsAfterRollback = await prisma.auditLog.findMany({
      where: { grievanceId: createdReportId },
    });
    assert.equal(
      auditsAfterRollback.length,
      1,
      "Rolled-back AuditLog row must NOT be saved (only initial commit remains)"
    );
    assert.equal(auditsAfterRollback[0].action, "REPORT_SUBMITTED");

    // 3. Real status transition helper commits status + StatusUpdate + AuditLog atomically
    const transitioned = await transitionGrievance({
      reportIdOrRef: createdReportId,
      targetStatus: "ACKNOWLEDGED",
      actor: "HUMAN_OFFICER",
      userId: "officer-verify-1",
      reasoning: "Verified via audit transaction test",
      note: "Acknowledged by test officer",
    });

    assert.equal(transitioned.report.status, "ACKNOWLEDGED");
    assert.equal(transitioned.auditLog.actor, "HUMAN_OFFICER");
    assert.equal(transitioned.auditLog.userId, "officer-verify-1");
    assert.equal(transitioned.auditLog.action, "STATUS_ACKNOWLEDGED");

    const auditsAfterTransition = await prisma.auditLog.findMany({
      where: { grievanceId: createdReportId },
      orderBy: { timestamp: "asc" },
    });
    assert.equal(auditsAfterTransition.length, 2);

    // 4. Langfuse helper returns traceId safely even when keys are absent
    const trace = startGrievanceTrace(createdReportId);
    assert.ok(trace.traceId.length > 0, "Trace ID should always be generated");
    const flushRes = await flushLangfuse();
    assert.equal(flushRes.enabled, isLangfuseEnabled());

    console.log("✅ AuditLog transaction commit & rollback tests passed!");
  } finally {
    if (createdReportId) {
      await prisma.report
        .delete({ where: { id: createdReportId } })
        .catch(() => {});
    }
    await prisma.$disconnect();
  }
}

runTests().catch((err) => {
  console.error("Audit transaction test failed:", err);
  process.exit(1);
});
