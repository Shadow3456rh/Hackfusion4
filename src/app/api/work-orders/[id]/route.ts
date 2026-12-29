import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db/prisma";
import { authErrorResponse, requireOfficer } from "@/lib/auth/session";
import { isAdminRole } from "@/lib/auth/roles";
import { recomputeAndSyncWorkOrderStates } from "@/lib/workflow/work-orders";
import { emitOverviewChange } from "@/lib/realtime/overview-bus";

const UpdateWorkOrderSchema = z.object({
  status: z.enum([
    "PENDING",
    "READY",
    "BLOCKED",
    "IN_PROGRESS",
    "AWAITING_VERIFICATION",
    "COMPLETED",
    "ESCALATED",
  ]).optional(),
  progressNote: z.string().trim().max(1000).optional(),
  assignedOfficerId: z.string().uuid().nullable().optional(),
  evidenceUrls: z.array(z.string()).optional(),
});

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requireOfficer();
    const { id } = await params;
    const raw = await request.json().catch(() => null);
    const parsed = UpdateWorkOrderSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        { success: false, error: parsed.error.errors.map((e) => e.message).join("; ") },
        { status: 400 }
      );
    }

    const wo = await prisma.workOrder.findUnique({
      where: { id },
      include: {
        dependencies: {
          include: { dependsOnWorkOrder: { select: { id: true, title: true, status: true } } },
        },
      },
    });
    if (!wo) {
      return NextResponse.json({ success: false, error: "Work order not found" }, { status: 404 });
    }

    const isAdmin = isAdminRole(user.role);
    if (!isAdmin && wo.assignedOfficerId !== user.id) {
      return NextResponse.json(
        { success: false, error: "Forbidden: work order not assigned to you." },
        { status: 403 }
      );
    }

    if (parsed.data.status === "COMPLETED" && !isAdmin) {
      return NextResponse.json(
        {
          success: false,
          error: "Officers must submit work orders as AWAITING_VERIFICATION; Admins approve completion.",
        },
        { status: 403 }
      );
    }

    // Prevent premature execution of BLOCKED tasks
    const incompleteDeps = wo.dependencies.filter(
      (d) => d.dependsOnWorkOrder.status !== "COMPLETED"
    );
    if (
      parsed.data.status &&
      ["IN_PROGRESS", "AWAITING_VERIFICATION", "COMPLETED"].includes(parsed.data.status) &&
      incompleteDeps.length > 0
    ) {
      return NextResponse.json(
        {
          success: false,
          error: `Work order is BLOCKED by incomplete prerequisite(s): ${incompleteDeps
            .map((d) => `${d.dependsOnWorkOrder.title} (${d.dependsOnWorkOrder.status})`)
            .join(", ")}`,
        },
        { status: 409 }
      );
    }

    const meaningful =
      Boolean(parsed.data.progressNote) ||
      Boolean(parsed.data.evidenceUrls?.length) ||
      parsed.data.status === "IN_PROGRESS" ||
      parsed.data.status === "AWAITING_VERIFICATION" ||
      parsed.data.status === "COMPLETED";

    const updated = await prisma.workOrder.update({
      where: { id },
      data: {
        ...(parsed.data.status ? { status: parsed.data.status } : {}),
        ...(parsed.data.progressNote !== undefined ? { progressNote: parsed.data.progressNote } : {}),
        ...(isAdmin && parsed.data.assignedOfficerId !== undefined
          ? { assignedOfficerId: parsed.data.assignedOfficerId }
          : {}),
        ...(parsed.data.evidenceUrls ? { evidenceUrls: parsed.data.evidenceUrls } : {}),
        ...(meaningful ? { meaningfulProgress: true } : {}),
        ...(parsed.data.status === "COMPLETED" ? { completedAt: new Date() } : {}),
      },
    });

    // Automatically unlock downstream dependent tasks when prerequisite finishes
    const dag = await recomputeAndSyncWorkOrderStates(wo.reportId);
    emitOverviewChange("WORK_ORDER_CHANGED", wo.reportId);

    return NextResponse.json({
      success: true,
      data: { workOrder: updated, dag },
    });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    console.error("[WorkOrder PATCH] Error:", error);
    return NextResponse.json({ success: false, error: "Failed to update work order" }, { status: 500 });
  }
}
