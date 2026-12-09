import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db/prisma";
import {
  StatusTransitionError,
  VALID_GRIEVANCE_STATUSES,
} from "@/lib/grievances/status-transition";
import {
  sendNotificationTool,
  updateStatusTool,
} from "@/lib/agents/tools";
import {
  flushLangfuse,
  startGrievanceTrace,
  withSpan,
} from "@/lib/observability/langfuse";
import { serializeIncidentForOfficer } from "@/lib/privacy/identity";
import { parseStoredImageAnalysis } from "@/lib/ai/image-analysis";
import { dispatchLiveCitizenEmail } from "@/lib/notifications/citizenEmail";
import { authErrorResponse, requireRole } from "@/lib/auth/session";
import { z } from "zod";

const StatusUpdateSchema = z.object({
  status: z.enum(VALID_GRIEVANCE_STATUSES),
  note: z.string().optional(),
  actor: z.enum(["AI_SYSTEM", "HUMAN_OFFICER"]).default("HUMAN_OFFICER"),
  userId: z.string().nullable().optional(),
  reasoning: z.string().optional(),
});

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const admin = await requireRole("admin");
    const { id } = await params;
    const body = await request.json();
    const { status, note, actor, reasoning } =
      StatusUpdateSchema.parse(body);
    const userId = admin.id;

    const incident = await prisma.incident.findUnique({
      where: { id },
      include: {
        reports: {
          include: { categoryMaster: true, citizenIdentity: true },
        },
      },
    });

    if (!incident) {
      const report = await prisma.report.findFirst({
        where: { OR: [{ id }, { trackingRef: id }] },
      });
      if (!report) {
        return NextResponse.json(
          { success: false, error: "Incident or grievance not found" },
          { status: 404 }
        );
      }

      const trace = startGrievanceTrace(report.trackingRef, {
        name: "officer-status-update",
        input: { reportId: report.id, targetStatus: status, actor },
      });

      const outcome = await withSpan(trace, "OfficerStatusUpdate", async () =>
        prisma.$transaction(
          async (tx) => {
            const effectiveUserId =
              actor === "HUMAN_OFFICER" ? userId ?? "dashboard-officer" : null;
            const statusRes = await updateStatusTool({
              reportId: report.id,
              newStatus: status,
              actor,
              userId: effectiveUserId,
              reasoning: reasoning || note || `Status updated to ${status}`,
              note,
              trace,
              tx,
            });
            const notifRes = await sendNotificationTool({
              reportId: report.id,
              trackingRef: report.trackingRef,
              status: statusRes.transition.report.status,
              category: report.category,
              note: note || reasoning || null,
              departmentId: report.departmentId,
              identityHidden: report.identityHidden,
              channels: ["MOCK_WHATSAPP"],
              actor,
              userId: effectiveUserId,
              trace,
              tx,
            });
            return { statusRes, notifRes };
          },
          { timeout: 25000, maxWait: 10000 }
        )
      );
      await flushLangfuse();
      await dispatchLiveCitizenEmail({
        reportId: report.id,
        notificationId: outcome.statusRes.transition.notification?.id ?? null,
        status: outcome.statusRes.transition.report.status,
        note: note || reasoning || null,
      });
      return NextResponse.json({
        success: true,
        isReportOnly: true,
        notificationsCreated: outcome.notifRes.notifications.length,
        webhookFired: Boolean(outcome.statusRes.webhook),
      });
    }

    const trace = startGrievanceTrace(incident.id, {
      name: "incident-cluster-status-fanout",
      input: {
        incidentId: incident.id,
        reportCount: incident.reports.length,
        targetStatus: status,
        actor,
      },
    });

    const fanoutResult = await withSpan(trace, "ClusterFanOut", async () =>
      prisma.$transaction(
        async (tx) => {
          const effectiveUserId =
            actor === "HUMAN_OFFICER" ? userId ?? "dashboard-officer" : null;
          let notificationsCreated = 0;
          let webhooksFired = 0;

          for (const report of incident.reports) {
            const statusRes = await updateStatusTool({
              reportId: report.id,
              newStatus: status,
              actor,
              userId: effectiveUserId,
              reasoning:
                reasoning ||
                note ||
                `Cluster status fan-out updated incident ${id} to ${status}`,
              note,
              skipIncidentUpdate: true,
              trace,
              tx,
            });
            if (statusRes.webhook) webhooksFired += 1;

            const notifRes = await sendNotificationTool({
              reportId: report.id,
              trackingRef: report.trackingRef,
              status: statusRes.transition.report.status,
              category: report.category,
              note: note || reasoning || `Cluster status updated to ${status}`,
              departmentId: report.departmentId,
              identityHidden: report.identityHidden,
              channels: ["MOCK_WHATSAPP"],
              actor,
              userId: effectiveUserId,
              trace,
              tx,
            });
            notificationsCreated += notifRes.notifications.length;
          }

          await tx.incident.update({
            where: { id },
            data: { status },
          });

          return {
            updatedReports: incident.reports.length,
            notificationsCreated,
            webhooksFired,
          };
        },
        { timeout: 30000, maxWait: 10000 }
      )
    );
    await flushLangfuse();

    await Promise.all(
      incident.reports.map((rep) =>
        dispatchLiveCitizenEmail({
          reportId: rep.id,
          status,
          note: note || reasoning || `Incident status updated to ${status}`,
        })
      )
    );

    return NextResponse.json({ success: true, ...fanoutResult });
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
    console.error("[Incident Update API] Error:", error);
    return NextResponse.json(
      { success: false, error: "Internal server error" },
      { status: 500 }
    );
  }
}

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    await requireRole("admin");
    const { id } = await params;

    const incident = await prisma.incident.findUnique({
      where: { id },
      include: {
        reports: {
          orderBy: { createdAt: "desc" },
          include: {
            statusUpdates: { orderBy: { createdAt: "desc" } },
            auditLogs: { orderBy: { timestamp: "desc" } },
            categoryMaster: true,
            department: true,
            citizenIdentity: true,
          },
        },
      },
    });

    if (!incident) {
      return NextResponse.json(
        { success: false, error: "Incident not found" },
        { status: 404 }
      );
    }

    const formatted = serializeIncidentForOfficer({
      ...incident,
      reports: incident.reports.map((r) => ({
        ...r,
        emotionTags: JSON.parse(r.emotionTags),
        photoUrls: JSON.parse(r.photoUrls),
        imageAnalysis: r.imageAnalysis,
        ragEvidence: r.ragEvidence ? JSON.parse(r.ragEvidence) : [],
      })),
    });

    const formattedWithAnalysis = {
      ...formatted,
      reports: formatted.reports.map((r) => ({
        ...r,
        imageAnalysis:
          typeof r.imageAnalysis === "string"
            ? parseStoredImageAnalysis(r.imageAnalysis)
            : null,
      })),
    };

    return NextResponse.json({ success: true, data: formattedWithAnalysis });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    console.error("[Incident GET API] Error:", error);
    return NextResponse.json(
      { success: false, error: "Internal server error" },
      { status: 500 }
    );
  }
}
