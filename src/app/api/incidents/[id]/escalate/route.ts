import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db/prisma";
import {
  raiseEscalationTool,
  sendNotificationTool,
} from "@/lib/agents/tools";
import {
  flushLangfuse,
  startGrievanceTrace,
  withSpan,
} from "@/lib/observability/langfuse";
import { authErrorResponse, requireRole } from "@/lib/auth/session";
import { dispatchLiveCitizenEmail } from "@/lib/notifications/citizenEmail";

const EscalateSchema = z.object({
  reason: z.string().min(3).default("Officer triggered SLA / safety escalation"),
  level: z
    .enum(["SUPERVISOR", "DEPARTMENT_HEAD", "DISTRICT_COMMISSIONER"])
    .optional(),
  actor: z.enum(["AI_SYSTEM", "HUMAN_OFFICER"]).default("HUMAN_OFFICER"),
  userId: z.string().nullable().optional(),
});

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const admin = await requireRole("admin");
    const { id } = await params;
    const raw = await request.json().catch(() => ({}));
    const body = { ...EscalateSchema.parse(raw), userId: admin.id };

    const incident = await prisma.incident.findUnique({
      where: { id },
      include: { reports: true },
    });

    const reports = incident
      ? incident.reports
      : await prisma.report.findMany({
          where: { OR: [{ id }, { trackingRef: id }] },
        });

    if (reports.length === 0) {
      return NextResponse.json(
        { success: false, error: "Incident or grievance not found" },
        { status: 404 }
      );
    }

    const trace = startGrievanceTrace(
      incident ? incident.id : reports[0].trackingRef,
      {
        name: "grievance-escalation",
        input: { targetId: id, count: reports.length, level: body.level ?? "AUTO" },
      }
    );

    const results = await withSpan(trace, "RaiseEscalation", async () =>
      prisma.$transaction(
        async (tx) => {
          const escalations = [];
          const effectiveUserId =
            body.actor === "HUMAN_OFFICER"
              ? body.userId ?? "dashboard-officer"
              : null;

          for (const report of reports) {
            const esc = await raiseEscalationTool({
              reportId: report.id,
              reason: body.reason,
              level: body.level,
              severity: report.severity,
              actor: body.actor,
              userId: effectiveUserId,
              trace,
              tx,
            });
            await sendNotificationTool({
              reportId: report.id,
              trackingRef: report.trackingRef,
              status: report.status,
              category: report.category,
              note: `Escalated (${esc.level}): ${body.reason}`,
              departmentId: report.departmentId,
              identityHidden: report.identityHidden,
              channels: ["MOCK_EMAIL", "MOCK_WHATSAPP"],
              actor: body.actor,
              userId: effectiveUserId,
              trace,
              tx,
            });
            escalations.push(esc);
          }

          return escalations;
        },
        { timeout: 30000, maxWait: 10000 }
      )
    );

    await flushLangfuse();

    await Promise.all(
      reports.map((rep) =>
        dispatchLiveCitizenEmail({
          reportId: rep.id,
          status: rep.status,
          note: `Case escalated for priority review: ${body.reason}`,
        })
      )
    );

    return NextResponse.json({
      success: true,
      escalatedCount: results.length,
      escalations: results,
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
    console.error("[Escalation API] Error:", error);
    return NextResponse.json(
      { success: false, error: "Internal server error" },
      { status: 500 }
    );
  }
}
