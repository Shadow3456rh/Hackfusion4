import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db/prisma";
import { authErrorResponse, requireAdmin } from "@/lib/auth/session";
import { createWorkOrderWithDependencies } from "@/lib/workflow/work-orders";
import { emitOverviewChange } from "@/lib/realtime/overview-bus";

const InspectionActionSchema = z.object({
  patternId: z.string().min(1),
  action: z.enum(["APPROVE", "DISMISS"]),
  departmentId: z.string().optional(),
  assignedOfficerId: z.string().uuid().optional().nullable(),
  notes: z.string().trim().max(1000).optional(),
  dismissReason: z.string().trim().max(500).optional(),
});

export async function POST(request: NextRequest) {
  try {
    const admin = await requireAdmin();
    const raw = await request.json().catch(() => null);
    const parsed = InspectionActionSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        { success: false, error: parsed.error.errors.map((e) => e.message).join("; ") },
        { status: 400 }
      );
    }

    const pattern = await prisma.recurrencePattern.findUnique({
      where: { id: parsed.data.patternId },
    });
    if (!pattern) {
      return NextResponse.json({ success: false, error: "Recurrence pattern not found" }, { status: 404 });
    }

    if (parsed.data.action === "DISMISS") {
      if (!parsed.data.dismissReason || parsed.data.dismissReason.length < 3) {
        return NextResponse.json(
          { success: false, error: "Please provide a reason for dismissing this recommendation." },
          { status: 400 }
        );
      }
      const updated = await prisma.recurrencePattern.update({
        where: { id: pattern.id },
        data: {
          status: "DISMISSED",
          dismissReason: parsed.data.dismissReason,
        },
      });
      return NextResponse.json({ success: true, data: updated });
    }

    // APPROVE -> create linked PreventiveInspection + WorkOrder attached to first real supporting report
    const deptId = parsed.data.departmentId || "D001";
    const supportingReports = Array.isArray(pattern.supportingReportIds)
      ? (pattern.supportingReportIds as string[])
      : [];
    const anchorReportId = supportingReports[0] ?? null;

    let linkedWorkOrderId: string | null = null;
    if (anchorReportId) {
      const woRes = await createWorkOrderWithDependencies({
        reportId: anchorReportId,
        departmentId: deptId,
        assignedOfficerId: parsed.data.assignedOfficerId ?? null,
        title: `Preventive Inspection: ${pattern.primaryCategory} (${pattern.locality})`,
        description: parsed.data.notes || pattern.recommendedAction,
        required: false,
        createdByUserId: admin.id,
      });
      if (woRes.ok) {
        linkedWorkOrderId = woRes.workOrder.id;
      }
    }

    const inspection = await prisma.$transaction(async (tx) => {
      const rec = await tx.preventiveInspection.create({
        data: {
          patternId: pattern.id,
          workOrderId: linkedWorkOrderId,
          departmentId: deptId,
          assignedOfficerId: parsed.data.assignedOfficerId ?? null,
          title: `Preventive Inspection — ${pattern.locality}`,
          notes: parsed.data.notes || pattern.recommendedAction,
          status: "APPROVED",
          approvedByUserId: admin.id,
        },
      });
      await tx.recurrencePattern.update({
        where: { id: pattern.id },
        data: { status: "INSPECTION_APPROVED" },
      });
      return rec;
    });

    emitOverviewChange("WORK_ORDER_CHANGED", anchorReportId ?? undefined);
    return NextResponse.json({ success: true, data: inspection }, { status: 201 });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    console.error("[Admin Inspections POST] Error:", error);
    return NextResponse.json({ success: false, error: "Inspection action failed" }, { status: 500 });
  }
}
