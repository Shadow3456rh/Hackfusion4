import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db/prisma";
import { parseStatusQuery, generateStatusResponse } from "@/lib/ai/status";
import { checkRateLimitAsync } from "@/lib/utils/rateLimit";
import {
  flushLangfuse,
  startGrievanceTrace,
  withSpan,
} from "@/lib/observability/langfuse";
import { serializeReportForOfficer } from "@/lib/privacy/identity";
import { isStaffRole } from "@/lib/auth/roles";
import { authErrorResponse, requireUser } from "@/lib/auth/session";
import { getTalukas } from "@/lib/catalog/categories";
import {
  isDeterministicStatusEnabled,
  parseStatusQueryViaRust,
  renderStatusResponseViaRust,
} from "@/lib/rust/ml";

export async function POST(request: NextRequest) {
  try {
    const currentUser = await requireUser();
    const ip = request.headers.get("x-forwarded-for") || "local";
    const rl = await checkRateLimitAsync(`status:${currentUser.id}:${ip}`, 30, 60_000);
    if (!rl.allowed) {
      return NextResponse.json(
        { success: false, error: "Too many requests. Please wait a moment." },
        { status: 429 }
      );
    }
    const body = await request.json();
    const { query } = body as { query: string };

    if (!query || query.trim().length === 0) {
      return NextResponse.json(
        { success: false, error: "Query is required" },
        { status: 400 }
      );
    }

    const trace = startGrievanceTrace("status-query", {
      name: "status-lookup-pipeline",
      input: { query },
    });

    let parsed;
    try {
      if (isDeterministicStatusEnabled()) {
        const talukas = await getTalukas().catch(() => [] as string[]);
        const det = await parseStatusQueryViaRust(query, talukas);
        if (det && det.resolvedDeterministically) {
          parsed = {
            trackingRef: det.trackingRef,
            issueDescription: det.issueDescription,
            area: det.area,
            language: det.language,
          };
        }
      }
      if (!parsed) {
        parsed = await withSpan(trace, "parse-status-query", () =>
          parseStatusQuery(query)
        );
      }
    } catch {
      const refMatch = query.match(/CL-\d{4}-[A-Z]{3}-\d{5}/i);
      parsed = {
        trackingRef: refMatch ? refMatch[0].toUpperCase() : null,
        issueDescription: query,
        area: null,
        language: "en",
      };
    }

    let report;

    if (parsed.trackingRef) {
      const foundByRef = await prisma.report.findUnique({
        where: { trackingRef: parsed.trackingRef },
        include: {
          statusUpdates: { orderBy: { createdAt: "desc" } },
          cluster: true,
          categoryMaster: true,
          citizenIdentity: true,
        },
      });
      if (
        foundByRef &&
        !isStaffRole(currentUser.role) &&
        foundByRef.userId !== currentUser.id
      ) {
        await flushLangfuse();
        return NextResponse.json(
          {
            success: false,
            error: "Forbidden: you can only track your own reports.",
          },
          { status: 403 }
        );
      }
      report = foundByRef;
    }

    if (!report && (parsed.issueDescription || parsed.area)) {
      const where: Record<string, unknown> = {};
      if (!isStaffRole(currentUser.role)) {
        where.userId = currentUser.id;
      }
      if (parsed.area) {
        where.locationText = { contains: parsed.area };
      }
      const reports = await prisma.report.findMany({
        where: where as never,
        orderBy: { createdAt: "desc" },
        take: 5,
        include: {
          statusUpdates: { orderBy: { createdAt: "desc" } },
          cluster: true,
          categoryMaster: true,
          citizenIdentity: true,
        },
      });

      if (reports.length === 1) {
        report = reports[0];
      } else if (reports.length > 1) {
        await flushLangfuse();
        return NextResponse.json({
          success: true,
          data: {
            multipleMatches: true,
            matches: reports.map((r) => ({
              trackingRef: r.trackingRef,
              category: r.category,
              locationText: r.locationText,
              status: r.status,
              createdAt: r.createdAt,
            })),
            message:
              parsed.language === "hi"
                ? "Kai reports mile hain. Kya aap apna tracking number bata sakte hain?"
                : parsed.language === "mr"
                ? "अनेक रिपोर्ट सापडले. कृपया तुमचा ट्रॅकिंग नंबर सांगा."
                : "Multiple reports found. Can you provide your tracking reference number?",
          },
        });
      }
    }

    if (!report) {
      await flushLangfuse();
      const notFound =
        parsed.language === "hi"
          ? "Maaf kijiye, yeh report nahi mila. Kya aap apna tracking number check kar sakte hain?"
          : parsed.language === "mr"
          ? "क्षमा करा, हा रिपोर्ट सापडला नाही. कृपया तुमचा ट्रॅकिंग नंबर तपासा."
          : "Sorry, we couldn't find that report. Please check your tracking reference number.";

      return NextResponse.json({
        success: true,
        data: { response: notFound, found: false },
      });
    }

    try {
      let renderedText: string | null = null;
      if (isDeterministicStatusEnabled()) {
        renderedText = await renderStatusResponseViaRust({
          language: parsed.language || "en",
          trackingRef: report.trackingRef,
          status: report.status,
          category: report.category,
          locationText: report.locationText,
          clusterReportCount: report.cluster?.reportCount,
          lastStatusNote: report.statusUpdates[0]?.note ?? null,
        });
      }

      const statusResponse = renderedText
        ? { response: renderedText }
        : await withSpan(trace, "generate-status-response", () =>
            generateStatusResponse(parsed.language || "en", {
              trackingRef: report.trackingRef,
              status: report.status,
              category: report.category,
              locationText: report.locationText,
              structuredDescription: report.structuredDescription,
              createdAt: report.createdAt.toISOString(),
              clusterReportCount: report.cluster?.reportCount,
              lastStatusUpdate: report.statusUpdates[0]
                ? {
                    status: report.statusUpdates[0].status,
                    note: report.statusUpdates[0].note,
                    createdAt: report.statusUpdates[0].createdAt.toISOString(),
                  }
                : null,
            })
          );
      await flushLangfuse();

      const safeReport = serializeReportForOfficer({
        ...report,
        photoUrls: JSON.parse(report.photoUrls),
      });

      return NextResponse.json({
        success: true,
        data: {
          response: statusResponse.response,
          found: true,
          report: {
            id: safeReport.id,
            trackingRef: safeReport.trackingRef,
            status: safeReport.status,
            category: safeReport.category,
            locationText: safeReport.locationText,
            structuredDescription: safeReport.structuredDescription,
            severity: safeReport.severity,
            disputeCount: safeReport.disputeCount,
            sensitive: report.categoryMaster?.sensitive ?? false,
            createdAt: safeReport.createdAt,
            clusterReportCount: report.cluster?.reportCount || 1,
            statusUpdates: report.statusUpdates,
            photoUrls: safeReport.photoUrls,
            identityHidden: safeReport.identityHidden,
          },
        },
      });
    } catch {
      await flushLangfuse();
      const safeReport = serializeReportForOfficer({
        ...report,
        photoUrls: JSON.parse(report.photoUrls),
      });
      return NextResponse.json({
        success: true,
        data: {
          found: true,
          response: `Your report ${safeReport.trackingRef} is currently: ${safeReport.status.replace("_", " ")}`,
          report: {
            id: safeReport.id,
            trackingRef: safeReport.trackingRef,
            status: safeReport.status,
            category: safeReport.category,
            locationText: safeReport.locationText,
            structuredDescription: safeReport.structuredDescription,
            severity: safeReport.severity,
            disputeCount: safeReport.disputeCount,
            sensitive: report.categoryMaster?.sensitive ?? false,
            createdAt: safeReport.createdAt,
            clusterReportCount: report.cluster?.reportCount || 1,
            statusUpdates: report.statusUpdates,
            photoUrls: safeReport.photoUrls,
            identityHidden: safeReport.identityHidden,
          },
        },
      });
    }
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    console.error("[Status API] Error:", error);
    return NextResponse.json(
      { success: false, error: "Internal server error" },
      { status: 500 }
    );
  }
}
