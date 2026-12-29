import { NextRequest, NextResponse } from "next/server";
import { getFollowUp } from "@/lib/ai/followup";
import { checkRateLimitAsync } from "@/lib/utils/rateLimit";
import { authErrorResponse, requireUser } from "@/lib/auth/session";
import {
  flushLangfuse,
  startGrievanceTrace,
  withSpan,
} from "@/lib/observability/langfuse";
import { z } from "zod";

const RequestSchema = z.object({
  currentReport: z.record(z.unknown()),
  conversationHistory: z.array(
    z.object({
      role: z.enum(["citizen", "assistant"]),
      text: z.string(),
    })
  ),
  questionsAsked: z.number().int().min(0),
  traceId: z.string().nullable().optional(),
});

export async function POST(request: NextRequest) {
  try {
    const currentUser = await requireUser();
    const ip = request.headers.get("x-forwarded-for") || "local";
    const rl = await checkRateLimitAsync(`followup:${currentUser.id}:${ip}`, 30, 60_000);
    if (!rl.allowed) {
      return NextResponse.json(
        { success: false, error: "Too many requests. Please wait a moment." },
        { status: 429 }
      );
    }
    const body = await request.json();
    const { currentReport, conversationHistory, questionsAsked, traceId } =
      RequestSchema.parse(body);

    const trace = startGrievanceTrace("intake-followup", {
      traceId,
      name: "grievance-intake-pipeline",
    });

    try {
      const result = await withSpan(
        trace,
        `followup-turn-${questionsAsked + 1}`,
        () => getFollowUp(currentReport, conversationHistory, questionsAsked)
      );
      await flushLangfuse();
      return NextResponse.json({
        success: true,
        data: result,
        meta: { traceId: trace.traceId, langfuseEnabled: trace.enabled },
      });
    } catch (llmError) {
      console.warn(
        "[FollowUp API] LLM failed, returning safe fallback decision:",
        llmError
      );
      await flushLangfuse();
      if (questionsAsked === 0) {
        return NextResponse.json({
          success: true,
          data: {
            question:
              "Could you please share what civic issue is happening and the exact landmark or street location?",
            updatedReport: {},
            isComplete: false,
          },
          meta: { traceId: trace.traceId, langfuseEnabled: trace.enabled },
        });
      }
      return NextResponse.json({
        success: true,
        data: {
          question: null,
          updatedReport: {},
          isComplete: true,
        },
        meta: { traceId: trace.traceId, langfuseEnabled: trace.enabled },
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
    console.error("[FollowUp API] Error:", error);
    return NextResponse.json(
      { success: false, error: "Internal server error" },
      { status: 500 }
    );
  }
}
