"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Radar, Loader2, CheckCircle2, XCircle, RefreshCw, AlertTriangle } from "lucide-react";

interface PatternRow {
  id: string;
  primaryCategory: string;
  relatedCategories: string[];
  locality: string;
  distinctIncidentCnt: number;
  reopenCount: number;
  possibleRootCause: string;
  uncertaintyNote: string;
  supportingReportIds: string[];
  supportingIncidentIds: string[];
  recommendedAction: string;
  status: string;
  dismissReason: string | null;
}

export function RecurrenceInsightsPanel({ onUpdated }: { onUpdated?: () => void }) {
  const [patterns, setPatterns] = useState<PatternRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/intelligence/recurrence", { cache: "no-store" });
      const json = await res.json();
      if (res.ok && json.success) setPatterns(json.data || []);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleApprove = async (p: PatternRow) => {
    setBusyId(p.id);
    setFeedback(null);
    try {
      const res = await fetch("/api/admin/inspections", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          patternId: p.id,
          action: "APPROVE",
          notes: p.recommendedAction,
        }),
      });
      const json = await res.json();
      if (res.ok && json.success) {
        setFeedback(`Preventive inspection approved & linked work order created for ${p.locality}.`);
        await load();
        onUpdated?.();
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleDismiss = async (p: PatternRow) => {
    setBusyId(p.id);
    setFeedback(null);
    try {
      const res = await fetch("/api/admin/inspections", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          patternId: p.id,
          action: "DISMISS",
          dismissReason: "Reviewed by Admin — scheduled under routine maintenance cycle.",
        }),
      });
      const json = await res.json();
      if (res.ok && json.success) {
        setFeedback(`Recommendation dismissed for ${p.locality}.`);
        await load();
      }
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="bg-white rounded-2xl border border-gray-200 shadow-sm p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm font-bold text-[#102B4E]">
          <Radar className="w-4 h-4 text-[#087F83]" />
          Recurring Hotspots &amp; Possible Root Causes
        </div>
        <button
          type="button"
          onClick={() => void load()}
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-gray-200 text-xs font-medium hover:bg-[#EAF3FF]"
        >
          <RefreshCw className="w-3.5 h-3.5" /> Refresh Analysis
        </button>
      </div>

      {feedback && (
        <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-3 py-2 text-xs text-emerald-800">
          {feedback}
        </div>
      )}

      {loading ? (
        <div className="flex items-center gap-2 text-xs text-gray-500">
          <Loader2 className="w-4 h-4 animate-spin text-[#087F83]" /> Scanning real historical &amp; active incident records...
        </div>
      ) : patterns.length === 0 ? (
        <p className="text-xs text-gray-500">No recurring post-repair hotspots detected yet.</p>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          {patterns.slice(0, 8).map((p) => (
            <div key={p.id} className="rounded-xl border border-gray-200 p-3.5 space-y-2 text-xs">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="font-bold text-[#102B4E]">{p.locality}</div>
                  <div className="text-[11px] text-gray-500">
                    {p.primaryCategory}
                    {Array.isArray(p.relatedCategories) && p.relatedCategories.length > 0
                      ? ` ↔ ${p.relatedCategories.join(", ")}`
                      : ""}
                  </div>
                </div>
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                    p.status === "INSPECTION_APPROVED"
                      ? "bg-[#119B78]/15 text-[#119B78]"
                      : p.status === "DISMISSED"
                        ? "bg-gray-100 text-gray-600"
                        : "bg-[#F28A35]/15 text-[#9A4E10]"
                  }`}
                >
                  {p.status}
                </span>
              </div>
              <p className="text-gray-700">{p.possibleRootCause}</p>
              <div className="flex items-start gap-1.5 text-[11px] text-amber-800 bg-amber-50 rounded-lg px-2.5 py-1.5">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <span>{p.uncertaintyNote}</span>
              </div>
              <div className="text-[10px] font-mono text-gray-500 truncate">
                Supporting refs: {p.supportingReportIds.slice(0, 3).join(", ")}
                {p.supportingIncidentIds.length > 0 ? ` · ${p.supportingIncidentIds.slice(0, 2).join(", ")}` : ""}
              </div>
              {p.status === "OPEN" && (
                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="button"
                    disabled={busyId === p.id}
                    onClick={() => void handleApprove(p)}
                    className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-[#087F83] text-white font-semibold disabled:opacity-50"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" /> Approve Inspection
                  </button>
                  <button
                    type="button"
                    disabled={busyId === p.id}
                    onClick={() => void handleDismiss(p)}
                    className="inline-flex items-center gap-1 px-3 py-1 rounded-lg border border-gray-300 text-gray-700 font-medium disabled:opacity-50"
                  >
                    <XCircle className="w-3.5 h-3.5" /> Dismiss
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
