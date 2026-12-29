import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db/prisma";
import { authErrorResponse, requireAdmin } from "@/lib/auth/session";
import { checkPermissionViaRust } from "@/lib/rust/authz";
import { recordSecurityEvent } from "@/lib/security/prompt-guard";
import { recomputeAndSyncWorkOrderStates } from "@/lib/workflow/work-orders";
import { emitOverviewChange } from "@/lib/realtime/overview-bus";

const ReviewSchema = z.object({
  decision: z.enum(["APPROVED", "REJECTED", "MORE_EVIDENCE_REQUESTED"]),
  notes: z.string().trim().min(2).max(1000),
});

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const admin = await requireAdmin();
    const { id } = await params;
    const raw = await request.json().catch(() => null);
    const parsed = ReviewSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        { success: false, error: parsed.error.errors.map((e) => e.message).join("; ") },
        { status: 400 }
      );
    }

    const existing = await prisma.repairVerification.findUnique({ where: { id } });
    if (!existing) {
      return NextResponse.json({ success: false, error: "Verification record not found" }, { status: 404 });
    }

    // Strict anti-self-approval rule enforced via Rust authz module
    const perm = await checkPermissionViaRust({
      role: admin.role,
      isActive: admin.isActive,
      userId: admin.id,
      action: "approve_repair_evidence",
      evidenceSubmittedByUserId: existing.submittedByUserId,
    });
    if (!perm.allowed) {
      await recordSecurityEvent({
        reportId: existing.reportId,
        actorUserId: admin.id,
        actorRole: admin.role,
        eventType: "SELF_APPROVAL_BLOCKED",
        severity: "HIGH",
        blockedAction: "approve_repair_evidence",
        sanitizedNote: "Blocked self-approval attempt on submitted repair verification evidence.",
      });
      return NextResponse.json({ success: false, error: perm.reason }, { status: 403 });
    }

    const updated = await prisma.$transaction(async (tx) => {
      const rec = await tx.repairVerification.update({
        where: { id },
        data: {
          reviewerDecision: parsed.data.decision,
          reviewerUserId: admin.id,
          reviewerNotes: parsed.data.notes,
          reviewedAt: new Date(),
        },
      });

      if (existing.workOrderId) {
        await tx.workOrder.update({
          where: { id: existing.workOrderId },
          data: {
            status:
              parsed.data.decision === "APPROVED"
                ? "COMPLETED"
                : parsed.data.decision === "REJECTED"
                  ? "IN_PROGRESS"
                  : "AWAITING_VERIFICATION",
            ...(parsed.data.decision === "APPROVED" ? { completedAt: new Date() } : {}),
          },
        });
      }

      await tx.auditLog.create({
        data: {
          grievanceId: existing.reportId,
          actor: "HUMAN_OFFICER",
          userId: admin.id,
          action: `REPAIR_VERIFICATION_${parsed.data.decision}`,
          reasoning: parsed.data.notes,
          metadata: JSON.stringify({ verificationId: id }),
        },
      });

      return rec;
    });

    if (existing.workOrderId && parsed.data.decision === "APPROVED") {
      await recomputeAndSyncWorkOrderStates(existing.reportId);
    }

    emitOverviewChange("REPORT_UPDATED", existing.reportId);
    return NextResponse.json({ success: true, data: updated });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    console.error("[RepairVerification Review POST] Error:", error);
    return NextResponse.json({ success: false, error: "Review failed" }, { status: 500 });
  }
}
