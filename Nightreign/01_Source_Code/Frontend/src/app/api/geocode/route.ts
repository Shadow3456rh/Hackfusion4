import { NextRequest, NextResponse } from "next/server";
import { reverseGeocode } from "@/lib/geo/geocode";
import { authErrorResponse, requireUser } from "@/lib/auth/session";

export async function GET(request: NextRequest) {
  try {
    await requireUser();
    const { searchParams } = new URL(request.url);
    const lat = parseFloat(searchParams.get("lat") || "");
    const lng = parseFloat(searchParams.get("lng") || "");

    if (isNaN(lat) || isNaN(lng)) {
      return NextResponse.json(
        { success: false, error: "lat and lng query parameters are required" },
        { status: 400 }
      );
    }

    const address = await reverseGeocode(lat, lng);

    return NextResponse.json({
      success: true,
      data: { address, lat, lng },
    });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    console.error("[Geocode API] Error:", error);
    return NextResponse.json(
      { success: false, error: "Internal server error" },
      { status: 500 }
    );
  }
}
