import { z } from "zod";
import { prisma } from "@/lib/db/prisma";
import { writeAudit } from "@/lib/audit/audit";
import {
  StatusTransitionError,
  VALID_GRIEVANCE_STATUSES,
} from "@/lib/grievances/status-transition";
import {
  sendNotificationTool,
  sendWebhookTool,
  updateStatusTool,
} from "@/lib/agents/tools";
import {
  flushLangfuse,
  startGrievanceTrace,
  withSpan,
} from "@/lib/observability/langfuse";
import { serializeReportForOfficer } from "@/lib/privacy/identity";
import { dispatchLiveCitizenEmail } from "@/lib/notifications/citizenEmail";
import { emitOverviewChange } from "@/lib/realtime/overview-bus";

export const OfficerReviewSchema = z
  .object({
    reportId: z.string().min(1, "reportId is required"),
    action: z.enum(["APPROVE", "OVERRIDE", "REASSIGN", "REJECT", "REQUEST_INFO"]),
    userId: z.string().trim().min(1).default("officer-console"),
    reason: z.string().trim().optional(),
    targetStatus: z.enum(VALID_GRIEVANCE_STATUSES).optional(),
    policyDecision: z.enum(["AUTO_RESOLVE", "HUMAN_REVIEW"]).optional(),
    departmentId: z.string().trim().optional(),
    assigneeId: z.string().trim().nullable().optional(),
    note: z.string().trim().optional(),
    category: z.string().trim().optional(),
    subcategory: z.string().trim().nullable().optional(),
    locationText: z.string().trim().nullable().optional(),
    severity: z.number().int().min(1).max(5).optional(),
    structuredDescription: z.string().trim().optional(),
  })
  .superRefine((val, ctx) => {
    if (
      (val.action === "OVERRIDE" || val.action === "REJECT" || val.action === "REQUEST_INFO") &&
      (!val.reason || val.reason.trim().length < 3)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["reason"],
        message:
          "A reason (at least 3 characters) is required for this officer action.",
      });
    }
    if (val.action === "REASSIGN" && !val.departmentId && !val.assigneeId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["departmentId"],
        message: "departmentId or assigneeId is required for REASSIGN.",
      });
    }
  });

export type OfficerReviewInput = z.infer<typeof OfficerReviewSchema>;

