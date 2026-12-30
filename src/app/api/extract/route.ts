import { NextRequest, NextResponse } from "next/server";
import {
  extractReportWithMeta,
  createManualReviewReport,
} from "@/lib/ai/extract";
import { checkRateLimitAsync } from "@/lib/utils/rateLimit";
import { authErrorResponse, requireUser } from "@/lib/auth/session";
import {
  flushLangfuse,
  startGrievanceTrace,
  withSpan,
} from "@/lib/observability/langfuse";
import { z } from "zod";

const RequestSchema = z.object({
  transcript: z.string().min(1),
  lat: z.number().optional(),
  lng: z.number().optional(),
  traceId: z.string().nullable().optional(),
});

export async function POST(request: NextRequest) {
  try {
    const currentUser = await requireUser();
    const ip = request.headers.get("x-forwarded-for") || "local";
    const rl = await checkRateLimitAsync(`extract:${currentUser.id}:${ip}`, 30, 60_000);
    if (!rl.allowed) {
      return NextResponse.json(
        { success: false, error: "Too many requests. Please wait a moment." },
        { status: 429 }
      );
    }
    const body = await request.json();
    const { transcript, lat, lng, traceId } = RequestSchema.parse(body);

    const gps = lat != null && lng != null ? { lat, lng } : null;
    const trace = startGrievanceTrace("intake-pending", {
      traceId,
      name: "grievance-intake-pipeline",
      input: { transcriptLength: transcript.length, hasGps: Boolean(gps) },
    });

    try {
      const { data: result, meta } = await withSpan(
        trace,
        "intake-extraction",
        () => extractReportWithMeta(transcript, gps, trace),
        { transcript }
      );
      await flushLangfuse();
      return NextResponse.json({
        success: true,
        data: result,
        meta: {
          model: meta.model,
          confidence: meta.confidence,
          traceId: trace.traceId,
          langfuseEnabled: trace.enabled,
        },
      });
    } catch (error) {
      console.error(
        "[Extract API] LLM failed, falling back to manual review:",
        error
      );
      await flushLangfuse();
      const fallback = createManualReviewReport(transcript);
      return NextResponse.json({
        success: true,
        data: { ...fallback, needsManualReview: true },
        meta: {
          model: process.env.GEMINI_MODEL || "gemini-2.5-flash",
          confidence: 0,
          traceId: trace.traceId,
          langfuseEnabled: trace.enabled,
        },
        warning: "AI extraction failed. Report sent to manual review.",
      });
    }
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    if (error instanceof z.ZodError) {
      return NextResponse.json(
        { success: false, error: error.errors },
        { status: 400 }
      );
    }
    console.error("[Extract API] Error:", error);
    return NextResponse.json(
      { success: false, error: "Internal server error" },
      { status: 500 }
    );
  }
}
