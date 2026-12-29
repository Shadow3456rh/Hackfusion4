import { NextRequest, NextResponse } from "next/server";
import { authErrorResponse, requireUser } from "@/lib/auth/session";
import { getActiveSchemaForCategory } from "@/lib/policy/engine";

export async function GET(request: NextRequest) {
  try {
    await requireUser();
    const { searchParams } = new URL(request.url);
    const categoryId = searchParams.get("categoryId");
    const schema = await getActiveSchemaForCategory(categoryId);
    return NextResponse.json({ success: true, data: schema });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    console.error("[Policy Schema API] Error:", error);
    return NextResponse.json(
      { success: false, error: "Failed to load active complaint schema" },
      { status: 500 }
    );
  }
}
