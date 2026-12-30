import { NextRequest, NextResponse } from "next/server";
import { receiveMockWebhook } from "@/lib/mock/webhook-receiver";
import { authErrorResponse, requireRole } from "@/lib/auth/session";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ mock_webhook_id: string }> }
) {
  try {
    await requireRole("admin");
    const { mock_webhook_id } = await context.params;
    const body = (await request.json().catch(() => ({}))) as {
      eventType?: string;
      reportId?: string | null;
      departmentId?: string | null;
      isRealContact?: boolean;
      payload?: Record<string, unknown>;
    };

    const result = receiveMockWebhook({
      mockWebhookId: mock_webhook_id,
      eventType:
        typeof body.eventType === "string" && body.eventType.trim()
          ? body.eventType.trim()
          : "WORK_ORDER_EVENT",
      reportId: body.reportId ?? null,
      departmentId: body.departmentId ?? null,
      isRealContact: Boolean(body.isRealContact),
      payload:
        body.payload && typeof body.payload === "object" ? body.payload : body,
    });

    return NextResponse.json(result, { status: result.httpStatus });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    console.error("Mock webhook receiver error:", error);
    return NextResponse.json(
      { accepted: false, error: "Invalid mock webhook payload" },
      { status: 400 }
    );
  }
}
