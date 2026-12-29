import { NextRequest, NextResponse } from "next/server";
import { authErrorResponse, requireSuperadmin } from "@/lib/auth/session";
import { previewPolicyImpact } from "@/lib/policy/engine";
import type { PolicyPublishProposal } from "@/lib/policy/types";

export async function POST(request: NextRequest) {
  try {
    await requireSuperadmin();
    const body = (await request.json().catch(() => null)) as PolicyPublishProposal | null;
    if (!body || typeof body !== "object") {
      return NextResponse.json(
        { success: false, error: "Invalid JSON payload." },
        { status: 400 }
      );
    }

    const preview = await previewPolicyImpact({
      targetVersionTag: String(body.targetVersionTag || ""),
      idempotencyKey: body.idempotencyKey,
      summary: body.summary,
      changeReason: body.changeReason,
      categoryRules: Array.isArray(body.categoryRules) ? body.categoryRules : [],
      schemaFields: Array.isArray(body.schemaFields) ? body.schemaFields : [],
    });

    return NextResponse.json(
      { success: preview.valid, data: preview },
      { status: preview.statusCode }
    );
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    console.error("[Policy Validate API] Error:", error);
    return NextResponse.json(
      { success: false, error: "Policy validation failed" },
      { status: 500 }
    );
  }
}
