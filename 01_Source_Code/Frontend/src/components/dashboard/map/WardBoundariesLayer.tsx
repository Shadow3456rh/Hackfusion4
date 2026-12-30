"use client";

import { useEffect, useRef } from "react";
import { useMap, useMapEvents } from "react-leaflet";
import L from "leaflet";
import {
  extractBoundaryLabel,
  findCitiesInBounds,
  INDIA_WARD_CITY_BY_ID,
} from "@/lib/map/india-boundaries";

export interface BoundaryStatus {
  state: "idle" | "loading" | "ready" | "partial" | "unavailable";
  message: string;
}

interface WardBoundariesLayerProps {
  enabled: boolean;
  onStatusChange: (status: BoundaryStatus) => void;
}

// Client-side cache so panning back to any loaded city or India states is instant
const geoCache = new Map<string, GeoJSON.GeoJsonObject>();
const failedCache = new Set<string>();

export function WardBoundariesLayer({
  enabled,
  onStatusChange,
}: WardBoundariesLayerProps) {
  const map = useMap();
  const statesLayerRef = useRef<L.GeoJSON | null>(null);
  const cityLayersRef = useRef<Map<string, L.GeoJSON>>(new Map());
  const debounceRef = useRef<number | null>(null);

  const clearAllLayers = () => {
    if (statesLayerRef.current) {
      map.removeLayer(statesLayerRef.current);
      statesLayerRef.current = null;
    }
    for (const layer of cityLayersRef.current.values()) {
      map.removeLayer(layer);
    }
    cityLayersRef.current.clear();
  };

  useEffect(() => {
    if (!enabled) {
      clearAllLayers();
      onStatusChange({ state: "idle", message: "" });
      return;
    }

    let cancelled = false;

    const WARD_PANE = "wardBoundariesPane";
    if (!map.getPane(WARD_PANE)) {
      const pane = map.createPane(WARD_PANE);
      pane.style.zIndex = "350"; // above tilePane (200), below overlayPane (400) & markerPane (600)
    }

    const ensureStatesLayer = async (): Promise<boolean> => {
      if (statesLayerRef.current) return true;
      const cacheKey = "india:states";
      let data = geoCache.get(cacheKey);
      if (!data) {
        if (failedCache.has(cacheKey)) return false;
        const res = await fetch("/api/boundaries?type=states");
        if (!res.ok) {
          failedCache.add(cacheKey);
          return false;
        }
        data = (await res.json()) as GeoJSON.GeoJsonObject;
        geoCache.set(cacheKey, data);
      }
      if (cancelled || !enabled) return false;
      if (!statesLayerRef.current) {
        statesLayerRef.current = L.geoJSON(data, {
          pane: WARD_PANE,
          style: {
            color: "#334155",
            weight: 1.5,
            dashArray: "4 4",
            fillColor: "#0F766E",
            fillOpacity: 0.03,
            className: "ward-boundary-path",
          },
          onEachFeature: (feature, fLayer) => {
            const label = extractBoundaryLabel(
              feature.properties as Record<string, unknown> | undefined
            );
            if (label) fLayer.bindTooltip(label, { sticky: true });
          },
        }).addTo(map);
      }
      return true;
    };

    const ensureCityLayer = async (cityId: string): Promise<boolean> => {
      if (cityLayersRef.current.has(cityId)) return true;
      const entry = INDIA_WARD_CITY_BY_ID[cityId];
      if (!entry) return false;

      const cacheKey = `city:${cityId}`;
      let data = geoCache.get(cacheKey);
      if (!data) {
        if (failedCache.has(cacheKey)) return false;
        const res = entry.localPath
          ? await fetch(entry.localPath).catch(() =>
              fetch(`/api/boundaries?type=city&city=${encodeURIComponent(cityId)}`)
            )
          : await fetch(
              `/api/boundaries?type=city&city=${encodeURIComponent(cityId)}`
            );
        if (!res.ok) {
          failedCache.add(cacheKey);
          return false;
        }
        data = (await res.json()) as GeoJSON.GeoJsonObject;
        geoCache.set(cacheKey, data);
      }

      if (cancelled || !enabled) return false;
      if (!cityLayersRef.current.has(cityId)) {
        const layer = L.geoJSON(data, {
          pane: WARD_PANE,
          style: {
            color: "#0F766E",
            weight: 2,
            dashArray: "5 4",
            fillColor: "#0F766E",
            fillOpacity: 0.07,
            className: "ward-boundary-path",
          },
          onEachFeature: (feature, fLayer) => {
            const label = extractBoundaryLabel(
              feature.properties as Record<string, unknown> | undefined,
              entry.name
            );
            if (label) fLayer.bindTooltip(label, { sticky: true });
          },
        }).addTo(map);
        cityLayersRef.current.set(cityId, layer);
      }
      return true;
    };

    const syncViewportBoundaries = async () => {
      if (cancelled || !enabled) return;
      const zoom = map.getZoom();
      const b = map.getBounds();

      // Zoomed out: show accurate India-wide state boundaries
      if (zoom < 10) {
        // Hide ward layers when zoomed far out to keep rendering crisp & fast
        for (const layer of cityLayersRef.current.values()) {
          map.removeLayer(layer);
        }
        cityLayersRef.current.clear();

        onStatusChange({
          state: "loading",
          message: "Loading India state boundaries…",
        });
        const ok = await ensureStatesLayer();
        if (cancelled) return;
        onStatusChange(
          ok
            ? {
                state: "ready",
                message:
                  "Showing India state boundaries. Zoom into a major city for municipal wards.",
              }
            : {
                state: "unavailable",
                message: "Unable to load India state boundaries.",
              }
        );
        return;
      }

      // Zoomed in (>=10): find all supported Indian cities inside the viewport
      const matches = findCitiesInBounds(
        b.getWest(),
        b.getSouth(),
        b.getEast(),
        b.getNorth()
      );

      // Remove out-of-view city ward layers
      const activeIds = new Set(matches.map((m) => m.id));
      for (const [id, layer] of cityLayersRef.current.entries()) {
        if (!activeIds.has(id)) {
          map.removeLayer(layer);
          cityLayersRef.current.delete(id);
        }
      }

      if (matches.length === 0) {
        // Graceful fallback: keep real India state boundary visible with honest note
        onStatusChange({
          state: "loading",
          message: "Checking boundaries for this area…",
        });
        const ok = await ensureStatesLayer();
        if (cancelled) return;
        onStatusChange(
          ok
            ? {
                state: "partial",
                message:
                  "No open-data ward file for this town yet — showing state boundary.",
              }
            : {
                state: "unavailable",
                message: "No boundary dataset available for this area.",
              }
        );
        return;
      }

      // Hide state fill layer so city ward polygons stay crisp
      if (statesLayerRef.current) {
        map.removeLayer(statesLayerRef.current);
        statesLayerRef.current = null;
      }

      onStatusChange({
        state: "loading",
        message: `Loading ${matches.map((m) => m.name).join(", ")} ward boundaries…`,
      });

      const results = await Promise.all(
        matches.slice(0, 4).map(async (city) => ({
          name: city.name,
          ok: await ensureCityLayer(city.id),
        }))
      );
      if (cancelled) return;

      const loaded = results.filter((r) => r.ok).map((r) => r.name);
      if (loaded.length > 0) {
        onStatusChange({
          state: "ready",
          message: `Showing ward boundaries: ${loaded.join(", ")} (30 cities + all India states supported).`,
        });
      } else {
        onStatusChange({
          state: "unavailable",
          message: "Unable to fetch ward boundaries for this city.",
        });
      }
    };

    const scheduleSync = () => {
      if (debounceRef.current !== null) window.clearTimeout(debounceRef.current);
      debounceRef.current = window.setTimeout(() => {
        void syncViewportBoundaries();
      }, 350);
    };

    void syncViewportBoundaries();
    map.on("moveend zoomend", scheduleSync);

    return () => {
      cancelled = true;
      if (debounceRef.current !== null) window.clearTimeout(debounceRef.current);
      map.off("moveend zoomend", scheduleSync);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, enabled]);

  // Ensure unmount cleanup
  useMapEvents({});

  return null;
}
