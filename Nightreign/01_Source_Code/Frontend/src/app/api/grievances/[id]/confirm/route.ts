import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db/prisma";
import { StatusTransitionError } from "@/lib/grievances/status-transition";
import { sendNotificationTool, updateStatusTool } from "@/lib/agents/tools";
import {
  flushLangfuse,
  startGrievanceTrace,
  withSpan,
} from "@/lib/observability/langfuse";
import { serializeReportForOfficer } from "@/lib/privacy/identity";
import { dispatchLiveCitizenEmail } from "@/lib/notifications/citizenEmail";
import { isStaffRole } from "@/lib/auth/roles";
import { authErrorResponse, requireUser } from "@/lib/auth/session";

const ConfirmSchema = z.object({
  actor: z.enum(["AI_SYSTEM", "HUMAN_OFFICER"]).default("AI_SYSTEM"),
  userId: z.string().nullable().optional(),
  note: z.string().optional(),
});

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const currentUser = await requireUser();
    const { id } = await params;
    const rawBody = await request.json().catch(() => ({}));
    const body = ConfirmSchema.parse(rawBody);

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

    if (existing.status !== "RESOLVED") {
      return NextResponse.json(
        {
          success: false,
          error: `Only resolved reports can be confirmed for closure (current status: ${existing.status}).`,
        },
        { status: 400 }
      );
    }

    const trace = startGrievanceTrace(existing.trackingRef, {
      name: "citizen-confirm-closure",
      input: {
        reportId: existing.id,
        actor: body.actor,
        sensitive: existing.categoryMaster?.sensitive ?? false,
      },
    });

    const note =
      body.note?.trim() || "Citizen confirmed resolution; final closure applied.";

    const outcome = await withSpan(trace, "CitizenConfirmClosure", async () =>
      prisma.$transaction(
        async (tx) => {
          const statusRes = await updateStatusTool({
            reportId: existing.id,
            newStatus: "CLOSED",
            actor: body.actor,
            userId:
              body.actor === "HUMAN_OFFICER"
                ? body.userId ?? "dashboard-officer"
                : null,
            model: body.actor === "AI_SYSTEM" ? "citizen-confirm-loop" : null,
            reasoning: note,
            note,
            needsManualReview: false,
            trace,
            tx,
          });

          const updated = statusRes.transition.report;
          const notifRes = await sendNotificationTool({
            reportId: updated.id,
            trackingRef: updated.trackingRef,
            status: updated.status,
            category: updated.category,
            note,
            departmentId: updated.departmentId,
            identityHidden: updated.identityHidden,
            channels: ["MOCK_WHATSAPP"],
            actor: body.actor,
            userId: body.actor === "HUMAN_OFFICER" ? body.userId : null,
            model: body.actor === "AI_SYSTEM" ? "citizen-confirm-loop" : null,
            trace,
            tx,
          });

          return {
            report: updated,
            auditLog: statusRes.transition.auditLog,
            webhook: statusRes.webhook,
            notifications: [statusRes.transition.notification, ...notifRes.notifications],
          };
        },
        { timeout: 30000, maxWait: 10000 }
      )
    );

    await flushLangfuse();

    await dispatchLiveCitizenEmail({
      reportId: outcome.report.id,
      notificationId:
        outcome.notifications.find((n) => n.channel === "MOCK_EMAIL")?.id ?? null,
      status: outcome.report.status,
      note,
    });

    return NextResponse.json({
      success: true,
      data: {
        report: serializeReportForOfficer({
          ...outcome.report,
          citizenIdentity: existing.citizenIdentity,
        }),
        auditLog: outcome.auditLog,
        webhookEvent: outcome.webhook,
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
    console.error("[Confirm API] Error:", error);
    return NextResponse.json(
      { success: false, error: "Internal server error" },
      { status: 500 }
    );
  }
}
