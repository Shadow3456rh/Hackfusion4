"use client";

import React from "react";
import { X, Activity, Loader2, AlertCircle } from "lucide-react";
import type { FlowSegmentInfo } from "@/lib/map/config";

interface TrafficFlowCardProps {
  loading: boolean;
  error: string | null;
  segment: FlowSegmentInfo | null;
  onClose: () => void;
}

export function TrafficFlowCard({
  loading,
  error,
  segment,
  onClose,
}: TrafficFlowCardProps) {
  if (!loading && !error && !segment) return null;

  const confidencePct = segment ? Math.round(segment.confidence * 100) : 0;

  return (
    <div className="absolute bottom-3 left-1/2 -translate-x-1/2 sm:left-auto sm:right-14 sm:translate-x-0 z-[950] w-[calc(100%-1.5rem)] max-w-[290px] rounded-2xl bg-white/95 backdrop-blur-md border border-[#DCE3E1] shadow-[0_18px_40px_-14px_rgba(15,23,42,0.35)] overflow-hidden animate-fade-slide">
      <div className="flex items-center justify-between px-3 py-2 border-b border-[#DCE3E1]/80 bg-[#F8FAFC]">
        <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-[#0F172A]">
          <Activity className="w-3.5 h-3.5 text-[#F97316]" />
          Road Flow Segment
        </span>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close road flow info"
          className="p-0.5 rounded-md text-[#64748B] hover:text-[#0F172A] hover:bg-white transition-colors"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className="p-3">
        {loading ? (
          <div className="flex items-center gap-2 text-xs text-[#475569] py-2">
            <Loader2 className="w-4 h-4 animate-spin text-[#F97316]" />
            <span>Reading live road speed…</span>
          </div>
        ) : error ? (
          <div className="flex items-start gap-2 text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-2.5 py-2">
            <AlertCircle className="w-4 h-4 shrink-0 text-amber-600 mt-0.5" />
            <span>{error}</span>
          </div>
        ) : segment ? (
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-[10px] uppercase tracking-wider text-[#64748B] font-semibold">
                  Current Speed
                </p>
                <p className="text-lg font-extrabold text-[#0F172A] leading-tight">
                  {segment.currentSpeed}{" "}
                  <span className="text-xs font-medium text-[#64748B]">km/h</span>
                </p>
              </div>
              <span
                className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                  segment.roadClosure
                    ? "bg-red-50 text-red-700 border-red-200"
                    : segment.speedReductionPct >= 35
                      ? "bg-orange-50 text-orange-700 border-orange-200"
                      : "bg-emerald-50 text-emerald-700 border-emerald-200"
                }`}
              >
                {segment.roadClosure
                  ? "Road Closed"
                  : segment.speedReductionPct >= 35
                    ? "Congested"
                    : "Open Flow"}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-2 text-[11px]">
              <div className="rounded-xl bg-[#F8FAFC] border border-[#DCE3E1]/80 px-2.5 py-1.5">
                <span className="block text-[9.5px] text-[#64748B]">Free-flow</span>
                <span className="font-bold text-[#0F172A]">
                  {segment.freeFlowSpeed} km/h
                </span>
              </div>
              <div className="rounded-xl bg-[#F8FAFC] border border-[#DCE3E1]/80 px-2.5 py-1.5">
                <span className="block text-[9.5px] text-[#64748B]">Reduction</span>
                <span className="font-bold text-[#0F172A]">
                  {segment.speedReductionPct}%
                </span>
              </div>
              <div className="rounded-xl bg-[#F8FAFC] border border-[#DCE3E1]/80 px-2.5 py-1.5">
                <span className="block text-[9.5px] text-[#64748B]">Est. Delay</span>
                <span className="font-bold text-[#0F172A]">
                  {segment.estimatedDelayMinutes > 0
                    ? `${segment.estimatedDelayMinutes} min`
                    : "None"}
                </span>
              </div>
              <div className="rounded-xl bg-[#F8FAFC] border border-[#DCE3E1]/80 px-2.5 py-1.5">
                <span className="block text-[9.5px] text-[#64748B]">Confidence</span>
                <span className="font-bold text-[#0F172A]">{confidencePct}%</span>
              </div>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
