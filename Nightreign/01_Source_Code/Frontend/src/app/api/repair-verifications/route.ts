import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db/prisma";
import { authErrorResponse, requireOfficer, requireUser } from "@/lib/auth/session";
import { isAdminRole, isOfficerRole } from "@/lib/auth/roles";
import { runRepairVerificationPipeline } from "@/lib/verification/repair-verifier";

const SubmitVerificationSchema = z.object({
  reportId: z.string().min(1),
  workOrderId: z.string().optional().nullable(),
  beforePhotoUrl: z.string().optional().nullable(),
  afterPhotoUrl: z.string().min(1),
  repairRemarks: z.string().trim().min(3).max(1000),
  captureLat: z.number().min(-90).max(90).optional().nullable(),
  captureLng: z.number().min(-180).max(180).optional().nullable(),
  capturedAt: z.string().datetime().optional().nullable(),
  exifPresent: z.boolean().optional().default(false),
});

export async function GET(request: NextRequest) {
  try {
    const user = await requireUser();
    const reportId = request.nextUrl.searchParams.get("reportId")?.trim();
    if (!reportId) {
      return NextResponse.json({ success: false, error: "reportId is required" }, { status: 400 });
    }
    const report = await prisma.report.findFirst({
      where: { OR: [{ id: reportId }, { trackingRef: reportId }] },
      select: { id: true, userId: true, assignedOfficerId: true },
    });
    if (!report) {
      return NextResponse.json({ success: false, error: "Report not found" }, { status: 404 });
    }
    if (
      !isAdminRole(user.role) &&
      !(isOfficerRole(user.role) && report.assignedOfficerId === user.id) &&
      report.userId !== user.id
    ) {
      return NextResponse.json({ success: false, error: "Forbidden" }, { status: 403 });
    }

    const items = await prisma.repairVerification.findMany({
      where: { reportId: report.id },
      orderBy: { createdAt: "desc" },
    });
    return NextResponse.json({ success: true, data: items });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    console.error("[RepairVerification GET] Error:", error);
    return NextResponse.json({ success: false, error: "Failed to load verifications" }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const user = await requireOfficer();
    const raw = await request.json().catch(() => null);
    const parsed = SubmitVerificationSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        { success: false, error: parsed.error.errors.map((e) => e.message).join("; ") },
        { status: 400 }
      );
    }

    const report = await prisma.report.findFirst({
      where: { OR: [{ id: parsed.data.reportId }, { trackingRef: parsed.data.reportId }] },
      include: { workOrders: { select: { assignedOfficerId: true } } },
    });
    if (!report) {
      return NextResponse.json({ success: false, error: "Report not found" }, { status: 404 });
    }

    if (
      !isAdminRole(user.role) &&
      report.assignedOfficerId !== user.id &&
      !report.workOrders.some((w) => w.assignedOfficerId === user.id)
    ) {
      return NextResponse.json(
        { success: false, error: "Forbidden: you are not assigned to this report." },
        { status: 403 }
      );
    }

    const result = await runRepairVerificationPipeline({
      reportId: report.id,
      workOrderId: parsed.data.workOrderId ?? null,
      submittedByUserId: user.id,
      beforePhotoUrl: parsed.data.beforePhotoUrl ?? null,
      afterPhotoUrl: parsed.data.afterPhotoUrl,
      repairRemarks: parsed.data.repairRemarks,
      captureLat: parsed.data.captureLat ?? null,
      captureLng: parsed.data.captureLng ?? null,
      capturedAt: parsed.data.capturedAt ? new Date(parsed.data.capturedAt) : null,
      exifPresent: parsed.data.exifPresent,
    });

    return NextResponse.json({ success: true, data: result }, { status: 201 });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    console.error("[RepairVerification POST] Error:", error);
    return NextResponse.json({ success: false, error: "Failed to verify repair evidence" }, { status: 500 });
  }
}
