import { prisma } from "@/lib/db/prisma";
import { getEffectiveNow } from "@/lib/clock/sim-clock";
import { buildMaskedNotification } from "@/lib/privacy/identity";
import { emitOverviewChange } from "@/lib/realtime/overview-bus";

const HOUR_MS = 3_600_000;

/**
 * Extension 05: Silent citizen reminder engine.
 * - Sends idempotent reminders at 24h and 72h for open reports awaiting citizen info.
 * - Routes urgent (severity >= 4 or safetyRisk) silent cases past 48h to HUMAN_REVIEW.
 * - NEVER automatically closes or confirms resolution due to citizen silence.
 */
export async function scheduleAndProcessReminders(nowOverride?: Date) {
  const now = nowOverride ?? (await getEffectiveNow());

  const waitingReports = await prisma.report.findMany({
    where: {
      status: { notIn: ["RESOLVED", "CLOSED", "REJECTED"] },
      rejectedAt: null,
      OR: [
        { awaitingCitizenSince: { not: null } },
        { missingInfoRequests: { some: { status: "PENDING" } } },
      ],
    },
    include: {
      citizenIdentity: true,
      missingInfoRequests: { where: { status: "PENDING" } },
      citizenReminders: true,
    },
  });

  let remindersSent = 0;
  let urgentRoutedToReview = 0;

  for (const rep of waitingReports) {
    const since =
      rep.awaitingCitizenSince ??
      rep.missingInfoRequests[0]?.createdAt ??
      rep.updatedAt;
    const elapsedHours = (now.getTime() - since.getTime()) / HOUR_MS;

    const thresholds = [
      { num: 1, hours: 24, msg: "Reminder 1: Additional details are still needed to continue processing your active grievance." },
      { num: 2, hours: 72, msg: "Reminder 2: Your grievance remains open. Please share the requested details whenever possible." },
    ];

    for (const th of thresholds) {
      if (elapsedHours < th.hours) continue;
      const key = `rem:${rep.id}:${th.num}`;
      const already = rep.citizenReminders.some((r) => r.idempotencyKey === key);
      if (already) continue;

      const masked = buildMaskedNotification({
        trackingRef: rep.trackingRef,
        status: rep.status,
        category: rep.category,
        note: th.msg,
        identityHidden: rep.identityHidden,
        citizenIdentity: rep.citizenIdentity,
      });

      await prisma.$transaction(async (tx) => {
        await tx.citizenReminder.create({
          data: {
            reportId: rep.id,
            reminderNumber: th.num,
            scheduledFor: new Date(since.getTime() + th.hours * HOUR_MS),
            sentAt: now,
            status: "SENT",
            channel: "IN_APP",
            message: th.msg,
            idempotencyKey: key,
          },
        });
        await tx.notification.create({
          data: {
            reportId: rep.id,
            trackingRef: rep.trackingRef,
            channel: "IN_APP",
            recipient: masked.recipient,
            subject: `Follow-up Reminder ${th.num} — ${rep.trackingRef}`,
            body: masked.body,
            status: "SENT",
            identityMasked: masked.identityMasked,
            sentAt: now,
          },
        });
      });
      remindersSent += 1;
    }

    // Urgent silent case past 48h -> route to human review (NEVER auto-close!)
    if (
      (rep.severity >= 4 || rep.safetyRisk) &&
      elapsedHours >= 48 &&
      (!rep.needsManualReview || rep.status !== "UNDER_REVIEW")
    ) {
      await prisma.$transaction(async (tx) => {
        await tx.report.update({
          where: { id: rep.id },
          data: {
            needsManualReview: true,
            status: "UNDER_REVIEW",
          },
        });
        await tx.auditLog.create({
          data: {
            grievanceId: rep.id,
            actor: "AI_SYSTEM",
            action: "SILENT_URGENT_ROUTED_TO_REVIEW",
            reasoning: `Urgent grievance silent for ${Math.round(elapsedHours)}h; routed to Human Review without closing.`,
          },
        });
      });
      urgentRoutedToReview += 1;
    }
  }

  if (remindersSent > 0 || urgentRoutedToReview > 0) {
    emitOverviewChange("REPORT_UPDATED");
  }

  return {
    evaluated: waitingReports.length,
    remindersSent,
    urgentRoutedToReview,
    effectiveNow: now.toISOString(),
  };
}

export async function cancelPendingRemindersForReport(reportId: string, nowOverride?: Date) {
  const now = nowOverride ?? (await getEffectiveNow());
  const res = await prisma.$transaction(async (tx) => {
    const cancelled = await tx.citizenReminder.updateMany({
      where: { reportId, status: "SCHEDULED" },
      data: { status: "CANCELLED", cancelledAt: now },
    });
    await tx.report.update({
      where: { id: reportId },
      data: { awaitingCitizenSince: null },
    });
    return cancelled.count;
  });
  return res;
}
