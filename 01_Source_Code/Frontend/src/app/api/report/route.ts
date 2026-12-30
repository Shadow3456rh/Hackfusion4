import { after, NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";
import { runGrievancePipeline } from "@/lib/agents/pipeline";
import { computeBreachRisk } from "@/lib/grievances/policy";
import {
  BREACH_RISK_FORMULA_DOC,
  BREACH_RISK_UNVERIFIED_LABEL,
} from "@/lib/sla/predictor";
import { buildLangfuseTraceUrl } from "@/lib/observability/langfuse";
import { serializeReportForOfficer } from "@/lib/privacy/identity";
import { isAdminRole, isOfficerRole } from "@/lib/auth/roles";
import { authErrorResponse, canAccessReport, requireUser } from "@/lib/auth/session";
import { emitOverviewChange } from "@/lib/realtime/overview-bus";
import { z } from "zod";

export const maxDuration = 60;

const ReportSubmitSchema = z.object({
  originalText: z.string().min(1),
  originalLanguage: z.string().default("en"),
  translatedText: z.string().nullable().optional(),
  categoryId: z.string().nullable().optional(),
  category: z.string().optional(),
  subcategory: z.string().nullable().optional(),
  confidence: z.number().min(0).max(1).optional(),
  model: z.string().nullable().optional(),
  traceId: z.string().nullable().optional(),
  summary: z.string().nullable().optional(),
  structuredDescription: z.string().optional(),
  structuredDescriptionHi: z.string().nullable().optional(),
  structuredDescriptionMr: z.string().nullable().optional(),
  citizenVoiceSummary: z.string().nullable().optional(),
  locationText: z.string().nullable().optional(),
  lat: z.number().nullable().optional(),
  lng: z.number().nullable().optional(),
  address: z.string().nullable().optional(),
  durationText: z.string().nullable().optional(),
  severity: z.number().int().min(1).max(5).default(3),
  urgencyReason: z.string().nullable().optional(),
  sentiment: z.string().nullable().optional(),
  emotionTags: z.array(z.string()).default([]),
  emotionIntensity: z.string().nullable().optional(),
  abusiveLanguage: z.boolean().default(false),
  escalationFlag: z.boolean().default(false),
  toneRewriteNote: z.string().nullable().optional(),
  safetyRisk: z.boolean().default(false),
  needsManualReview: z.boolean().default(false),
  photoUrls: z.array(z.string()).default([]),
  customFields: z.record(z.unknown()).optional().default({}),
  keepAnonymous: z.boolean().optional().default(false),
  idempotencyKey: z.string().trim().min(8).max(128).optional(),
});

export async function POST(request: NextRequest) {
  let parsedIdempotencyKey: string | null = null;
  try {
    const currentUser = await requireUser();
    const body = await request.json();
    const data = ReportSubmitSchema.parse(body);
    parsedIdempotencyKey = data.idempotencyKey ?? null;

    // Extension 05: Idempotent submission replay protection
    if (data.idempotencyKey) {
      const existing = await prisma.report.findUnique({
        where: { idempotencyKey: data.idempotencyKey },
      });
      if (existing) {
        return NextResponse.json({
          success: true,
          idempotentReplay: true,
          data: {
            id: existing.id,
            trackingRef: existing.trackingRef,
            traceId: existing.traceId,
            policyDecision: existing.policyDecision,
            policyReason: existing.policyReason,
            confidence: existing.confidence,
            identityHidden: existing.identityHidden,
          },
        });
      }
    }

    const resolvedCitizenIdentity = {
      name: currentUser.fullName ?? null,
      email: currentUser.email ?? null,
      phone: currentUser.phone ?? null,
    };

    const hasPreExtracted = Boolean(
      data.structuredDescription || data.category || data.categoryId
    );

    const result = await runGrievancePipeline({
      transcript: data.originalText,
      originalLanguage: data.originalLanguage,
      gpsCoords:
        data.lat != null && data.lng != null
          ? { lat: data.lat, lng: data.lng }
          : null,
      locationText: data.locationText ?? null,
      address: data.address ?? null,
      photoUrls: data.photoUrls,
      customFields: data.customFields,
      idempotencyKey: data.idempotencyKey ?? null,
      traceId: data.traceId ?? null,
      citizenIdentity: resolvedCitizenIdentity,
      userId: currentUser.id,
      keepAnonymous: Boolean(data.keepAnonymous),
      deferPostCommit: true,
      preExtracted: hasPreExtracted
        ? {
            language: data.originalLanguage,
            categoryId: data.categoryId ?? null,
            category: data.category || "Uncategorized",
            subcategory: data.subcategory ?? null,
            confidence: data.confidence,
            model: data.model ?? null,
            translatedText: data.translatedText ?? null,
            summary: data.summary ?? null,
            structuredDescription:
              data.structuredDescription || data.originalText,
            structuredDescriptionHi: data.structuredDescriptionHi ?? null,
            structuredDescriptionMr: data.structuredDescriptionMr ?? null,
            citizenVoiceSummary:
              data.citizenVoiceSummary || data.originalText,
            locationText: data.locationText ?? null,
            durationText: data.durationText ?? null,
            severity: data.severity,
            urgencyReason: data.urgencyReason ?? null,
            sentiment: data.sentiment ?? null,
            emotionTags: data.emotionTags,
            emotionIntensity:
              (data.emotionIntensity as "low" | "medium" | "high" | undefined) ??
              "medium",
            abusiveLanguage: data.abusiveLanguage,
            escalationFlag: data.escalationFlag,
            toneRewriteNote: data.toneRewriteNote ?? null,
            safetyRisk: data.safetyRisk,
            needsManualReview: data.needsManualReview,
          }
        : undefined,
    });

    emitOverviewChange("REPORT_CREATED", result.id);

    after(async () => {
      try {
        await result.runPostCommitTasks();
        if (!result.idempotentReplay) {
          emitOverviewChange("REPORT_UPDATED", result.id);
        }
      } catch (err) {
        console.warn("[Report API] Post-commit background task failed:", err);
      }
    });

    return NextResponse.json({
      success: true,
      ...(result.idempotentReplay ? { idempotentReplay: true } : {}),
      data: {
        id: result.id,
        trackingRef: result.trackingRef,
        traceId: result.traceId,
        policyDecision: result.decision.policyDecision,
        policyReason: result.decision.policyReason,
        confidence: result.intake.confidence,
        identityHidden: result.decision.identityHidden,
        spans: result.spans,
        langfuse: result.langfuse,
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
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002" &&
      parsedIdempotencyKey
    ) {
      const existing = await prisma.report.findUnique({
        where: { idempotencyKey: parsedIdempotencyKey },
      });
      if (existing) {
        return NextResponse.json({
          success: true,
          idempotentReplay: true,
          data: {
            id: existing.id,
            trackingRef: existing.trackingRef,
            traceId: existing.traceId,
            policyDecision: existing.policyDecision,
            policyReason: existing.policyReason,
            confidence: existing.confidence,
            identityHidden: existing.identityHidden,
          },
        });
      }
    }
    console.error("[Report API] Error:", error);
    return NextResponse.json(
      { success: false, error: "Internal server error" },
      { status: 500 }
    );
  }
}

export async function GET(request: NextRequest) {
  try {
    const currentUser = await requireUser();
    const { searchParams } = new URL(request.url);
    const lookupId = searchParams.get("id")?.trim();
    const lookupRef = searchParams.get("trackingRef")?.trim();

    if (lookupId || lookupRef) {
      const existing = await prisma.report.findFirst({
        where: lookupId ? { id: lookupId } : { trackingRef: lookupRef! },
        include: {
          statusUpdates: { orderBy: { createdAt: "desc" } },
          auditLogs: { orderBy: { timestamp: "desc" } },
          policyApplications: { orderBy: { appliedAt: "desc" } },
          missingInfoRequests: { orderBy: { createdAt: "asc" } },
          cluster: true,
          categoryMaster: true,
          department: true,
          citizenIdentity: true,
        },
      });
      if (!existing) {
        return NextResponse.json(
          { success: false, error: "Grievance report not found" },
          { status: 404 }
        );
      }
      if (!canAccessReport(currentUser, {
        userId: existing.userId,
        assignedOfficerId: existing.assignedOfficerId,
      })) {
        return NextResponse.json(
          { success: false, error: "Forbidden: you do not have access to this report" },
          { status: 403 }
        );
      }
      const safe = serializeReportForOfficer({
        ...existing,
        emotionTags: JSON.parse(existing.emotionTags),
        photoUrls: JSON.parse(existing.photoUrls),
        ragEvidence: existing.ragEvidence ? JSON.parse(existing.ragEvidence) : [],
      });
      return NextResponse.json({
        success: true,
        data: {
          ...safe,
          aiSummaryLabel: "AI-generated, unverified",
          policyNote: existing.categoryMaster?.policy_note ?? null,
          sensitive: existing.categoryMaster?.sensitive ?? false,
          slaRisk: existing.breachRisk || computeBreachRisk(existing.slaDueAt, existing.status),
          breachRiskScore: existing.breachRiskScore,
          breachRiskLabel: BREACH_RISK_UNVERIFIED_LABEL,
          breachRiskFormula: BREACH_RISK_FORMULA_DOC,
          chronicRecurrence: existing.chronicRecurrence,
          traceUrl: buildLangfuseTraceUrl(existing.traceId),
        },
      });
    }

    // Backend query-level Rejected filter & role-scoped visibility
    // - default: exclude rejected reports
    // - ?rejected=only: show ONLY rejected reports
    // - ?rejected=include: include both
    const rejectedMode = (searchParams.get("rejected") || "exclude").toLowerCase();
    const searchQuery = (searchParams.get("search") || "").trim();
    const pageRaw = Number(searchParams.get("page") || 0);
    const pageSizeRaw = Number(searchParams.get("pageSize") || 0);

    const roleWhere: Record<string, unknown> = isAdminRole(currentUser.role)
      ? {}
      : isOfficerRole(currentUser.role)
        ? {
            OR: [
              { assignedOfficerId: currentUser.id },
              { workOrders: { some: { assignedOfficerId: currentUser.id } } },
            ],
          }
        : { userId: currentUser.id };

    const rejectedCondition = {
      OR: [
        { rejectedAt: { not: null } },
        { policyReason: "OFFICER_REJECTED" },
        { status: "REJECTED" },
      ],
    };

    const andConditions: Record<string, unknown>[] = [];
    if (Object.keys(roleWhere).length > 0) andConditions.push(roleWhere);
    if (rejectedMode === "only") {
      andConditions.push(rejectedCondition);
    } else if (rejectedMode !== "include" && isAdminRole(currentUser.role)) {
      andConditions.push({ NOT: rejectedCondition });
    }
    if (searchQuery) {
      andConditions.push({
        OR: [
          { trackingRef: { contains: searchQuery, mode: "insensitive" } },
          { category: { contains: searchQuery, mode: "insensitive" } },
          { structuredDescription: { contains: searchQuery, mode: "insensitive" } },
          { locationText: { contains: searchQuery, mode: "insensitive" } },
        ],
      });
    }

    const finalWhere = andConditions.length > 0 ? { AND: andConditions } : undefined;
    const usePagination =
      Number.isFinite(pageRaw) && pageRaw > 0 && Number.isFinite(pageSizeRaw) && pageSizeRaw > 0;
    const pageSize = usePagination ? Math.min(200, Math.max(1, Math.floor(pageSizeRaw))) : 0;
    const page = usePagination ? Math.floor(pageRaw) : 1;

    const [reports, totalCount] = await Promise.all([
      prisma.report.findMany({
        where: finalWhere,
        orderBy: { createdAt: "desc" },
        ...(usePagination ? { skip: (page - 1) * pageSize, take: pageSize } : {}),
        include: {
          statusUpdates: { orderBy: { createdAt: "desc" } },
          auditLogs: { orderBy: { timestamp: "desc" } },
          policyApplications: { orderBy: { appliedAt: "desc" } },
          missingInfoRequests: { orderBy: { createdAt: "asc" } },
          assignments: { orderBy: { assignedAt: "desc" }, take: 10 },
          workOrders: {
            include: {
              dependencies: {
                include: {
                  dependsOnWorkOrder: {
                    select: { id: true, title: true, status: true },
                  },
                },
              },
            },
            orderBy: { createdAt: "asc" },
          },
          repairVerifications: { orderBy: { createdAt: "desc" }, take: 5 },
          escalationEvents: { orderBy: { createdAt: "desc" }, take: 10 },
          cluster: true,
          categoryMaster: true,
          department: true,
          citizenIdentity: true,
        },
      }),
      prisma.report.count({ where: finalWhere }),
    ]);

    const formatted = reports.map((r) => {
      const safe = serializeReportForOfficer({
        ...r,
        emotionTags: JSON.parse(r.emotionTags),
        photoUrls: JSON.parse(r.photoUrls),
        ragEvidence: r.ragEvidence ? JSON.parse(r.ragEvidence) : [],
      });
      return {
        ...safe,
        aiSummaryLabel: "AI-generated, unverified",
        policyNote: r.categoryMaster?.policy_note ?? null,
        sensitive: r.categoryMaster?.sensitive ?? false,
        slaRisk: r.breachRisk || computeBreachRisk(r.slaDueAt, r.status),
        breachRiskScore: r.breachRiskScore,
        breachRiskLabel: BREACH_RISK_UNVERIFIED_LABEL,
        breachRiskFormula: BREACH_RISK_FORMULA_DOC,
        chronicRecurrence: r.chronicRecurrence,
        traceUrl: buildLangfuseTraceUrl(r.traceId),
      };
    });

    return NextResponse.json({
      success: true,
      data: formatted,
      meta: {
        total: totalCount,
        page,
        pageSize: usePagination ? pageSize : totalCount,
        rejectedMode,
      },
    });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    console.error("[Report API] GET Error:", error);
    return NextResponse.json(
      { success: false, error: "Internal server error" },
      { status: 500 }
    );
  }
}
