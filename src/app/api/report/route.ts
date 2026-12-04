import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db/prisma";
import { runGrievancePipeline } from "@/lib/agents/pipeline";
import { computeBreachRisk } from "@/lib/grievances/policy";
import {
  BREACH_RISK_FORMULA_DOC,
  BREACH_RISK_UNVERIFIED_LABEL,
} from "@/lib/sla/predictor";
import { buildLangfuseTraceUrl } from "@/lib/observability/langfuse";
import { serializeReportForOfficer } from "@/lib/privacy/identity";
import { z } from "zod";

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
  citizenIdentity: z
    .object({
      name: z.string().nullable().optional(),
      phone: z.string().nullable().optional(),
      email: z.string().nullable().optional(),
    })
    .optional(),
});

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const data = ReportSubmitSchema.parse(body);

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
      traceId: data.traceId ?? null,
      citizenIdentity: data.citizenIdentity ?? null,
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

    return NextResponse.json({
      success: true,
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
    if (error instanceof z.ZodError) {
      return NextResponse.json(
        { success: false, error: error.errors },
        { status: 400 }
      );
    }
    console.error("[Report API] Error:", error);
    return NextResponse.json(
      { success: false, error: "Internal server error" },
      { status: 500 }
    );
  }
}

export async function GET() {
  try {
    const reports = await prisma.report.findMany({
      orderBy: { createdAt: "desc" },
      include: {
        statusUpdates: { orderBy: { createdAt: "desc" } },
        auditLogs: { orderBy: { timestamp: "desc" } },
        cluster: true,
        categoryMaster: true,
        department: true,
        citizenIdentity: true,
      },
    });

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

    return NextResponse.json({ success: true, data: formatted });
  } catch (error) {
    console.error("[Report API] GET Error:", error);
    return NextResponse.json(
      { success: false, error: "Internal server error" },
      { status: 500 }
    );
  }
}
