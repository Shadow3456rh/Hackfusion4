import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db/prisma";
import { computeBreachRisk } from "@/lib/grievances/policy";
import { buildLangfuseTraceUrl } from "@/lib/observability/langfuse";
import { serializeReportForOfficer } from "@/lib/privacy/identity";
import { isStaffRole } from "@/lib/auth/roles";
import { authErrorResponse, requireUser } from "@/lib/auth/session";

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const currentUser = await requireUser();
    const { id } = await params;

    const report = await prisma.report.findFirst({
      where: { OR: [{ id }, { trackingRef: id }] },
      include: {
        categoryMaster: true,
        department: true,
        cluster: true,
        citizenIdentity: true,
        auditLogs: { orderBy: { timestamp: "desc" } },
      },
    });

    if (!report) {
      return NextResponse.json(
        { success: false, error: "Grievance report not found" },
        { status: 404 }
      );
    }

    if (!isStaffRole(currentUser.role) && report.userId !== currentUser.id) {
      return NextResponse.json(
        { success: false, error: "Forbidden: you do not have access to this report" },
        { status: 403 }
      );
    }

    const parsedRag = report.ragEvidence
      ? (JSON.parse(report.ragEvidence) as Array<Record<string, unknown>>)
      : [];

    const safe = serializeReportForOfficer({
      ...report,
      emotionTags: JSON.parse(report.emotionTags),
      photoUrls: JSON.parse(report.photoUrls),
      ragEvidence: parsedRag,
    });

    const traceUrl = buildLangfuseTraceUrl(report.traceId);
    const slaRisk = report.breachRisk || computeBreachRisk(report.slaDueAt, report.status);

    return NextResponse.json({
      success: true,
      data: {
        reportId: safe.id,
        trackingRef: safe.trackingRef,
        status: safe.status,
        categoryId: safe.categoryId,
        category: safe.category,
        subcategory: safe.subcategory,
        departmentId: safe.departmentId,
        departmentName: report.department?.department_name ?? null,
        assigneeId: safe.assigneeId,
        identityHidden: safe.identityHidden,
        citizenIdentity: safe.citizenIdentity,
        unverifiedLabel: "AI-generated, unverified",
        aiSummary: safe.summary || safe.structuredDescription,
        sentiment: safe.sentiment ?? "neutral",
        emotionTags: safe.emotionTags,
        emotionIntensity: safe.emotionIntensity,
        confidence: report.confidence,
        policyDecision: report.policyDecision,
        policyRule: report.policyReason,
        policyReason: report.policyReason,
        policyNote: report.categoryMaster?.policy_note ?? null,
        sensitive: report.categoryMaster?.sensitive ?? false,
        autoResolutionAllowed:
          report.categoryMaster?.auto_resolution_allowed ?? false,
        slaDays: report.categoryMaster?.sla_days ?? null,
        slaDueAt: report.slaDueAt,
        slaRisk,
        disputeCount: report.disputeCount,
        duplicateGroup: report.cluster
          ? {
              clusterId: report.cluster.id,
              reportCount: report.cluster.reportCount,
              status: report.cluster.status,
            }
          : null,
        traceId: report.traceId,
        traceUrl,
        retrievedCases: parsedRag,
        auditLogs: safe.auditLogs,
      },
    });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    console.error("[Evidence API] GET Error:", error);
    return NextResponse.json(
      { success: false, error: "Internal server error" },
      { status: 500 }
    );
  }
}
