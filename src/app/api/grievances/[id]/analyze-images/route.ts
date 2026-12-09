import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db/prisma";
import { writeAudit } from "@/lib/audit/audit";
import {
  analyzeComplaintImages,
  parseStoredImageAnalysis,
} from "@/lib/ai/image-analysis";
import {
  flushLangfuse,
  startGrievanceTrace,
  withSpan,
} from "@/lib/observability/langfuse";
import { authErrorResponse, requireRole } from "@/lib/auth/session";

function safeParsePhotoUrls(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((u): u is string => typeof u === "string" && u.trim().length > 0)
      : [];
  } catch {
    return [];
  }
}

export async function POST(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const admin = await requireRole("admin");
    const { id } = await params;

    const report = await prisma.report.findFirst({
      where: { OR: [{ id }, { trackingRef: id }] },
    });

    if (!report) {
      return NextResponse.json(
        { success: false, error: "Grievance report not found" },
        { status: 404 }
      );
    }

    const photoUrls = safeParsePhotoUrls(report.photoUrls);
    if (photoUrls.length === 0) {
      return NextResponse.json(
        { success: false, error: "No uploaded images found on this grievance." },
        { status: 400 }
      );
    }

    const trace = startGrievanceTrace(report.trackingRef, {
      name: "grievance-image-verification",
      input: { reportId: report.id, photoCount: photoUrls.length, triggeredBy: admin.id },
    });

    const analysis = await withSpan(
      trace,
      "ImageVerification",
      () =>
        analyzeComplaintImages({
          photoUrls,
          complaintText: report.originalText,
          structuredDescription: report.structuredDescription,
          category: report.category,
          subcategory: report.subcategory,
          locationText: report.locationText,
          trace,
        }),
      { reportId: report.id, photoCount: photoUrls.length }
    );

    if (!analysis) {
      await flushLangfuse();
      return NextResponse.json(
        { success: false, error: "Could not inspect uploaded images." },
        { status: 400 }
      );
    }

    const serialized = JSON.stringify(analysis);
    await prisma.$transaction(async (tx) => {
      await tx.report.update({
        where: { id: report.id },
        data: {
          imageAnalysis: serialized,
          ...(analysis.overallMatch === "MISMATCH"
            ? { needsManualReview: true }
            : {}),
        },
      });

      await writeAudit(
        {
          actor: "HUMAN_OFFICER",
          userId: admin.id,
          model: analysis.model,
          confidence: analysis.confidence,
          action: "IMAGE_VERIFICATION",
          grievanceId: report.id,
          reasoning: `Officer triggered AI image check: overallMatch=${analysis.overallMatch}, confidence=${analysis.confidence.toFixed(2)}. ${analysis.verificationSummary}`,
          metadata: {
            overallMatch: analysis.overallMatch,
            label: analysis.label,
            traceId: trace.traceId,
          },
        },
        tx
      );
    });

    await flushLangfuse();

    return NextResponse.json({
      success: true,
      data: parseStoredImageAnalysis(serialized) ?? analysis,
      meta: { traceId: trace.traceId, langfuseEnabled: trace.enabled },
    });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    console.error("[Analyze Images API] Error:", error);
    return NextResponse.json(
      { success: false, error: "Failed to analyze uploaded images" },
      { status: 500 }
    );
  }
}
