import { NextRequest, NextResponse } from "next/server";
import { runSlaMonitoringSweep } from "@/lib/sla/cron-runner";
import { authErrorResponse, requireSuperAdmin } from "@/lib/auth/session";

async function handleCron(request: NextRequest) {
  try {
    const cronSecret = process.env.CRON_SECRET?.trim();
    const providedSecret =
      request.headers.get("x-cron-secret")?.trim() ||
      request.headers.get("authorization")?.replace(/^Bearer\s+/i, "").trim();

    if (!cronSecret || providedSecret !== cronSecret) {
      await requireSuperAdmin();
    }

    const { searchParams } = new URL(request.url);
    const refresh = searchParams.get("refresh") === "true";
    const reportId = searchParams.get("reportId")?.trim() || undefined;

    const summary = await runSlaMonitoringSweep({
      forceRefreshBenchmarks: refresh,
      reportId,
    });

    return NextResponse.json({
      success: true,
      data: summary,
    });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    console.error("[SLA Cron API] Error:", error);
    return NextResponse.json(
      { success: false, error: "SLA sweep failed" },
      { status: 500 }
    );
  }
}

export async function GET(request: NextRequest) {
  return handleCron(request);
}

export async function POST(request: NextRequest) {
  return handleCron(request);
}
