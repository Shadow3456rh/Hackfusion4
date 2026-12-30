import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { authErrorResponse, requireSuperadmin } from "@/lib/auth/session";
import { rollbackPolicyVersion } from "@/lib/policy/engine";

const RollbackSchema = z.object({
  targetVersionTag: z.string().trim().min(2),
  reason: z.string().trim().min(3, "Please provide a reason for rolling back."),
  categoryId: z.string().trim().min(1).optional(),
  idempotencyKey: z.string().trim().optional(),
});

export async function POST(request: NextRequest) {
  try {
    const admin = await requireSuperadmin();
    const raw = await request.json().catch(() => null);
    const parsed = RollbackSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        {
          success: false,
          error: parsed.error.issues[0]?.message || "Invalid rollback request.",
        },
        { status: 400 }
      );
    }

    const result = await rollbackPolicyVersion(parsed.data, {
      userId: admin.id,
      email: admin.email,
      role: admin.role,
    });

    if (!result.ok) {
      return NextResponse.json(
        {
          success: false,
          error: result.errors[0]?.message || "Rollback failed.",
          errors: result.errors,
          activeVersionTag: result.activeVersionTag,
        },
        { status: result.statusCode }
      );
    }

    return NextResponse.json({
      success: true,
      idempotentReplay: result.idempotentReplay,
      data: {
        policyVersion: result.policyVersion,
        migrationStats: result.migrationStats,
        diff: result.diff,
      },
    });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    console.error("[Policy Rollback API] Error:", error);
    return NextResponse.json(
      { success: false, error: "Failed to roll back policy version" },
      { status: 500 }
    );
  }
}
