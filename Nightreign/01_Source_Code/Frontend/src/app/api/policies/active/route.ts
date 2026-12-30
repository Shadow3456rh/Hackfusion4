import { NextResponse } from "next/server";
import { authErrorResponse, requireUser } from "@/lib/auth/session";
import { getActivePolicyOverview } from "@/lib/policy/engine";

export async function GET() {
  try {
    await requireUser();
    const overview = await getActivePolicyOverview();
    return NextResponse.json({ success: true, data: overview });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    console.error("[Policy Active API] Error:", error);
    return NextResponse.json(
      { success: false, error: "Failed to load active policy" },
      { status: 500 }
    );
  }
}
