import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db/prisma";
import { StatusTransitionError } from "@/lib/grievances/status-transition";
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
import { escalateGrievanceOnce } from "@/lib/escalation/engine";
import { isStaffRole } from "@/lib/auth/roles";
import { authErrorResponse, requireUser } from "@/lib/auth/session";

const DisputeSchema = z.object({
  reason: z
    .string()
    .trim()
    .min(3, "Please provide a brief reason for disputing the resolution.")
    .optional(),
});

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const currentUser = await requireUser();
    const { id } = await params;
    const rawBody = await request.json().catch(() => ({}));
    const body = DisputeSchema.parse(rawBody);
    const reason =
      body.reason || "Citizen disputed the resolution and requested reopening.";

    const existing = await prisma.report.findFirst({
      where: { OR: [{ id }, { trackingRef: id }] },
      include: { categoryMaster: true, citizenIdentity: true },
    });

    if (!existing) {
      return NextResponse.json(
        { success: false, error: "Grievance report not found" },
        { status: 404 }
      );
    }

    if (!isStaffRole(currentUser.role) && existing.userId !== currentUser.id) {
      return NextResponse.json(
        { success: false, error: "Forbidden: you do not have access to this report" },
        { status: 403 }
      );
    }

    if (existing.status !== "RESOLVED" && existing.status !== "CLOSED") {
      return NextResponse.json(
        {
          success: false,
          error: `Only resolved or closed reports can be disputed (current status: ${existing.status}).`,
        },
        { status: 400 }
      );
    }

    const trace = startGrievanceTrace(existing.trackingRef, {
      name: "citizen-dispute-reopen",
      input: { reportId: existing.id, previousStatus: existing.status, reason },
    });

    const outcome = await withSpan(trace, "CitizenDisputeReopen", async () =>
      prisma.$transaction(
        async (tx) => {
          const statusRes = await updateStatusTool({
            reportId: existing.id,
            newStatus: "REOPENED",
            actor: "AI_SYSTEM",
            model: "citizen-dispute-loop",
            reasoning: `Citizen disputed resolution: ${reason}`,
            note: `Disputed by citizen: ${reason}`,
            needsManualReview: true,
            fireWebhookOnTerminal: false,
            trace,
            tx,
          });

          const updated = statusRes.transition.report;

          const webhook = await sendWebhookTool({
            reportId: updated.id,
            trackingRef: updated.trackingRef,
            departmentId: updated.departmentId,
            eventType: "WORK_ORDER_REOPENED",
            categoryId: updated.categoryId,
            category: updated.category,
            subcategory: updated.subcategory,
            locationText: updated.locationText,
            severity: updated.severity,
            policyDecision: updated.policyDecision,
            policyReason: updated.policyReason,
            identityHidden: updated.identityHidden,
            extra: {
              disputeCount: updated.disputeCount,
              disputeReason: reason,
              previousStatus: existing.status,
              newStatus: updated.status,
              needsManualReview: updated.needsManualReview,
            },
            actor: "AI_SYSTEM",
            model: "citizen-dispute-loop",
            trace,
            tx,
          });

          const notifRes = await sendNotificationTool({
            reportId: updated.id,
            trackingRef: updated.trackingRef,
            status: updated.status,
            category: updated.category,
            note: `Dispute logged (count #${updated.disputeCount}). Re-entered human officer review queue.`,
            departmentId: updated.departmentId,
            identityHidden: updated.identityHidden,
            channels: ["MOCK_WHATSAPP"],
            actor: "AI_SYSTEM",
            model: "citizen-dispute-loop",
            trace,
            tx,
          });

          return {
            report: updated,
            auditLog: statusRes.transition.auditLog,
            webhook,
            notifications: [statusRes.transition.notification, ...notifRes.notifications],
          };
        },
        { timeout: 30000, maxWait: 10000 }
      )
    );

    await flushLangfuse();

    // Extension 07: Valid citizen dispute escalates original grievance exactly ONE level
    await escalateGrievanceOnce({
      reportId: outcome.report.id,
      triggerType: "DISPUTE",
      triggerKey: `dispute:${outcome.report.id}:${outcome.report.disputeCount}`,
      reason: `Citizen disputed resolution (#${outcome.report.disputeCount}): ${reason}`,
    }).catch((err) => {
      console.warn("[Dispute API] Escalation ladder advance skipped:", err);
    });

    await dispatchLiveCitizenEmail({
      reportId: outcome.report.id,
      notificationId:
        outcome.notifications.find((n) => n.channel === "MOCK_EMAIL")?.id ?? null,
      status: outcome.report.status,
      note: reason,
    });

    return NextResponse.json({
      success: true,
      data: {
        report: serializeReportForOfficer({
          ...outcome.report,
          citizenIdentity: existing.citizenIdentity,
        }),
        auditLog: outcome.auditLog,
        webhookEvent: {
          id: outcome.webhook.webhookEventId,
          eventType: outcome.webhook.eventType,
          mockWebhookId: outcome.webhook.mockWebhookId,
          status: outcome.webhook.status,
          httpStatus: outcome.webhook.httpStatus,
          requestPayload: outcome.webhook.requestPayload,
          responsePayload: outcome.webhook.responsePayload,
        },
        notifications: outcome.notifications,
      },
    });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    if (error instanceof StatusTransitionError) {
      return NextResponse.json(
        { success: false, error: error.message },
        { status: error.statusCode }
      );
    }
    if (error instanceof z.ZodError) {
      return NextResponse.json(
        { success: false, error: error.errors },
        { status: 400 }
      );
    }
    console.error("[Dispute API] Error:", error);
    return NextResponse.json(
      { success: false, error: "Internal server error" },
      { status: 500 }
    );
  }
}
