import { NextResponse } from "next/server";
import { invalidateCatalogCache } from "@/lib/catalog/categories";
import { authErrorResponse, requireRole } from "@/lib/auth/session";

export async function POST() {
  try {
    await requireRole("admin");
    invalidateCatalogCache();
    return NextResponse.json({
      success: true,
      message: "Catalog cache invalidated",
    });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    console.error("[Catalog Invalidate API] Error:", error);
    return NextResponse.json(
      { success: false, error: "Failed to invalidate catalog cache" },
      { status: 500 }
    );
  }
}
