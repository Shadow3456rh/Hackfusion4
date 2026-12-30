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
import { buildFallbackClusterSummary } from "@/lib/ai/cluster-summary";
import {
  scrubIdentityFromText,
  serializeReportForOfficer,
} from "@/lib/privacy/identity";
import { authErrorResponse, requireRole } from "@/lib/auth/session";

const UnlinkSchema = z.object({
  reportId: z.string().min(1, "reportId or trackingRef is required"),
  userId: z.string().trim().min(1).default("dashboard-officer"),
  reason: z
    .string()
    .trim()
    .default("Officer unlinked grievance into its own independent incident"),
});

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const admin = await requireRole("admin");
    const { id: incidentId } = await params;
    const raw = await request.json().catch(() => ({}));
    const body = { ...UnlinkSchema.parse(raw), userId: admin.id };

    const incident = await prisma.incident.findUnique({
      where: { id: incidentId },
      include: {
        reports: {
          include: { citizenIdentity: true },
        },
      },
    });

    if (!incident) {
      return NextResponse.json(
        { success: false, error: "Incident not found" },
        { status: 404 }
      );
    }

    const target = incident.reports.find(
      (r) => r.id === body.reportId || r.trackingRef === body.reportId
    );
    if (!target) {
      return NextResponse.json(
        { success: false, error: "Report is not linked to this incident" },
        { status: 404 }
      );
    }

    const remaining = incident.reports.filter((r) => r.id !== target.id);
    if (remaining.length === 0) {
      return NextResponse.json(
        {
          success: false,
          error:
            "Report is already the sole grievance in this cluster; nothing to unlink.",
        },
        { status: 400 }
      );
    }

    const trace = startGrievanceTrace(target.trackingRef, {
      name: "officer-cluster-unlink",
      input: {
        incidentId,
        reportId: target.id,
        userId: body.userId,
        reason: body.reason,
      },
    });

    const outcome = await withSpan(trace, "ClusterUnlink", async () =>
      prisma.$transaction(
        async (tx) => {
          // 1. Create a dedicated standalone Incident preserving target's own trackingRef & data
          const standaloneSummary = buildFallbackClusterSummary([
            {
              structuredDescription: target.structuredDescription,
              severity: target.severity,
              safetyRisk: target.safetyRisk,
              locationText: target.locationText,
            },
          ]).aiSummary;

          const newIncident = await tx.incident.create({
            data: {
              category: target.category,
              centroidLat: target.lat ?? incident.centroidLat,
              centroidLng: target.lng ?? incident.centroidLng,
              reportCount: 1,
              maxSeverity: target.severity,
              hasEscalation: target.escalationFlag,
              firstReportedAt: target.createdAt,
              lastReportedAt: target.createdAt,
              status: target.status,
              aiSummary: target.identityHidden
                ? scrubIdentityFromText(standaloneSummary, target.citizenIdentity) ||
                  standaloneSummary
                : standaloneSummary,
            },
          });

          // 2. Re-attach report to the new standalone incident and mark unlink reason
          const updatedTarget = await tx.report.update({
            where: { id: target.id },
            data: {
              clusterId: newIncident.id,
              clusterGeoScore: 1,
              clusterGeoDistanceMeters: 0,
              clusterTimeScore: 1,
              clusterTimeHoursGap: 0,
              clusterSemanticScore: 1,
              clusterLinkReason: `UNLINKED_BY_OFFICER (${body.userId}): ${body.reason}`,
            },
          });

          // 3. Recalculate original incident centroid, count, severity & dates
          const coords = remaining.filter(
            (r) => typeof r.lat === "number" && typeof r.lng === "number"
          );
          const avgLat =
            coords.length > 0
              ? coords.reduce((s, r) => s + (r.lat ?? 0), 0) / coords.length
              : incident.centroidLat;
          const avgLng =
            coords.length > 0
              ? coords.reduce((s, r) => s + (r.lng ?? 0), 0) / coords.length
              : incident.centroidLng;
          const sortedDates = remaining
            .map((r) => r.createdAt)
            .sort((a, b) => a.getTime() - b.getTime());

          await tx.incident.update({
            where: { id: incident.id },
            data: {
              reportCount: remaining.length,
              maxSeverity: Math.max(...remaining.map((r) => r.severity)),
              hasEscalation: remaining.some((r) => r.escalationFlag),
              centroidLat: avgLat,
              centroidLng: avgLng,
              firstReportedAt: sortedDates[0] ?? incident.firstReportedAt,
              lastReportedAt:
                sortedDates[sortedDates.length - 1] ?? incident.lastReportedAt,
            },
          });

          // 4. Write atomic HUMAN_OFFICER AuditLog row
          const auditLog = await writeAudit(
            {
              actor: "HUMAN_OFFICER",
              userId: body.userId,
              action: "CLUSTER_UNLINK",
              grievanceId: target.id,
              reasoning: body.reason,
              metadata: {
                previousClusterId: incident.id,
                newClusterId: newIncident.id,
                trackingRef: target.trackingRef,
                remainingInOriginalCluster: remaining.length,
              },
            },
            tx
          );

          // 5. Notify citizen independently using their preserved reference
          const notif = await sendNotificationTool({
            reportId: target.id,
            trackingRef: target.trackingRef,
            status: target.status,
            category: target.category,
            note: `Your grievance ${target.trackingRef} is now tracked independently.`,
            departmentId: target.departmentId,
            identityHidden: target.identityHidden,
            channels: ["MOCK_EMAIL"],
            actor: "HUMAN_OFFICER",
            userId: body.userId,
            trace,
            tx,
          });

          return {
            unlinkedReport: updatedTarget,
            newIncidentId: newIncident.id,
            originalIncidentId: incident.id,
            remainingReportCount: remaining.length,
            auditLog,
            notifications: notif.notifications,
          };
        },
        { timeout: 25000, maxWait: 10000 }
      )
    );

    await flushLangfuse();

    return NextResponse.json({
      success: true,
      data: {
        ...outcome,
        unlinkedReport: serializeReportForOfficer({
          ...outcome.unlinkedReport,
          citizenIdentity: target.citizenIdentity,
        }),
      },
    });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    if (error instanceof z.ZodError) {
      return NextResponse.json(
        { success: false, error: error.errors },
        { status: 400 }
      );
    }
    console.error("[Cluster Unlink API] POST Error:", error);
    return NextResponse.json(
      { success: false, error: "Failed to unlink grievance from cluster" },
      { status: 500 }
    );
  }
}