export async function executeOfficerReview(input: OfficerReviewInput) {
  const existing = await prisma.report.findFirst({
    where: { OR: [{ id: input.reportId }, { trackingRef: input.reportId }] },
    include: { categoryMaster: true, department: true, citizenIdentity: true },
  });

  if (!existing) {
    throw new StatusTransitionError("Grievance report not found", 404);
  }

  if (existing.categoryMaster?.sensitive && input.policyDecision === "AUTO_RESOLVE") {
    throw new StatusTransitionError(
      "Sensitive complaints require human verification and cannot be automatically closed by AI.",
      400
    );
  }

  let reassignedDeptName: string | null = null;
  let reassignedDefaultAssignee: string | null = null;
  if (input.action === "REASSIGN" && input.departmentId) {
    const dept = await prisma.department.findUnique({
      where: { department_id: input.departmentId },
    });
    if (!dept) {
      throw new StatusTransitionError(
        `Department not found in DB: ${input.departmentId}`,
        400
      );
    }
    reassignedDeptName = dept.department_name;
    const catInDept = await prisma.category.findFirst({
      where: { responsible_department_id: dept.department_id },
      select: { default_assignee: true },
    });
    reassignedDefaultAssignee =
      input.assigneeId !== undefined
        ? input.assigneeId
        : catInDept?.default_assignee ?? `${dept.department_name} - Duty Officer`;
  }

  const prefetchedIdentity = existing.citizenIdentity
    ? {
        name: existing.citizenIdentity.name ?? null,
        phone: existing.citizenIdentity.phone ?? null,
        email: existing.citizenIdentity.email ?? null,
      }
    : null;
  const existingDeptIsReal = Boolean(existing.department?.is_real_contact);

  const trace = startGrievanceTrace(existing.trackingRef, {
    name: `officer-review-${input.action.toLowerCase()}`,
    input: {
      reportId: existing.id,
      action: input.action,
      userId: input.userId,
    },
  });

  const outcome = await withSpan(trace, `OfficerReview:${input.action}`, async () =>
    prisma.$transaction(
      async (tx) => {
        if (input.action === "APPROVE") {
          const nextStatus =
            input.targetStatus ??
            (existing.status === "UNDER_REVIEW" ||
            existing.status === "RECEIVED" ||
            existing.status === "REOPENED"
              ? "IN_PROGRESS"
              : existing.status);
          const reason =
            input.reason?.trim() ||
            `Human officer (${input.userId}) approved routing and cleared manual review.`;

          const statusRes = await updateStatusTool({
            reportId: existing.id,
            newStatus: nextStatus,
            actor: "HUMAN_OFFICER",
            userId: input.userId,
            reasoning: reason,
            note: input.note || reason,
            needsManualReview: false,
            prefetchedReport: existing,
            trace,
            tx,
          });

          const auditLog = await writeAudit(
            {
              actor: "HUMAN_OFFICER",
              userId: input.userId,
              action: "HUMAN_REVIEW_APPROVED",
              grievanceId: existing.id,
              reasoning: reason,
              metadata: {
                previousStatus: existing.status,
                nextStatus,
                previousPolicyDecision: existing.policyDecision,
              },
            },
            tx
          );

          const notifRes = await sendNotificationTool({
            reportId: existing.id,
            trackingRef: existing.trackingRef,
            status: nextStatus,
            category: existing.category,
            note: input.note || reason,
            departmentId: existing.departmentId,
            deptIsRealContact: existingDeptIsReal,
            prefetchedIdentity,
            identityHidden: existing.identityHidden,
            channels: ["MOCK_WHATSAPP"],
            actor: "HUMAN_OFFICER",
            userId: input.userId,
            trace,
            tx,
          });

          return {
            report: statusRes.transition.report,
            auditLog,
            webhook: statusRes.webhook,
            notifications: [
              statusRes.transition.notification,
              ...notifRes.notifications,
            ],
          };
        }

        if (input.action === "OVERRIDE") {
          const reason = input.reason!.trim();
          const nextPolicyDecision =
            input.policyDecision ?? existing.policyDecision;
          const nextStatus = input.targetStatus ?? existing.status;

          let reportAfterStatus = existing;
          let webhook = null;
          const notifications = [];

          if (input.targetStatus && input.targetStatus !== existing.status) {
            const statusRes = await updateStatusTool({
              reportId: existing.id,
              newStatus: nextStatus,
              actor: "HUMAN_OFFICER",
              userId: input.userId,
              reasoning: `Officer policy override: ${reason}`,
              note: input.note || `Override (${nextStatus}): ${reason}`,
              needsManualReview: false,
              departmentId: input.departmentId ?? existing.departmentId,
              assigneeId: input.assigneeId ?? existing.assigneeId,
              trace,
              tx,
            });
            reportAfterStatus = {
              ...existing,
              ...statusRes.transition.report,
            };
            webhook = statusRes.webhook;
            notifications.push(statusRes.transition.notification);
          }

          const updatedReport = await tx.report.update({
            where: { id: existing.id },
            data: {
              policyDecision: existing.categoryMaster?.sensitive
                ? "HUMAN_REVIEW"
                : nextPolicyDecision,
              policyReason: "HUMAN_OVERRIDE",
              needsManualReview: false,
              ...(input.departmentId ? { departmentId: input.departmentId } : {}),
              ...(input.assigneeId !== undefined
                ? { assigneeId: input.assigneeId }
                : {}),
              ...(input.category ? { category: input.category } : {}),
              ...(input.subcategory !== undefined
                ? { subcategory: input.subcategory }
                : {}),
              ...(input.locationText !== undefined
                ? { locationText: input.locationText }
                : {}),
              ...(input.severity !== undefined ? { severity: input.severity } : {}),
              ...(input.structuredDescription
                ? { structuredDescription: input.structuredDescription }
                : {}),
            },
          });

          const auditLog = await writeAudit(
            {
              actor: "HUMAN_OFFICER",
              userId: input.userId,
              action: "HUMAN_POLICY_OVERRIDE",
              grievanceId: existing.id,
              reasoning: reason,
              metadata: {
                previousPolicyDecision: existing.policyDecision,
                newPolicyDecision: updatedReport.policyDecision,
                previousStatus: existing.status,
                newStatus: updatedReport.status,
                previousRule: existing.policyReason,
                correctedFields: {
                  ...(input.category && input.category !== existing.category
                    ? { category: { from: existing.category, to: input.category } }
                    : {}),
                  ...(input.subcategory !== undefined &&
                  input.subcategory !== existing.subcategory
                    ? { subcategory: { from: existing.subcategory, to: input.subcategory } }
                    : {}),
                  ...(input.locationText !== undefined &&
                  input.locationText !== existing.locationText
                    ? { locationText: { from: existing.locationText, to: input.locationText } }
                    : {}),
                  ...(input.severity !== undefined && input.severity !== existing.severity
                    ? { severity: { from: existing.severity, to: input.severity } }
                    : {}),
                },
              },
            },
            tx
          );

          if (!webhook) {
            webhook = await sendWebhookTool({
              reportId: updatedReport.id,
              trackingRef: updatedReport.trackingRef,
              departmentId: updatedReport.departmentId,
              eventType: "WORK_ORDER_OVERRIDE",
              categoryId: updatedReport.categoryId,
              category: updatedReport.category,
              subcategory: updatedReport.subcategory,
              locationText: updatedReport.locationText,
              severity: updatedReport.severity,
              policyDecision: updatedReport.policyDecision,
              policyReason: updatedReport.policyReason,
              identityHidden: updatedReport.identityHidden,
              extra: {
                overrideReason: reason,
                overriddenBy: input.userId,
              },
              actor: "HUMAN_OFFICER",
              userId: input.userId,
              trace,
              tx,
            });
          }

          const notifRes = await sendNotificationTool({
            reportId: updatedReport.id,
            trackingRef: updatedReport.trackingRef,
            status: updatedReport.status,
            category: updatedReport.category,
            note: input.note || `Officer review update: ${reason}`,
            departmentId: updatedReport.departmentId,
            identityHidden: updatedReport.identityHidden,
            channels: ["MOCK_WHATSAPP"],
            actor: "HUMAN_OFFICER",
            userId: input.userId,
            trace,
            tx,
          });
          notifications.push(...notifRes.notifications);

          void reportAfterStatus;
          return {
            report: updatedReport,
            auditLog,
            webhook,
            notifications,
          };
        }

        if (input.action === "REJECT") {
          const reason = input.reason!.trim();
          const statusRes = await updateStatusTool({
            reportId: existing.id,
            newStatus: "CLOSED",
            actor: "HUMAN_OFFICER",
            userId: input.userId,
            reasoning: `Rejected by officer: ${reason}`,
            note: input.note || `Rejected: ${reason}`,
            needsManualReview: false,
            policyReason: "OFFICER_REJECTED",
            prefetchedReport: existing,
            trace,
            tx,
          });

          const updatedReport = await tx.report.update({
            where: { id: existing.id },
            data: {
              rejectedAt: new Date(),
              rejectedByUserId: input.userId,
              rejectionReason: reason,
            },
            include: { categoryMaster: true, department: true, citizenIdentity: true },
          });

          const auditLog = await writeAudit(
            {
              actor: "HUMAN_OFFICER",
              userId: input.userId,
              action: "HUMAN_REVIEW_REJECTED",
              grievanceId: existing.id,
              reasoning: reason,
              metadata: {
                previousStatus: existing.status,
                newStatus: "CLOSED",
              },
            },
            tx
          );

          const notifRes = await sendNotificationTool({
            reportId: existing.id,
            trackingRef: existing.trackingRef,
            status: "CLOSED",
            category: existing.category,
            note: input.note || `Complaint rejected after review: ${reason}`,
            departmentId: existing.departmentId,
            deptIsRealContact: existingDeptIsReal,
            prefetchedIdentity,
            identityHidden: existing.identityHidden,
            channels: ["MOCK_WHATSAPP"],
            actor: "HUMAN_OFFICER",
            userId: input.userId,
            trace,
            tx,
          });

          return {
            report: updatedReport,
            auditLog,
            webhook: statusRes.webhook,
            notifications: [
              statusRes.transition.notification,
              ...notifRes.notifications,
            ],
          };
        }

        if (input.action === "REQUEST_INFO") {
          const reason = input.reason!.trim();
          const statusRes = await updateStatusTool({
            reportId: existing.id,
            newStatus: "UNDER_REVIEW",
            actor: "HUMAN_OFFICER",
            userId: input.userId,
            reasoning: `More information requested: ${reason}`,
            note: input.note || `More information required: ${reason}`,
            needsManualReview: true,
            policyReason: "MORE_INFO_REQUIRED",
            prefetchedReport: existing,
            trace,
            tx,
          });

          const updatedReport = await tx.report.update({
            where: { id: existing.id },
            data: { awaitingCitizenSince: new Date() },
            include: { categoryMaster: true, department: true, citizenIdentity: true },
          });

          const auditLog = await writeAudit(
            {
              actor: "HUMAN_OFFICER",
              userId: input.userId,
              action: "HUMAN_REVIEW_MORE_INFO_REQUESTED",
              grievanceId: existing.id,
              reasoning: reason,
              metadata: {
                previousStatus: existing.status,
                newStatus: "UNDER_REVIEW",
              },
            },
            tx
          );

          const notifRes = await sendNotificationTool({
            reportId: existing.id,
            trackingRef: existing.trackingRef,
            status: "UNDER_REVIEW",
            category: existing.category,
            note: input.note || `More information requested by officer: ${reason}`,
            departmentId: existing.departmentId,
            deptIsRealContact: existingDeptIsReal,
            prefetchedIdentity,
            identityHidden: existing.identityHidden,
            channels: ["MOCK_WHATSAPP"],
            actor: "HUMAN_OFFICER",
            userId: input.userId,
            trace,
            tx,
          });

          return {
            report: updatedReport,
            auditLog,
            webhook: statusRes.webhook,
            notifications: [
              statusRes.transition.notification,
              ...notifRes.notifications,
            ],
          };
        }

        // REASSIGN
        const nextDepartmentId = input.departmentId ?? existing.departmentId;
        const nextAssigneeId =
          reassignedDefaultAssignee ??
          (input.assigneeId !== undefined
            ? input.assigneeId
            : existing.assigneeId);
        const reason =
          input.reason?.trim() ||
          `Reassigned by ${input.userId} to department ${reassignedDeptName || nextDepartmentId || "N/A"} (${nextAssigneeId || "UNASSIGNED"}).`;

        const updatedReport = await tx.report.update({
          where: { id: existing.id },
          data: {
            departmentId: nextDepartmentId,
            assigneeId: nextAssigneeId,
            needsManualReview: false,
          },
        });

        await tx.statusUpdate.create({
          data: {
            reportId: existing.id,
            status: updatedReport.status,
            actor: "HUMAN_OFFICER",
            note: input.note || reason,
          },
        });

        const auditLog = await writeAudit(
          {
            actor: "HUMAN_OFFICER",
            userId: input.userId,
            action: "HUMAN_REASSIGN",
            grievanceId: existing.id,
            reasoning: reason,
            metadata: {
              previousDepartmentId: existing.departmentId,
              newDepartmentId: nextDepartmentId,
              previousAssigneeId: existing.assigneeId,
              newAssigneeId: nextAssigneeId,
            },
          },
          tx
        );

        const webhook = await sendWebhookTool({
          reportId: updatedReport.id,
          trackingRef: updatedReport.trackingRef,
          departmentId: updatedReport.departmentId,
          eventType: "WORK_ORDER_ROUTED",
          categoryId: updatedReport.categoryId,
          category: updatedReport.category,
          subcategory: updatedReport.subcategory,
          locationText: updatedReport.locationText,
          severity: updatedReport.severity,
          policyDecision: updatedReport.policyDecision,
          policyReason: updatedReport.policyReason,
          identityHidden: updatedReport.identityHidden,
          extra: {
            reassignedBy: input.userId,
            newAssigneeId: nextAssigneeId,
            reason,
          },
          actor: "HUMAN_OFFICER",
          userId: input.userId,
          trace,
          tx,
        });

        const notifRes = await sendNotificationTool({
          reportId: updatedReport.id,
          trackingRef: updatedReport.trackingRef,
          status: updatedReport.status,
          category: updatedReport.category,
          note: input.note || reason,
          departmentId: updatedReport.departmentId,
          identityHidden: updatedReport.identityHidden,
          actor: "HUMAN_OFFICER",
          userId: input.userId,
          trace,
          tx,
        });

        return {
          report: updatedReport,
          auditLog,
          webhook,
          notifications: notifRes.notifications,
        };
      },
      { timeout: 60000, maxWait: 15000 }
    )
  );

  await flushLangfuse();

  emitOverviewChange(
    input.action === "REJECT" ? "REPORT_REJECTED" : "REPORT_UPDATED",
    outcome.report.id
  );

  const emailNotif = outcome.notifications.find(
    (n) => n && "channel" in n && n.channel === "MOCK_EMAIL"
  );
  await dispatchLiveCitizenEmail({
    reportId: outcome.report.id,
    notificationId: emailNotif?.id ?? null,
    status: outcome.report.status,
    note: input.note || input.reason || null,
  });

  return {
    report: serializeReportForOfficer({
      ...outcome.report,
      citizenIdentity: existing.citizenIdentity,
    }),
    auditLog: outcome.auditLog,
    webhookEvent: outcome.webhook,
    notifications: outcome.notifications,
  };
}
