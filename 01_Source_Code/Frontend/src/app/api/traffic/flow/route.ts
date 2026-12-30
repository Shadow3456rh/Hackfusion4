import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { authErrorResponse, requireRole } from "@/lib/auth/session";
import type { FlowSegmentInfo, TrafficFlowResponse } from "@/lib/map/config";
import {
  fetchTomTomJson,
  getTomTomServerKey,
  TomTomUpstreamError,
  withTrafficCache,
} from "@/lib/map/tomtom-server";

const FlowQuerySchema = z.object({
  lat: z.coerce.number().min(-90).max(90),
  lng: z.coerce.number().min(-180).max(180),
  zoom: z.coerce.number().int().min(5).max(22).default(13),
});

interface RawFlowPayload {
  flowSegmentData?: {
    frc?: string;
    currentSpeed?: number;
    freeFlowSpeed?: number;
    currentTravelTime?: number;
    freeFlowTravelTime?: number;
    confidence?: number;
    roadClosure?: boolean;
    coordinates?: {
      coordinate?: Array<{ latitude?: number; longitude?: number }>;
    };
  };
}

export async function GET(request: NextRequest) {
  try {
    await requireRole("admin");

    const { searchParams } = new URL(request.url);
    const parsed = FlowQuerySchema.safeParse({
      lat: searchParams.get("lat"),
      lng: searchParams.get("lng"),
      zoom: searchParams.get("zoom") ?? 13,
    });

    if (!parsed.success) {
      return NextResponse.json(
        {
          ok: false,
          configured: Boolean(getTomTomServerKey()),
          segment: null,
          fetchedAt: new Date().toISOString(),
          error: "Invalid lat/lng/zoom parameters.",
        } satisfies TrafficFlowResponse,
        { status: 400 }
      );
    }

    const apiKey = getTomTomServerKey();
    if (!apiKey) {
      return NextResponse.json(
        {
          ok: false,
          configured: false,
          segment: null,
          fetchedAt: new Date().toISOString(),
          error: "TomTom API key is not configured on the server.",
        } satisfies TrafficFlowResponse,
        { status: 200 }
      );
    }

    const { lat, lng, zoom } = parsed.data;
    // Clamp zoom to TomTom Flow Segment supported zoom levels (10-22)
    const apiZoom = Math.min(22, Math.max(10, zoom));
    const roundedPoint = `${lat.toFixed(4)},${lng.toFixed(4)}`;
    const cacheKey = `tomtom:flow:${apiZoom}:${roundedPoint}`;

    const upstreamUrl =
      `https://api.tomtom.com/traffic/services/4/flowSegmentData/absolute/${apiZoom}/json` +
      `?key=${encodeURIComponent(apiKey)}` +
      `&point=${encodeURIComponent(roundedPoint)}` +
      `&unit=KMPH`;

    const { value: segment, cached } = await withTrafficCache<FlowSegmentInfo | null>(
      cacheKey,
      60_000,
      async () => {
        const data = await fetchTomTomJson<RawFlowPayload>(upstreamUrl);
        const f = data.flowSegmentData;
        if (!f) return null;

        const currentSpeed = Math.max(0, Number(f.currentSpeed ?? 0));
        const freeFlowSpeed = Math.max(0, Number(f.freeFlowSpeed ?? 0));
        const currentTravelTime = Math.max(0, Number(f.currentTravelTime ?? 0));
        const freeFlowTravelTime = Math.max(0, Number(f.freeFlowTravelTime ?? 0));

        const speedReductionPct =
          freeFlowSpeed > 0
            ? Math.max(
                0,
                Math.min(100, Math.round(((freeFlowSpeed - currentSpeed) / freeFlowSpeed) * 100))
              )
            : 0;

        const estimatedDelayMinutes = Math.max(
          0,
          Number(((currentTravelTime - freeFlowTravelTime) / 60).toFixed(1))
        );

        const coords: [number, number][] = [];
        for (const pt of f.coordinates?.coordinate ?? []) {
          const cLat = Number(pt.latitude);
          const cLng = Number(pt.longitude);
          if (Number.isFinite(cLat) && Number.isFinite(cLng)) {
            coords.push([cLat, cLng]);
          }
        }

        return {
          currentSpeed,
          freeFlowSpeed,
          currentTravelTime,
          freeFlowTravelTime,
          speedReductionPct,
          estimatedDelayMinutes,
          confidence: Number.isFinite(f.confidence) ? Number(f.confidence) : 0,
          roadClosure: Boolean(f.roadClosure),
          frc: f.frc ?? null,
          coordinates: coords,
        };
      }
    );

    return NextResponse.json(
      {
        ok: true,
        configured: true,
        segment,
        fetchedAt: new Date().toISOString(),
        cached,
      } satisfies TrafficFlowResponse,
      {
        headers: {
          "Cache-Control": "private, max-age=45",
        },
      }
    );
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;

    if (error instanceof TomTomUpstreamError) {
      return NextResponse.json(
        {
          ok: false,
          configured: true,
          segment: null,
          fetchedAt: new Date().toISOString(),
          error: error.message,
        } satisfies TrafficFlowResponse,
        { status: error.status }
      );
    }

    console.error("[Traffic Flow API Error]", error);
    return NextResponse.json(
      {
        ok: false,
        configured: Boolean(getTomTomServerKey()),
        segment: null,
        fetchedAt: new Date().toISOString(),
        error: "Unable to fetch road flow data right now.",
      } satisfies TrafficFlowResponse,
      { status: 500 }
    );
  }
}
