import { prisma } from "@/lib/db/prisma";
import { getEffectiveNow } from "@/lib/clock/sim-clock";
import { getEscalationLevelLabel } from "@/lib/auth/roles";
import { emitOverviewChange } from "@/lib/realtime/overview-bus";
import { parseEscalationHours } from "@/lib/policy/csv-bundle";

const HOUR_MS = 3_600_000;

export interface EscalateOnceParams {
  reportId: string;
  triggerType: "DISPUTE" | "MISSED_DEADLINE" | "TRANSFER_LOOP" | "MANUAL_SUPERVISOR";
  triggerKey: string;
  reason: string;
  nextDeadlineHours?: number;
  now?: Date;
}

/**
 * Extension 07: Exactly-once, single-level escalation engine.
 * Ladder: 1 (Duty Officer) -> 2 (Supervisor) -> 3 (Senior Officer) -> 4 (Human Intervention Required).
 * - Uses unique `EscalationEvent.triggerKey` for concurrent worker safety.
 * - Guards against stale deadline events on closed/extended reports.
 * - Never exceeds level 4 (stops infinite escalation).
 * - Preserves original report ID, trackingRef, createdAt, evidence, and prior deadlines.
 */
export async function escalateGrievanceOnce(params: EscalateOnceParams) {
  const now = params.now ?? (await getEffectiveNow());

  try {
    const outcome = await prisma.$transaction(async (tx) => {
      const existingEvent = await tx.escalationEvent.findUnique({
        where: { triggerKey: params.triggerKey },
      });
      if (existingEvent) {
        return { escalated: false as const, duplicate: true, event: existingEvent };
      }

      const report = await tx.report.findUnique({
        where: { id: params.reportId },
        include: {
          categoryMaster: { select: { escalation_hours: true } },
        },
      });
      if (!report) {
        return { escalated: false as const, duplicate: false, reason: "Report not found" };
      }

      // Stale deadline protection
      if (params.triggerType === "MISSED_DEADLINE") {
        if (["RESOLVED", "CLOSED", "REJECTED"].includes(report.status)) {
          return { escalated: false as const, duplicate: false, reason: "Report already closed" };
        }
        if (report.slaDueAt && report.slaDueAt.getTime() > now.getTime()) {
          return { escalated: false as const, duplicate: false, reason: "Deadline is no longer overdue (stale trigger)" };
        }
      }

      const fromLevel = Math.max(1, Math.min(4, report.escalationLevel || 1));
      if (fromLevel >= 4) {
        await tx.report.update({
          where: { id: report.id },
          data: { humanInterventionRequired: true, needsManualReview: true },
        });
        return {
          escalated: false as const,
          duplicate: false,
          capped: true,
          reason: "Already at Final Stage: Human Intervention Required (infinite escalation prevented).",
        };
      }

      const toLevel = fromLevel + 1;
      const humanIntervention = toLevel >= 4;
      const escWindows = parseEscalationHours(report.categoryMaster?.escalation_hours);
      const policyWindowHours =
        toLevel === 2
          ? escWindows.supervisorHours
          : toLevel === 3
            ? escWindows.seniorHours
            : 24;
      const nextDeadlineHours = params.nextDeadlineHours ?? policyWindowHours;
      const previousDeadline = report.slaDueAt;
      const newDeadline = humanIntervention
        ? previousDeadline
        : new Date(now.getTime() + nextDeadlineHours * HOUR_MS);

      // Pick an active officer matching the next escalation rank when available
      const nextOfficer =
        toLevel <= 3
          ? await tx.profile.findFirst({
              where: {
                isActive: true,
                escalationRank: { gte: toLevel },
              },
              orderBy: { escalationRank: "asc" },
            })
          : null;

      const event = await tx.escalationEvent.create({
        data: {
          reportId: report.id,
          triggerKey: params.triggerKey,
          triggerType: params.triggerType,
          fromLevel,
          toLevel,
          fromOfficerId: report.assignedOfficerId,
          toOfficerId: nextOfficer?.id ?? null,
          previousDeadline,
          newDeadline,
          reason: params.reason,
        },
      });

      const updatedReport = await tx.report.update({
        where: { id: report.id },
        data: {
          escalationLevel: toLevel,
          escalationFlag: true,
          humanInterventionRequired: humanIntervention,
          needsManualReview: true,
          slaDueAt: newDeadline,
          breachRisk: humanIntervention ? "BREACHED" : report.breachRisk,
          ...(nextOfficer && nextOfficer.id !== report.assignedOfficerId
            ? {
                assignedOfficerId: nextOfficer.id,
                assigneeId: nextOfficer.fullName || nextOfficer.email || getEscalationLevelLabel(toLevel),
              }
            : {}),
        },
      });

      // Immediately revoke stale previous officer access when ownership changes
      if (nextOfficer && report.assignedOfficerId && nextOfficer.id !== report.assignedOfficerId) {
        await tx.reportAssignment.updateMany({
          where: { reportId: report.id, active: true },
          data: {
            active: false,
            revokedAt: now,
            revokedReason: `Escalated to ${getEscalationLevelLabel(toLevel)}`,
          },
        });
        await tx.reportAssignment.create({
          data: {
            reportId: report.id,
            departmentId: report.departmentId,
            officerUserId: nextOfficer.id,
            officerEmail: nextOfficer.email,
            officerName: nextOfficer.fullName,
            deadlineAt: newDeadline,
            remarks: `Auto-escalated (${params.triggerType}): ${params.reason}`,
            active: true,
          },
        });
      }

      await tx.escalation.create({
        data: {
          reportId: report.id,
          trackingRef: report.trackingRef,
          reason: `[${getEscalationLevelLabel(toLevel)}] ${params.reason}`,
          severity: report.severity,
          level:
            toLevel >= 4
              ? "DISTRICT_COMMISSIONER"
              : toLevel === 3
                ? "DEPARTMENT_HEAD"
                : "SUPERVISOR",
          departmentId: report.departmentId,
          actor: "AI_SYSTEM",
          status: "OPEN",
        },
      });

      await tx.statusUpdate.create({
        data: {
          reportId: report.id,
          status: updatedReport.status,
          actor: "AI_SYSTEM",
          note: `Escalated ${getEscalationLevelLabel(fromLevel)} → ${getEscalationLevelLabel(toLevel)} (${params.triggerType}): ${params.reason}`,
        },
      });

      await tx.auditLog.create({
        data: {
          grievanceId: report.id,
          actor: "AI_SYSTEM",
          action: humanIntervention
            ? "HUMAN_INTERVENTION_REQUIRED"
            : "ESCALATION_LEVEL_ADVANCED",
          reasoning: params.reason,
          metadata: JSON.stringify({
            triggerKey: params.triggerKey,
            triggerType: params.triggerType,
            fromLevel,
            toLevel,
            previousDeadline: previousDeadline?.toISOString() ?? null,
            newDeadline: newDeadline?.toISOString() ?? null,
          }),
        },
      });

      await tx.notification.create({
        data: {
          reportId: report.id,
          trackingRef: report.trackingRef,
          channel: "IN_APP",
          recipient: nextOfficer?.email ?? nextOfficer?.id ?? "supervisor-console",
          subject: `${getEscalationLevelLabel(toLevel)} — ${report.trackingRef}`,
          body: params.reason,
          status: "SENT",
          sentAt: now,
        },
      });

      return { escalated: true as const, duplicate: false, event, report: updatedReport };
    });

    if (outcome.escalated) {
      emitOverviewChange("ESCALATION_CHANGED", params.reportId);
    }
    return outcome;
  } catch (err) {
    // Handle concurrent worker race on unique triggerKey cleanly
    if (
      typeof err === "object" &&
      err !== null &&
      "code" in err &&
      (err as { code?: string }).code === "P2002"
    ) {
      return { escalated: false as const, duplicate: true };
    }
    throw err;
  }
}
