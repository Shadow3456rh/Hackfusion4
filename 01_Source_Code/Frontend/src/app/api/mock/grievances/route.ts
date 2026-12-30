import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db/prisma";
import { runGrievancePipeline } from "@/lib/agents/pipeline";
import { serializeReportForOfficer } from "@/lib/privacy/identity";
import { authErrorResponse, requireRole } from "@/lib/auth/session";

const CreateMockGrievanceSchema = z.object({
  complaintText: z.string().min(1),
  originalLanguage: z.string().default("en"),
  categoryId: z.string().optional(),
  category: z.string().optional(),
  subcategory: z.string().nullable().optional(),
  structuredDescription: z.string().optional(),
  locationText: z.string().nullable().optional(),
  taluka: z.string().nullable().optional(),
  lat: z.number().nullable().optional(),
  lng: z.number().nullable().optional(),
  severity: z.number().int().min(1).max(5).optional(),
  confidence: z.number().min(0).max(1).optional(),
  escalationFlag: z.boolean().default(false),
  safetyRisk: z.boolean().default(false),
  model: z.string().nullable().optional(),
  traceId: z.string().nullable().optional(),
  ragSupportsResolution: z.boolean().optional(),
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
    await requireRole("admin");
    const body = await request.json();
    const input = CreateMockGrievanceSchema.parse(body);

    const hasPreExtracted = Boolean(
      input.categoryId || input.category || input.structuredDescription
    );

    const result = await runGrievancePipeline({
      transcript: input.complaintText,
      originalLanguage: input.originalLanguage,
      gpsCoords:
        input.lat != null && input.lng != null
          ? { lat: input.lat, lng: input.lng }
          : null,
      locationText: input.locationText || input.taluka || null,
      traceId: input.traceId ?? null,
      citizenIdentity: input.citizenIdentity ?? null,
      skipClustering: true,
      ragOverride:
        input.ragSupportsResolution !== undefined
          ? { supportsResolution: input.ragSupportsResolution }
          : undefined,
      preExtracted: hasPreExtracted
        ? {
            language: input.originalLanguage,
            categoryId: input.categoryId ?? null,
            category: input.category || "Uncategorized",
            subcategory: input.subcategory ?? null,
            confidence: input.confidence,
            model: input.model ?? "mock-agent",
            structuredDescription:
              input.structuredDescription || input.complaintText,
            citizenVoiceSummary: input.complaintText,
            locationText: input.locationText || input.taluka || null,
            severity: input.severity ?? 3,
            safetyRisk: input.safetyRisk,
            escalationFlag: input.escalationFlag,
          }
        : undefined,
    });

    return NextResponse.json(
      {
        success: true,
        data: {
          ...result.action.report,
          auditLogId: result.action.auditLogs[0]?.id ?? null,
          notificationId: result.action.notification?.id ?? null,
          webhookEventId: result.action.webhookEvent?.id ?? null,
          traceId: result.traceId,
          spans: result.spans,
        },
      },
      { status: 201 }
    );
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    if (error instanceof z.ZodError) {
      return NextResponse.json(
        { success: false, error: error.errors },
        { status: 400 }
      );
    }
    console.error("[Mock Grievances POST] Error:", error);
    return NextResponse.json(
      { success: false, error: "Internal server error" },
      { status: 500 }
    );
  }
}

export async function GET(request: NextRequest) {
  try {
    await requireRole("admin");
    const { searchParams } = new URL(request.url);
    const status = searchParams.get("status")?.trim();
    const categoryId = searchParams.get("categoryId")?.trim();
    const departmentId = searchParams.get("departmentId")?.trim();

    const reports = await prisma.report.findMany({
      where: {
        ...(status ? { status } : {}),
        ...(categoryId ? { categoryId } : {}),
        ...(departmentId ? { departmentId } : {}),
      },
      orderBy: { createdAt: "desc" },
      take: 100,
      include: {
        categoryMaster: true,
        department: true,
        citizenIdentity: true,
      },
    });

    const serialized = reports.map((r) => serializeReportForOfficer(r));

    return NextResponse.json({
      success: true,
      count: serialized.length,
      data: serialized,
    });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    console.error("[Mock Grievances GET] Error:", error);
    return NextResponse.json(
      { success: false, error: "Internal server error" },
      { status: 500 }
    );
  }
}
