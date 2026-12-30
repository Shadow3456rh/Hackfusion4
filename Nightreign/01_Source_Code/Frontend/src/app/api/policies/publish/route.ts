import { NextRequest, NextResponse } from "next/server";
import { authErrorResponse, requireSuperadmin } from "@/lib/auth/session";
import { publishPolicyVersion } from "@/lib/policy/engine";
import type { PolicyPublishProposal } from "@/lib/policy/types";

export async function POST(request: NextRequest) {
  try {
    const admin = await requireSuperadmin();
    const body = (await request.json().catch(() => null)) as PolicyPublishProposal | null;
    if (!body || typeof body !== "object") {
      return NextResponse.json(
        { success: false, error: "Invalid JSON payload." },
        { status: 400 }
      );
    }

    const result = await publishPolicyVersion(
      {
        targetVersionTag: String(body.targetVersionTag || ""),
        idempotencyKey: body.idempotencyKey,
        summary: body.summary,
        changeReason: body.changeReason,
        categoryRules: Array.isArray(body.categoryRules) ? body.categoryRules : [],
        schemaFields: Array.isArray(body.schemaFields) ? body.schemaFields : [],
      },
      {
        userId: admin.id,
        email: admin.email,
        role: admin.role,
      }
    );

    if (!result.ok) {
      return NextResponse.json(
        {
          success: false,
          error: result.errors[0]?.message || "Policy validation failed.",
          errors: result.errors,
          activeVersionTag: result.activeVersionTag,
        },
        { status: result.statusCode }
      );
    }

    return NextResponse.json(
      {
        success: true,
        idempotentReplay: result.idempotentReplay,
        data: {
          policyVersion: result.policyVersion,
          migrationStats: result.migrationStats,
          diff: result.diff,
        },
      },
      { status: result.statusCode }
    );
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    console.error("[Policy Publish API] Error:", error);
    return NextResponse.json(
      { success: false, error: "Failed to publish policy version" },
      { status: 500 }
    );
  }
}
