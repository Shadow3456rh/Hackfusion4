import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { authErrorResponse, requireAdmin } from "@/lib/auth/session";
import { isSuperAdminRole } from "@/lib/auth/roles";
import { transferWorkOrderDepartment } from "@/lib/workflow/work-orders";

const TransferSchema = z.object({
  toDepartmentId: z.string().trim().min(1),
  reason: z.string().trim().min(3).max(500),
  forceAdminOverride: z.boolean().optional().default(false),
});

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const admin = await requireAdmin();
    const { id } = await params;
    const raw = await request.json().catch(() => null);
    const parsed = TransferSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        { success: false, error: parsed.error.errors.map((e) => e.message).join("; ") },
        { status: 400 }
      );
    }

    const res = await transferWorkOrderDepartment({
      workOrderId: id,
      toDepartmentId: parsed.data.toDepartmentId,
      reason: parsed.data.reason,
      actorUserId: admin.id,
      actorEmail: admin.email,
      forceAdminOverride: parsed.data.forceAdminOverride && isSuperAdminRole(admin.role),
    });

    if (!res.ok) {
      return NextResponse.json(
        {
          success: false,
          error: res.error,
          loopDetected: "loopDetected" in res ? res.loopDetected : false,
          escalatedTo: "escalatedTo" in res ? res.escalatedTo : undefined,
        },
        { status: res.statusCode }
      );
    }

    return NextResponse.json({ success: true, data: res.workOrder });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    console.error("[WorkOrder Transfer POST] Error:", error);
    return NextResponse.json({ success: false, error: "Transfer failed" }, { status: 500 });
  }
}
