import { NextResponse } from "next/server";
import { authErrorResponse, requireAdmin } from "@/lib/auth/session";
import { analyzeRecurringHotspots } from "@/lib/intelligence/recurrence";

export async function GET() {
  try {
    await requireAdmin();
    const patterns = await analyzeRecurringHotspots();
    return NextResponse.json({ success: true, data: patterns });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    console.error("[Recurrence Intelligence GET] Error:", error);
    return NextResponse.json(
      { success: false, error: "Failed to analyze recurring hotspots" },
      { status: 500 }
    );
  }
}
