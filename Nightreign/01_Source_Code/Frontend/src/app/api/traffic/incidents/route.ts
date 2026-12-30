import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { authErrorResponse, requireRole } from "@/lib/auth/session";
import {
  getTomTomCategoryLabel,
  type TrafficIncidentItem,
  type TrafficIncidentsResponse,
} from "@/lib/map/config";
import {
  fetchTomTomJson,
  getTomTomServerKey,
  TomTomUpstreamError,
  withTrafficCache,
} from "@/lib/map/tomtom-server";

const BboxQuerySchema = z.object({
  bbox: z
    .string()
    .trim()
    .refine((raw) => {
      const parts = raw.split(",").map(Number);
      if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) {
        return false;
      }
      const [minLon, minLat, maxLon, maxLat] = parts;
      return (
        minLon >= -180 &&
        maxLon <= 180 &&
        minLat >= -90 &&
        maxLat <= 90 &&
        minLon < maxLon &&
        minLat < maxLat
      );
    }, "Invalid bbox parameter. Expected minLon,minLat,maxLon,maxLat."),
});

interface RawTomTomIncident {
  type?: string;
  geometry?: {
    type?: string;
    coordinates?: unknown;
  };
  properties?: {
    id?: string;
    iconCategory?: number;
    magnitudeOfDelay?: number;
    events?: Array<{ description?: string; code?: number; iconCategory?: number }>;
    from?: string;
    to?: string;
    delay?: number;
    roadNumbers?: string[];
  };
}

interface RawTomTomIncidentsPayload {
  incidents?: RawTomTomIncident[];
}

function normalizeBbox(bboxStr: string): string {
  const [minLon, minLat, maxLon, maxLat] = bboxStr.split(",").map(Number);
  const centerLon = (minLon + maxLon) / 2;
  const centerLat = (minLat + maxLat) / 2;
  let halfLon = Math.max(0.005, (maxLon - minLon) / 2);
  let halfLat = Math.max(0.005, (maxLat - minLat) / 2);

  // TomTom Traffic Incidents v5 rejects any bbox larger than 10,000 km².
  // Scale proportionally toward the viewport center so area stays <= 9,000 km²
  // at every latitude while keeping the visible aspect ratio intact.
  const MAX_AREA_KM2 = 9000;
  const kmPerDegLat = 111.32;
  const cosLat = Math.max(0.15, Math.cos((centerLat * Math.PI) / 180));
  const kmPerDegLon = 111.32 * cosLat;
  const widthKm = halfLon * 2 * kmPerDegLon;
  const heightKm = halfLat * 2 * kmPerDegLat;
  const areaKm2 = widthKm * heightKm;

  if (areaKm2 > MAX_AREA_KM2) {
    const scale = Math.sqrt(MAX_AREA_KM2 / areaKm2);
    halfLon *= scale;
    halfLat *= scale;
  }

  // Round to 3 decimals (~100m) for better cache hit ratio
  const r = (n: number) => n.toFixed(3);
  return [
    r(Math.max(-180, centerLon - halfLon)),
    r(Math.max(-90, centerLat - halfLat)),
    r(Math.min(180, centerLon + halfLon)),
    r(Math.min(90, centerLat + halfLat)),
  ].join(",");
}

function extractGeometry(raw: RawTomTomIncident): {
  point: [number, number] | null;
  line: [number, number][];
} {
  const gType = raw.geometry?.type;
  const coords = raw.geometry?.coordinates;
  if (!coords) return { point: null, line: [] };

  if (gType === "Point" && Array.isArray(coords) && coords.length >= 2) {
    const lon = Number(coords[0]);
    const lat = Number(coords[1]);
    if (Number.isFinite(lat) && Number.isFinite(lon)) {
      return { point: [lat, lon], line: [] };
    }
  }

  if (gType === "LineString" && Array.isArray(coords)) {
    const line: [number, number][] = [];
    for (const pt of coords) {
      if (Array.isArray(pt) && pt.length >= 2) {
        const lon = Number(pt[0]);
        const lat = Number(pt[1]);
        if (Number.isFinite(lat) && Number.isFinite(lon)) {
          line.push([lat, lon]);
        }
      }
    }
    if (line.length > 0) {
      const mid = line[Math.floor(line.length / 2)];
      return { point: mid, line };
    }
  }

  return { point: null, line: [] };
}

