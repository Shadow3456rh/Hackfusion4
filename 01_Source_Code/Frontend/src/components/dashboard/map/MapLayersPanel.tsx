"use client";

import React, { useState } from "react";
import {
  Layers,
  X,
  RefreshCw,
  AlertCircle,
  MapPin,
  Flame,
  Activity,
  AlertTriangle,
  Hexagon,
  GitMerge,
} from "lucide-react";
import type { MapLayerState } from "@/lib/map/config";

interface MapLayersPanelProps {
  layers: MapLayerState;
  onToggle: (key: keyof MapLayerState) => void;
  trafficLoading: boolean;
  trafficError: string | null;
  trafficConfigured: boolean;
  trafficLastUpdated: string | null;
  trafficIncidentCount: number;
  wardStatus: {
    state: "idle" | "loading" | "ready" | "partial" | "unavailable";
    message: string;
  };
  onRefreshTraffic: () => void;
}

const LAYER_ITEMS: Array<{
  key: keyof MapLayerState;
  label: string;
  description: string;
  icon: React.ComponentType<{ className?: string }>;
  accent: string;
}> = [
  {
    key: "civicReports",
    label: "Civic Reports",
    description: "Individual grievance pins",
    icon: MapPin,
    accent: "text-[#F97316]",
  },
  {
    key: "markerClustering",
    label: "Marker Clustering",
    description: "Group nearby reports (150m)",
    icon: GitMerge,
    accent: "text-[#0F766E]",
  },
  {
    key: "heatmap",
    label: "Complaint Heatmap",
    description: "Severity-weighted density",
    icon: Flame,
    accent: "text-[#DC2626]",
  },
  {
    key: "liveTraffic",
    label: "Live Traffic",
    description: "Real-time flow + click road",
    icon: Activity,
    accent: "text-[#16A34A]",
  },
  {
    key: "trafficIncidents",
    label: "Traffic Incidents",
    description: "Closures, jams & accidents",
    icon: AlertTriangle,
    accent: "text-[#EA580C]",
  },
  {
    key: "wardBoundaries",
    label: "Ward Boundaries",
    description: "India states + 30 major cities",
    icon: Hexagon,
    accent: "text-[#475569]",
  },
];

function formatTime(iso: string | null): string {
  if (!iso) return "";
  try {
    return new Date(iso).toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "";
  }
}

