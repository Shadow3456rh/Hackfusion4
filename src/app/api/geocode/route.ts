import { NextRequest, NextResponse } from "next/server";
import { reverseGeocode } from "@/lib/geo/geocode";

export async function GET(request: NextRequest) {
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
}
