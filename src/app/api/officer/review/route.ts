import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { StatusTransitionError } from "@/lib/grievances/status-transition";
import {
  executeOfficerReview,
  OfficerReviewSchema,
} from "@/lib/grievances/officer-review";
import { authErrorResponse, requireRole } from "@/lib/auth/session";

export async function POST(request: NextRequest) {
  try {
    const admin = await requireRole("admin");
    const body = await request.json();
    const input = OfficerReviewSchema.parse({
      ...body,
      userId: admin.id,
      actor: "HUMAN_OFFICER",
    });
    const data = await executeOfficerReview(input);

    return NextResponse.json({
      success: true,
      action: input.action,
      data,
    });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    if (error instanceof StatusTransitionError) {
      return NextResponse.json(
        { success: false, error: error.message },
        { status: error.statusCode }
      );
    }
    if (error instanceof z.ZodError) {
      return NextResponse.json(
        {
          success: false,
          error: error.errors.map((e) => e.message).join("; "),
          issues: error.errors,
        },
        { status: 400 }
      );
    }
    console.error("[Officer Review API] POST Error:", error);
    return NextResponse.json(
      { success: false, error: "Internal server error" },
      { status: 500 }
    );
  }
}
