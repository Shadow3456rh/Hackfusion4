import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db/prisma";
import { writeAudit } from "@/lib/audit/audit";
import { sendNotificationTool } from "@/lib/agents/tools";
import {
  flushLangfuse,
  startGrievanceTrace,
  withSpan,
} from "@/lib/observability/langfuse";
import { serializeReportForOfficer } from "@/lib/privacy/identity";
import { dispatchLiveCitizenEmail } from "@/lib/notifications/citizenEmail";
import { isStaffRole } from "@/lib/auth/roles";
import { authErrorResponse, requireUser } from "@/lib/auth/session";

const CitizenReplySchema = z.object({
  message: z.string().trim().min(3, "Reply must be at least 3 characters").max(2000),
});

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const currentUser = await requireUser();
    const { id } = await params;
    const rawBody = await request.json().catch(() => null);
    const parsed = CitizenReplySchema.safeParse(rawBody);

    if (!parsed.success) {
      return NextResponse.json(
        {
          success: false,
          error: parsed.error.issues[0]?.message || "Please provide at least 3 characters.",
        },
        { status: 400 }
      );
    }

    const existing = await prisma.report.findFirst({
      where: { OR: [{ id }, { trackingRef: id }] },
      include: { categoryMaster: true, department: true, citizenIdentity: true },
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

    if (existing.status === "CLOSED") {
      return NextResponse.json(
        { success: false, error: "Cannot reply to a closed grievance report" },
        { status: 400 }
      );
    }

    const trace = startGrievanceTrace(existing.trackingRef, {
      name: "citizen-info-reply",
      input: {
        reportId: existing.id,
        previousStatus: existing.status,
      },
    });

    const cleanMessage = parsed.data.message;

    const outcome = await withSpan(trace, "CitizenInfoReply", async () =>
      prisma.$transaction(
        async (tx) => {
          const statusUpdate = await tx.statusUpdate.create({
            data: {
              reportId: existing.id,
              status: existing.status,
              actor: "CITIZEN",
              note: `Citizen clarification: ${cleanMessage}`,
            },
          });

          const updatedReport = await tx.report.update({
            where: { id: existing.id },
            data: {
              policyReason: "CITIZEN_INFO_PROVIDED",
              needsManualReview: true,
              awaitingCitizenSince: null,
            },
          });
          await tx.citizenReminder.updateMany({
            where: { reportId: existing.id, status: "SCHEDULED" },
            data: { status: "CANCELLED", cancelledAt: new Date() },
          });

          const auditLog = await writeAudit(
            {
              actor: "AI_SYSTEM",
              model: "citizen-portal-reply",
              action: "CITIZEN_INFO_PROVIDED",
              grievanceId: existing.id,
              reasoning: `Citizen provided requested clarification: ${cleanMessage}`,
              metadata: {
                previousPolicyReason: existing.policyReason,
                repliedByUserId: currentUser.id,
              },
            },
            tx
          );

          const prefetchedIdentity = existing.citizenIdentity
            ? {
                name: existing.citizenIdentity.name ?? null,
                phone: existing.citizenIdentity.phone ?? null,
                email: existing.citizenIdentity.email ?? null,
              }
            : null;

          const notifRes = await sendNotificationTool({
            reportId: existing.id,
            trackingRef: existing.trackingRef,
            status: updatedReport.status,
            category: existing.category,
            note: `Citizen clarification: ${cleanMessage}`,
            departmentId: existing.departmentId,
            deptIsRealContact: Boolean(existing.department?.is_real_contact),
            prefetchedIdentity,
            identityHidden: existing.identityHidden,
            channels: ["MOCK_EMAIL"],
            actor: "AI_SYSTEM",
            model: "citizen-portal-reply",
            trace,
            tx,
          });

          return {
            report: updatedReport,
            statusUpdate,
            auditLog,
            notifications: notifRes.notifications,
          };
        },
        { timeout: 60000, maxWait: 15000 }
      )
    );

    await flushLangfuse();

    await dispatchLiveCitizenEmail({
      reportId: outcome.report.id,
      notificationId: outcome.notifications[0]?.id ?? null,
      status: outcome.report.status,
      note: `Clarification received: ${cleanMessage}`,
    });

    return NextResponse.json({
      success: true,
      data: {
        report: serializeReportForOfficer({
          ...outcome.report,
          citizenIdentity: existing.citizenIdentity,
        }),
        statusUpdate: outcome.statusUpdate,
        auditLog: outcome.auditLog,
      },
    });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    console.error("[Citizen Reply Error]", error);
    return NextResponse.json(
      {
        success: false,
        error:
          error instanceof Error ? error.message : "Failed to submit clarification",
      },
      { status: 500 }
    );
  }
}
