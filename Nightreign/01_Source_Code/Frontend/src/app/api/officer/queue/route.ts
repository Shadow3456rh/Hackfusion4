import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db/prisma";
import { computeBreachRisk } from "@/lib/grievances/policy";
import {
  BREACH_RISK_FORMULA_DOC,
  BREACH_RISK_UNVERIFIED_LABEL,
} from "@/lib/sla/predictor";
import { buildLangfuseTraceUrl } from "@/lib/observability/langfuse";
import { serializeReportsForOfficerAsync } from "@/lib/privacy/identity";
import { parseStoredImageAnalysis } from "@/lib/ai/image-analysis";
import { authErrorResponse, requireRole } from "@/lib/auth/session";

function safeParseJsonArray(raw: string | null | undefined): unknown[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export async function GET(request: NextRequest) {
  try {
    await requireRole("admin");
    const { searchParams } = new URL(request.url);
    const filter = searchParams.get("filter")?.trim().toLowerCase() || "all";
    const status = searchParams.get("status")?.trim();
    const reportId = searchParams.get("reportId")?.trim();
    const limitParam = Number(searchParams.get("limit") || 150);
    const limit = Number.isFinite(limitParam)
      ? Math.min(Math.max(limitParam, 1), 300)
      : 150;

    const reports = await prisma.report.findMany({
      where: {
        ...(reportId ? { OR: [{ id: reportId }, { trackingRef: reportId }] } : {}),
        ...(status ? { status } : {}),
        ...(filter === "human_review"
          ? {
              OR: [
                { needsManualReview: true },
                { policyDecision: "HUMAN_REVIEW" },
                { status: "UNDER_REVIEW" },
                { status: "REOPENED" },
                { disputeCount: { gt: 0 } },
              ],
            }
          : filter === "disputed"
            ? {
                OR: [{ status: "REOPENED" }, { disputeCount: { gt: 0 } }],
              }
            : {}),
      },
      orderBy: [{ needsManualReview: "desc" }, { disputeCount: "desc" }, { createdAt: "desc" }],
      take: limit,
      include: {
        categoryMaster: true,
        department: true,
        cluster: true,
        citizenIdentity: true,
        statusUpdates: { orderBy: { createdAt: "desc" } },
        auditLogs: { orderBy: { timestamp: "desc" } },
      },
    });

    const serializedReports = await serializeReportsForOfficerAsync(
      reports.map((r) => ({
        ...r,
        emotionTags: safeParseJsonArray(r.emotionTags) as string[],
        photoUrls: safeParseJsonArray(r.photoUrls) as string[],
        ragEvidence: safeParseJsonArray(r.ragEvidence),
      }))
    );

    const data = reports.map((r, idx) => {
      const safe = serializedReports[idx];

      const slaRiskBand = r.breachRisk || computeBreachRisk(r.slaDueAt, r.status);
      const inHumanReviewQueue =
        r.needsManualReview ||
        r.policyDecision === "HUMAN_REVIEW" ||
        r.status === "UNDER_REVIEW" ||
        r.status === "REOPENED" ||
        r.disputeCount > 0;

      return {
        ...safe,
        aiSummary: safe.summary || safe.structuredDescription,
        aiSummaryLabel: "AI-generated, unverified" as const,
        sentiment: safe.sentiment ?? "neutral",
        emotionTags: safe.emotionTags,
        emotionIntensity: safe.emotionIntensity ?? "medium",
        confidence: r.confidence,
        policyDecision: r.policyDecision,
        policyReason: r.policyReason,
        policyNote: r.categoryMaster?.policy_note ?? null,
        sensitive: r.categoryMaster?.sensitive ?? false,
        departmentName: r.department?.department_name ?? null,
        duplicateGroup: r.cluster
          ? {
              clusterId: r.cluster.id,
              reportCount: r.cluster.reportCount,
              clusterStatus: r.cluster.status,
              isDuplicate: r.cluster.reportCount > 1,
            }
          : null,
        slaDueAt: r.slaDueAt,
        slaRisk: slaRiskBand,
        breachRisk: r.breachRiskScore ?? null,
        breachRiskBand: slaRiskBand,
        breachRiskLabel: BREACH_RISK_UNVERIFIED_LABEL,
        breachRiskFormula: BREACH_RISK_FORMULA_DOC,
        chronicRecurrence: r.chronicRecurrence,
        disputeCount: r.disputeCount,
        needsManualReview: r.needsManualReview,
        inHumanReviewQueue,
        traceId: r.traceId,
        traceUrl: buildLangfuseTraceUrl(r.traceId),
        imageAnalysis: parseStoredImageAnalysis(
          typeof safe.imageAnalysis === "string"
            ? safe.imageAnalysis
            : r.imageAnalysis
        ),
        retrievedCases: safe.ragEvidence,
        statusUpdates: r.statusUpdates.map((u) => ({
          id: u.id,
          status: u.status,
          actor: u.actor,
          note: u.note,
          createdAt: u.createdAt,
        })),
        auditHistory: r.auditLogs.map((a) => ({
          id: a.id,
          actor: a.actor,
          userId: a.userId,
          action: a.action,
          reasoning: a.reasoning,
          metadata: a.metadata,
          timestamp: a.timestamp,
        })),
      };
    });

    return NextResponse.json({
      success: true,
      counts: {
        total: data.length,
        humanReview: data.filter((d) => d.inHumanReviewQueue).length,
        disputed: data.filter((d) => d.disputeCount > 0 || d.status === "REOPENED").length,
        highSlaRisk: data.filter((d) =>
          ["HIGH", "CRITICAL", "BREACHED"].includes(String(d.slaRisk))
        ).length,
      },
      data,
    });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    console.error("[Officer Queue API] GET Error:", error);
    return NextResponse.json(
      { success: false, error: "Failed to load officer queue" },
      { status: 500 }
    );
  }
}
