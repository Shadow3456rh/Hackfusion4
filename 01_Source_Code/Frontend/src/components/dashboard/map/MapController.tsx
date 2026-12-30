"use client";

import { useEffect, useRef } from "react";
import type L from "leaflet";
import { useMap, useMapEvents } from "react-leaflet";

interface MapControllerProps {
  onMapReady: (map: L.Map) => void;
  onBoundsChange: (bbox: string, zoom: number) => void;
  enableRoadClick: boolean;
  onRoadClick: (lat: number, lng: number, zoom: number) => void;
}

export function MapController({
  onMapReady,
  onBoundsChange,
  enableRoadClick,
  onRoadClick,
}: MapControllerProps) {
  const map = useMap();
  const timerRef = useRef<number | null>(null);

  const emitBounds = () => {
    const b = map.getBounds();
    const bbox = [
      b.getWest().toFixed(4),
      b.getSouth().toFixed(4),
      b.getEast().toFixed(4),
      b.getNorth().toFixed(4),
    ].join(",");
    onBoundsChange(bbox, map.getZoom());
  };

  useEffect(() => {
    onMapReady(map);
    emitBounds();
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map]);

  useMapEvents({
    moveend: () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(emitBounds, 500);
    },
    zoomend: () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(emitBounds, 500);
    },
    click: (e) => {
      if (!enableRoadClick) return;
      // Avoid firing road lookup if user clicked an interactive marker/overlay,
      // but allow clicks through ward/state boundary polygons so live traffic works.
      const target = e.originalEvent?.target as Element | null;
      const interactiveEl = target?.closest(".leaflet-interactive");
      if (
        interactiveEl &&
        !interactiveEl.classList.contains("ward-boundary-path")
      ) {
        return;
      }
      onRoadClick(e.latlng.lat, e.latlng.lng, map.getZoom());
    },
  });

  return null;
}
