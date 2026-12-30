"use client";

import { useEffect } from "react";
import { useMap, useMapEvents } from "react-leaflet";

export interface MapHoverCoords {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface MapHoverAnchorProps {
  lat: number | null;
  lng: number | null;
  onPointChange: (coords: MapHoverCoords | null) => void;
  onClear: () => void;
}

/**
 * Projects the currently hovered marker's lat/lng into container pixels
 * so the rich preview card can sit cleanly beside dots/clusters without
 * colliding with Leaflet's permanent cluster count tooltips.
 */
export function MapHoverAnchor({
  lat,
  lng,
  onPointChange,
  onClear,
}: MapHoverAnchorProps) {
  const map = useMap();

  useMapEvents({
    movestart: () => onClear(),
    zoomstart: () => onClear(),
    click: () => onClear(),
  });

  useEffect(() => {
    if (lat === null || lng === null) {
      onPointChange(null);
      return;
    }

    const pt = map.latLngToContainerPoint([lat, lng]);
    const size = map.getSize();
    onPointChange({
      x: pt.x,
      y: pt.y,
      width: size.x,
      height: size.y,
    });
  }, [map, lat, lng, onPointChange]);

  return null;
}
