"use client";

import { useEffect } from "react";
import { useMap } from "react-leaflet";
import L from "leaflet";

export interface HeatmapPoint {
  lat: number;
  lng: number;
  weight: number; // 0.2 - 1.0
}

interface HeatmapLayerProps {
  points: HeatmapPoint[];
  enabled: boolean;
}

/**
 * Lightweight canvas-based complaint density heatmap for React Leaflet.
 * Renders directly in Leaflet's overlayPane without external heat plugins.
 */
export function HeatmapLayer({ points, enabled }: HeatmapLayerProps) {
  const map = useMap();

  useEffect(() => {
    if (!enabled || points.length === 0) return;

    const canvas = L.DomUtil.create(
      "canvas",
      "leaflet-heatmap-canvas pointer-events-none"
    ) as HTMLCanvasElement;
    canvas.style.position = "absolute";
    canvas.style.top = "0";
    canvas.style.left = "0";
    canvas.style.pointerEvents = "none";
    canvas.style.zIndex = "250";

    const pane = map.getPanes().overlayPane;
    pane.appendChild(canvas);

    const draw = () => {
      const size = map.getSize();
      const topLeft = map.containerPointToLayerPoint([0, 0]);
      L.DomUtil.setPosition(canvas, topLeft);

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.max(1, Math.floor(size.x * dpr));
      canvas.height = Math.max(1, Math.floor(size.y * dpr));
      canvas.style.width = `${size.x}px`;
      canvas.style.height = `${size.y}px`;

      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, size.x, size.y);

      const zoom = map.getZoom();
      const radius = Math.max(20, Math.min(54, zoom * 3.1));

      // Draw grayscale radial heat splats
      const shadowCanvas = document.createElement("canvas");
      shadowCanvas.width = size.x;
      shadowCanvas.height = size.y;
      const sCtx = shadowCanvas.getContext("2d");
      if (!sCtx) return;

      for (const p of points) {
        const pt = map.latLngToContainerPoint([p.lat, p.lng]);
        if (
          pt.x < -radius ||
          pt.y < -radius ||
          pt.x > size.x + radius ||
          pt.y > size.y + radius
        ) {
          continue;
        }
        const alpha = Math.max(0.18, Math.min(0.75, p.weight * 0.65));
        const grad = sCtx.createRadialGradient(pt.x, pt.y, 0, pt.x, pt.y, radius);
        grad.addColorStop(0, `rgba(0,0,0,${alpha})`);
        grad.addColorStop(1, "rgba(0,0,0,0)");
        sCtx.fillStyle = grad;
        sCtx.beginPath();
        sCtx.arc(pt.x, pt.y, radius, 0, Math.PI * 2);
        sCtx.fill();
      }

      // Colorize intensity alpha channel using Civic severity gradient
      const imgData = sCtx.getImageData(0, 0, size.x, size.y);
      const data = imgData.data;
      for (let i = 0; i < data.length; i += 4) {
        const a = data[i + 3];
        if (a === 0) continue;
        const t = a / 255;
        let r = 34;
        let g = 197;
        let b = 94;
        if (t < 0.4) {
          const k = t / 0.4;
          r = Math.round(34 + (234 - 34) * k);
          g = Math.round(197 + (179 - 197) * k);
          b = Math.round(94 + (8 - 94) * k);
        } else if (t < 0.72) {
          const k = (t - 0.4) / 0.32;
          r = Math.round(234 + (249 - 234) * k);
          g = Math.round(179 + (115 - 179) * k);
          b = Math.round(8 + (22 - 8) * k);
        } else {
          const k = (t - 0.72) / 0.28;
          r = Math.round(249 + (220 - 249) * k);
          g = Math.round(115 + (38 - 115) * k);
          b = Math.round(22 + (38 - 22) * k);
        }
        data[i] = r;
        data[i + 1] = g;
        data[i + 2] = b;
        data[i + 3] = Math.min(200, Math.round(t * 215));
      }
      sCtx.putImageData(imgData, 0, 0);
      ctx.drawImage(shadowCanvas, 0, 0);
    };

    draw();
    map.on("moveend zoomend resize", draw);

    return () => {
      map.off("moveend zoomend resize", draw);
      if (canvas.parentNode) {
        canvas.parentNode.removeChild(canvas);
      }
    };
  }, [map, points, enabled]);

  return null;
}
