import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { StatusTransitionError } from "@/lib/grievances/status-transition";
import {
  executeOfficerReview,
  OfficerReviewSchema,
} from "@/lib/grievances/officer-review";

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const raw = (await request.json().catch(() => ({}))) as Record<
      string,
      unknown
    >;

    const input = OfficerReviewSchema.parse({
      ...raw,
      reportId: id,
      action: "OVERRIDE",
    });

    const data = await executeOfficerReview(input);

    return NextResponse.json({
      success: true,
      action: "OVERRIDE",
      data,
    });
  } catch (error) {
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
    console.error("[Grievance Override API] POST Error:", error);
    return NextResponse.json(
      { success: false, error: "Internal server error" },
      { status: 500 }
    );
  }
}