export function MapLayersPanel({
  layers,
  onToggle,
  trafficLoading,
  trafficError,
  trafficConfigured,
  trafficLastUpdated,
  trafficIncidentCount,
  wardStatus,
  onRefreshTraffic,
}: MapLayersPanelProps) {
  const [open, setOpen] = useState(false);
  const activeCount = Object.values(layers).filter(Boolean).length;
  const trafficActive = layers.liveTraffic || layers.trafficIncidents;

  return (
    <div className="relative flex flex-col items-end gap-2">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-label="Toggle map layers panel"
        className="inline-flex items-center gap-2 px-3 py-2 rounded-xl bg-white/95 backdrop-blur-md border border-[#DCE3E1] shadow-[0_8px_22px_-10px_rgba(15,23,42,0.28)] hover:border-[#0F172A]/30 transition-all text-xs font-semibold text-[#0F172A]"
      >
        <Layers className="w-3.5 h-3.5 text-[#0F172A]" />
        <span className="hidden sm:inline">Layers</span>
        <span className="inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded-full bg-[#0F172A] text-white text-[10px] font-bold">
          {activeCount}
        </span>
      </button>

      {open && (
        <div className="w-[268px] sm:w-[280px] rounded-2xl bg-white/95 backdrop-blur-md border border-[#DCE3E1] shadow-[0_18px_42px_-14px_rgba(15,23,42,0.34)] overflow-hidden animate-fade-slide">
          <div className="flex items-center justify-between px-3.5 py-2.5 border-b border-[#DCE3E1]/80 bg-[#F8FAFC]">
            <span className="text-xs font-bold text-[#0F172A] inline-flex items-center gap-1.5">
              <Layers className="w-3.5 h-3.5 text-[#F97316]" />
              Map Layers
            </span>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Close layers panel"
              className="p-1 rounded-lg text-[#64748B] hover:text-[#0F172A] hover:bg-white transition-colors"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="p-2 space-y-1 max-h-[300px] overflow-y-auto">
            {LAYER_ITEMS.map((item) => {
              const Icon = item.icon;
              const enabled = layers[item.key];
              const isClusteringDisabled =
                item.key === "markerClustering" && !layers.civicReports;

              return (
                <button
                  key={item.key}
                  type="button"
                  role="switch"
                  aria-checked={enabled}
                  disabled={isClusteringDisabled}
                  onClick={() => onToggle(item.key)}
                  className={`w-full flex items-center justify-between gap-2.5 px-2.5 py-2 rounded-xl border text-left transition-all ${
                    isClusteringDisabled
                      ? "opacity-45 cursor-not-allowed border-transparent bg-transparent"
                      : enabled
                        ? "bg-[#F1F5F4]/80 border-[#DCE3E1]"
                        : "bg-white border-transparent hover:bg-[#F8FAFC]"
                  }`}
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <span
                      className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 bg-white border border-[#DCE3E1] ${item.accent}`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                    </span>
                    <span className="min-w-0">
                      <span className="block text-[11.5px] font-semibold text-[#0F172A] leading-tight truncate">
                        {item.label}
                      </span>
                      <span className="block text-[10px] text-[#64748B] leading-tight truncate mt-0.5">
                        {item.description}
                      </span>
                    </span>
                  </span>

                  {/* Clean pill switch */}
                  <span
                    aria-hidden="true"
                    className={`relative w-8 h-[18px] rounded-full shrink-0 transition-colors duration-200 ${
                      enabled ? "bg-[#0F172A]" : "bg-[#CBD5E1]"
                    }`}
                  >
                    <span
                      className={`absolute top-[2px] w-[14px] h-[14px] rounded-full bg-white shadow-xs transition-transform duration-200 ${
                        enabled ? "translate-x-[16px]" : "translate-x-[2px]"
                      }`}
                    />
                  </span>
                </button>
              );
            })}
          </div>

          {/* Traffic status footer */}
          {trafficActive && (
            <div className="px-3.5 py-2.5 border-t border-[#DCE3E1]/80 bg-[#F8FAFC] space-y-1.5">
              <div className="flex items-center justify-between gap-2 text-[10.5px] text-[#475569]">
                <span className="truncate">
                  {trafficLoading
                    ? "Refreshing traffic…"
                    : trafficLastUpdated
                      ? `Updated ${formatTime(trafficLastUpdated)}${
                          layers.trafficIncidents
                            ? ` · ${trafficIncidentCount} incidents`
                            : ""
                        }`
                      : "Auto-refreshes every 3 min"}
                </span>
                <button
                  type="button"
                  onClick={onRefreshTraffic}
                  disabled={trafficLoading}
                  title="Refresh traffic now"
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-[#DCE3E1] bg-white hover:bg-[#F1F5F4] text-[#0F172A] font-semibold disabled:opacity-50 shrink-0"
                >
                  <RefreshCw
                    className={`w-3 h-3 ${trafficLoading ? "animate-spin" : ""}`}
                  />
                  Refresh
                </button>
              </div>

              {(!trafficConfigured || trafficError) && (
                <div className="flex items-start gap-1.5 text-[10px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2 py-1.5">
                  <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-600" />
                  <span className="leading-snug">
                    {!trafficConfigured
                      ? "Add TOMTOM_API_KEY and NEXT_PUBLIC_TOMTOM_API_KEY to enable live traffic."
                      : trafficError}
                  </span>
                </div>
              )}
            </div>
          )}

          {/* Ward boundaries status note */}
          {layers.wardBoundaries && wardStatus.message && (
            <div
              className={`px-3.5 py-2 border-t border-[#DCE3E1]/80 text-[10px] leading-snug ${
                wardStatus.state === "unavailable"
                  ? "bg-amber-50 text-amber-800"
                  : wardStatus.state === "partial"
                    ? "bg-slate-50 text-[#475569]"
                    : "bg-emerald-50/70 text-emerald-900"
              }`}
            >
              {wardStatus.message}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
