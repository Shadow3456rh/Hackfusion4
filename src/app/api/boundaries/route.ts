import { NextRequest, NextResponse } from "next/server";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { authErrorResponse, requireRole } from "@/lib/auth/session";
import {
  INDIA_STATES_GEOJSON_URL,
  INDIA_WARD_CITY_BY_ID,
} from "@/lib/map/india-boundaries";
import { isRustCoreEnabled, rustPostText } from "@/lib/rust/client";

const QuerySchema = z.object({
  type: z.enum(["states", "city"]).default("city"),
  city: z.string().trim().toLowerCase().optional(),
});

interface CachedGeoJson {
  raw: string;
  expiresAt: number;
}

const MAX_CACHE_ENTRIES = 16;
const CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours (static open-data boundaries)
const boundaryCache = new Map<string, CachedGeoJson>();

function setCache(key: string, raw: string) {
  if (boundaryCache.size >= MAX_CACHE_ENTRIES) {
    const oldest = boundaryCache.keys().next().value;
    if (oldest) boundaryCache.delete(oldest);
  }
  boundaryCache.set(key, { raw, expiresAt: Date.now() + CACHE_TTL_MS });
}

async function fetchAllowlistedGeoJson(
  cacheKey: string,
  url: string
): Promise<string> {
  if (isRustCoreEnabled()) {
    const rustRes = await rustPostText(
      "/v1/boundaries/fetch",
      { cacheKey, url },
      { timeoutMs: 16_000 }
    );
    if (rustRes?.text && rustRes.text.trim().startsWith("{")) {
      return rustRes.text;
    }
  }

  const res = await fetch(url, {
    method: "GET",
    signal: AbortSignal.timeout(15_000),
    headers: { Accept: "application/geo+json, application/json, text/plain" },
    cache: "force-cache",
  });
  if (!res.ok) {
    throw new Error(`Upstream returned HTTP ${res.status}`);
  }
  const text = await res.text();
  // Quick structural sanity check without expensive deep cloning
  if (!text.trim().startsWith("{")) {
    throw new Error("Upstream did not return GeoJSON");
  }
  return text;
}

export async function GET(request: NextRequest) {
  try {
    await requireRole("admin");

    const { searchParams } = new URL(request.url);
    const parsed = QuerySchema.safeParse({
      type: searchParams.get("type") ?? "city",
      city: searchParams.get("city") ?? undefined,
    });

    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid boundary query parameters." },
        { status: 400 }
      );
    }

    const { type, city } = parsed.data;

    if (type === "states") {
      const cacheKey = "india:states";
      const hit = boundaryCache.get(cacheKey);
      if (hit && hit.expiresAt > Date.now()) {
        return new NextResponse(hit.raw, {
          status: 200,
          headers: {
            "Content-Type": "application/geo+json; charset=utf-8",
            "Cache-Control": "private, max-age=86400",
          },
        });
      }

      const raw = await fetchAllowlistedGeoJson(
        cacheKey,
        INDIA_STATES_GEOJSON_URL
      );
      setCache(cacheKey, raw);
      return new NextResponse(raw, {
        status: 200,
        headers: {
          "Content-Type": "application/geo+json; charset=utf-8",
          "Cache-Control": "private, max-age=86400",
        },
      });
    }

    if (!city) {
      return NextResponse.json(
        { error: "Missing city parameter." },
        { status: 400 }
      );
    }

    const entry = INDIA_WARD_CITY_BY_ID[city];
    if (!entry) {
      return NextResponse.json(
        { error: "City ward boundary dataset not available." },
        { status: 404 }
      );
    }

    const cacheKey = `city:${entry.id}`;
    const hit = boundaryCache.get(cacheKey);
    if (hit && hit.expiresAt > Date.now()) {
      return new NextResponse(hit.raw, {
        status: 200,
        headers: {
          "Content-Type": "application/geo+json; charset=utf-8",
          "Cache-Control": "private, max-age=86400",
        },
      });
    }

    // Prefer bundled local copy when available (e.g., Nagpur)
    let raw: string | null = null;
    if (entry.localPath) {
      try {
        const localFile = path.join(
          process.cwd(),
          "public",
          entry.localPath.replace(/^\/+/, "")
        );
        raw = await readFile(localFile, "utf8");
      } catch {
        raw = null;
      }
    }

    if (!raw) {
      raw = await fetchAllowlistedGeoJson(cacheKey, entry.url);
    }

    setCache(cacheKey, raw);
    return new NextResponse(raw, {
      status: 200,
      headers: {
        "Content-Type": "application/geo+json; charset=utf-8",
        "Cache-Control": "private, max-age=86400",
      },
    });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;

    console.error("[Boundaries API Error]", error);
    return NextResponse.json(
      { error: "Unable to load boundary data right now." },
      { status: 502 }
    );
  }
}
