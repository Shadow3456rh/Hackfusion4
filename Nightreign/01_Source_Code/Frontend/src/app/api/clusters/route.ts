import { NextResponse } from "next/server";
import { prisma } from "@/lib/db/prisma";
import { clusterUnassignedReports } from "@/lib/geo/cluster";
import { computeBreachRisk } from "@/lib/grievances/policy";
import { buildLangfuseTraceUrl } from "@/lib/observability/langfuse";
import { serializeIncidentForOfficer } from "@/lib/privacy/identity";
import { parseStoredImageAnalysis } from "@/lib/ai/image-analysis";
import { authErrorResponse, requireRole } from "@/lib/auth/session";

export async function GET() {
  try {
    await requireRole("admin");
    const unassignedCount = await prisma.report.count({
      where: { clusterId: null },
    });
    if (unassignedCount > 0) {
      await clusterUnassignedReports();
    }

    const incidents = await prisma.incident.findMany({
      where: {
        reports: { some: {} },
      },
      orderBy: { lastReportedAt: "desc" },
      include: {
        reports: {
          orderBy: { createdAt: "desc" },
          select: {
            id: true,
            trackingRef: true,
            originalText: true,
            structuredDescription: true,
            citizenVoiceSummary: true,
            category: true,
            categoryId: true,
            departmentId: true,
            subcategory: true,
            summary: true,
            severity: true,
            emotionTags: true,
            emotionIntensity: true,
            abusiveLanguage: true,
            escalationFlag: true,
            toneRewriteNote: true,
            locationText: true,
            lat: true,
            lng: true,
            status: true,
            clusterId: true,
            clusterGeoScore: true,
            clusterGeoDistanceMeters: true,
            clusterTimeScore: true,
            clusterTimeHoursGap: true,
            clusterSemanticScore: true,
            clusterLinkReason: true,
            identityHidden: true,
            needsManualReview: true,
            disputeCount: true,
            slaDueAt: true,
            breachRisk: true,
            breachRiskScore: true,
            chronicRecurrence: true,
            sentiment: true,
            assigneeId: true,
            policyDecision: true,
            policyReason: true,
            confidence: true,
            traceId: true,
            ragEvidence: true,
            photoUrls: true,
            imageAnalysis: true,
            createdAt: true,
            categoryMaster: {
              select: { policy_note: true, sensitive: true, sla_days: true },
            },
            department: {
              select: { department_id: true, department_name: true },
            },
            auditLogs: {
              orderBy: { timestamp: "desc" },
              take: 15,
            },
            statusUpdates: {
              orderBy: { createdAt: "desc" },
              take: 15,
            },
            citizenIdentity: {
              select: { name: true, phone: true, email: true },
            },
          },
        },
      },
    });

    const formatted = incidents
      .filter((inc) => inc.reports.length > 0)
      .map((inc) =>
        serializeIncidentForOfficer({
          ...inc,
          reportCount: inc.reports.length,
          reports: inc.reports.map((r) => ({
            ...r,
            aiSummaryLabel: "AI-generated, unverified",
            policyNote: r.categoryMaster?.policy_note ?? null,
            sensitive: r.categoryMaster?.sensitive ?? false,
            slaRisk: r.breachRisk || computeBreachRisk(r.slaDueAt, r.status),
            breachRiskScore: r.breachRiskScore,
            breachRiskLabel: "AI-generated, unverified",
            chronicRecurrence: r.chronicRecurrence,
            traceUrl: buildLangfuseTraceUrl(r.traceId),
            emotionTags: JSON.parse(r.emotionTags),
            photoUrls: JSON.parse(r.photoUrls),
            imageAnalysis: r.imageAnalysis,
            ragEvidence: r.ragEvidence ? JSON.parse(r.ragEvidence) : [],
          })),
        })
      )
      .map((inc) => ({
        ...inc,
        reports: inc.reports.map((r) => ({
          ...r,
          imageAnalysis:
            typeof r.imageAnalysis === "string"
              ? parseStoredImageAnalysis(r.imageAnalysis)
              : null,
        })),
      }));

    return NextResponse.json({ success: true, data: formatted });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    console.error("[Clusters API] Error:", error);
    return NextResponse.json(
      { success: false, error: "Internal server error" },
      { status: 500 }
    );
  }
}