function mapIncident(raw: RawTomTomIncident, idx: number): TrafficIncidentItem | null {
  const { point, line } = extractGeometry(raw);
  if (!point) return null;

  const props = raw.properties ?? {};
  const iconCategory = Number(props.iconCategory ?? props.events?.[0]?.iconCategory ?? 0);
  const label = getTomTomCategoryLabel(iconCategory);
  const description =
    props.events?.map((e) => e.description).filter(Boolean).join(" · ") || label;
  const isClosure = iconCategory === 7 || iconCategory === 8;
  const roadName = props.roadNumbers?.filter(Boolean).join(", ") || null;

  return {
    id: props.id || `tt-inc-${idx}-${point[0].toFixed(4)}-${point[1].toFixed(4)}`,
    iconCategory,
    label,
    description,
    roadName,
    from: props.from || null,
    to: props.to || null,
    delaySeconds: Number.isFinite(props.delay) ? Number(props.delay) : 0,
    magnitudeOfDelay: Number.isFinite(props.magnitudeOfDelay)
      ? Number(props.magnitudeOfDelay)
      : 0,
    isClosure,
    point,
    line,
  };
}

export async function GET(request: NextRequest) {
  try {
    await requireRole("admin");

    const { searchParams } = new URL(request.url);
    const parsed = BboxQuerySchema.safeParse({
      bbox: searchParams.get("bbox") ?? "",
    });
    if (!parsed.success) {
      return NextResponse.json(
        {
          ok: false,
          configured: Boolean(getTomTomServerKey()),
          incidents: [],
          fetchedAt: new Date().toISOString(),
          error: parsed.error.issues[0]?.message || "Invalid bbox",
        } satisfies TrafficIncidentsResponse,
        { status: 400 }
      );
    }

    const apiKey = getTomTomServerKey();
    if (!apiKey) {
      return NextResponse.json(
        {
          ok: false,
          configured: false,
          incidents: [],
          fetchedAt: new Date().toISOString(),
          error: "TomTom API key is not configured on the server.",
        } satisfies TrafficIncidentsResponse,
        { status: 200 }
      );
    }

    const normalizedBbox = normalizeBbox(parsed.data.bbox);
    const cacheKey = `tomtom:incidents:${normalizedBbox}`;

    const fields =
      "{incidents{type,geometry{type,coordinates},properties{id,iconCategory,magnitudeOfDelay,events{description,code,iconCategory},from,to,delay,roadNumbers}}}";
    const upstreamUrl =
      `https://api.tomtom.com/traffic/services/5/incidentDetails` +
      `?key=${encodeURIComponent(apiKey)}` +
      `&bbox=${encodeURIComponent(normalizedBbox)}` +
      `&fields=${encodeURIComponent(fields)}` +
      `&language=en-GB&timeValidityFilter=present`;

    const { value: incidents, cached } = await withTrafficCache<TrafficIncidentItem[]>(
      cacheKey,
      120_000,
      async () => {
        const data = await fetchTomTomJson<RawTomTomIncidentsPayload>(upstreamUrl);
        const list = Array.isArray(data.incidents) ? data.incidents : [];
        return list
          .map((item, idx) => mapIncident(item, idx))
          .filter((item): item is TrafficIncidentItem => item !== null)
          .slice(0, 120);
      }
    );

    return NextResponse.json(
      {
        ok: true,
        configured: true,
        incidents,
        fetchedAt: new Date().toISOString(),
        cached,
      } satisfies TrafficIncidentsResponse,
      {
        headers: {
          "Cache-Control": "private, max-age=60",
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
          incidents: [],
          fetchedAt: new Date().toISOString(),
          error: error.message,
        } satisfies TrafficIncidentsResponse,
        { status: error.status }
      );
    }

    console.error("[Traffic Incidents API Error]", error);
    return NextResponse.json(
      {
        ok: false,
        configured: Boolean(getTomTomServerKey()),
        incidents: [],
        fetchedAt: new Date().toISOString(),
        error: "Unable to fetch traffic incidents right now.",
      } satisfies TrafficIncidentsResponse,
      { status: 500 }
    );
  }
}
