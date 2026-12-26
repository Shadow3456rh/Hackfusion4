"use client";

import React from "react";
import { TRAFFIC_FLOW_LEGEND, type MapLayerState } from "@/lib/map/config";

interface MapDynamicLegendProps {
  layers: MapLayerState;
  trafficConfigured: boolean;
}

export function MapDynamicLegend({
  layers,
  trafficConfigured,
}: MapDynamicLegendProps) {
  const hasAny =
    layers.civicReports ||
    layers.heatmap ||
    (layers.liveTraffic && trafficConfigured) ||
    (layers.trafficIncidents && trafficConfigured) ||
    layers.wardBoundaries;

  if (!hasAny) return null;

  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 bg-white px-4 py-2 rounded-xl border border-gray-100 shadow-card text-[11px] text-[#334155]">
      {layers.civicReports && (
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="font-semibold text-[#0F172A] uppercase tracking-wider text-[10px]">
            Severity
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-full bg-red-600" />
            Critical
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-full bg-orange-600" />
            High
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-full bg-amber-500" />
            Medium
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-full bg-green-500" />
            Low
          </span>
          {layers.markerClustering && (
            <span className="inline-flex items-center gap-1 pl-2 border-l border-gray-200">
              <span className="w-4 h-4 rounded-full border-2 border-[#F97316] bg-[#F97316]/20 inline-flex items-center justify-center text-[9px] font-bold text-[#EA580C]">
                N
              </span>
              Cluster
            </span>
          )}
        </div>
      )}

      {layers.heatmap && (
        <div className="flex items-center gap-2 pl-2 border-l border-gray-200">
          <span className="font-semibold text-[#0F172A] uppercase tracking-wider text-[10px]">
            Density
          </span>
          <span className="text-[10px] text-[#64748B]">Low</span>
          <span
            aria-hidden="true"
            className="w-16 h-2 rounded-full"
            style={{
              background:
                "linear-gradient(90deg, #22C55E 0%, #EAB308 45%, #F97316 75%, #DC2626 100%)",
            }}
          />
          <span className="text-[10px] text-[#64748B]">High</span>
        </div>
      )}

      {layers.liveTraffic && trafficConfigured && (
        <div className="flex flex-wrap items-center gap-2 pl-2 border-l border-gray-200">
          <span className="font-semibold text-[#0F172A] uppercase tracking-wider text-[10px]">
            Traffic
          </span>
          {TRAFFIC_FLOW_LEGEND.map((stop) => (
            <span key={stop.label} className="inline-flex items-center gap-1">
              <span
                className="w-3 h-1.5 rounded-full"
                style={{ backgroundColor: stop.color }}
              />
              <span>{stop.label}</span>
            </span>
          ))}
        </div>
      )}

      {layers.trafficIncidents && trafficConfigured && (
        <div className="flex items-center gap-2 pl-2 border-l border-gray-200">
          <span className="font-semibold text-[#0F172A] uppercase tracking-wider text-[10px]">
            Roads
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2.5 h-2.5 rotate-45 rounded-[2px] bg-[#DC2626] border border-white" />
            Closure
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2.5 h-2.5 rotate-45 rounded-[2px] bg-[#F59E0B] border border-white" />
            Incident
          </span>
        </div>
      )}

      {layers.wardBoundaries && (
        <div className="flex items-center gap-1.5 pl-2 border-l border-gray-200">
          <span className="w-4 h-0 border-t-2 border-dashed border-[#0F766E]" />
          <span>Ward Boundary</span>
        </div>
      )}
    </div>
  );
}
