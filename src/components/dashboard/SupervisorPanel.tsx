"use client";

import React, { useState, useEffect, useCallback } from "react";
import {
  Activity,
  AlertTriangle,
  RefreshCw,
  Clock,
  Info,
  Flame,
} from "lucide-react";

interface DepartmentBottleneck {
  department_id: string;
  department_name: string;
  historicalSampleCount: number;
  historicalResolvedCount: number;
  historicalPredictedBreachRate: number;
  historicalMedianDays: number;
  historicalMaxP90Days: number;
  openBacklogCount: number;
  highRiskOpenCount: number;
  avgLiveBreachRisk: number | null;
  breachRiskLabel: string;
}

interface CategoryBottleneck {
  benchmarkKey: string;
  category_id: string;
  category: string;
  department_id: string;
  sample_count: number;
  resolved_count: number;
  sla_days: number;
  median_resolution_days: number;
  p90_resolution_days: number;
  predicted_breach_rate: number;
  liveOpenCount: number;
  liveAvgBreachRisk: number | null;
  breachRiskLabel: string;
}

interface PendingEscalation {
  id: string;
  reportId: string;
  trackingRef: string;
  level: string;
  status: string;
  severity: number;
  departmentId: string | null;
  mockWebhookId: string | null;
  actor: string;
  reason: string;
  createdAt: string;
  category: string | null;
  reportStatus: string | null;
  slaDueAt: string | null;
  breachRisk: number | null;
  breachRiskBand: string | null;
  breachRiskLabel: string;
  chronicRecurrence: boolean;
  identityHidden: boolean;
}

interface ChronicHotspot {
  categoryId: string | null;
  category: string;
  locality: string;
  count: number;
  refs: string[];
}

interface SupervisorPanelProps {
  onSweepComplete?: () => Promise<void> | void;
}

export function SupervisorPanel({ onSweepComplete }: SupervisorPanelProps) {
  const [loading, setLoading] = useState(true);
  const [runningCron, setRunningCron] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cronResult, setCronResult] = useState<string | null>(null);
  const [formulaDoc, setFormulaDoc] = useState("");
  const [queryDesc, setQueryDesc] = useState("");
  const [worstDepartments, setWorstDepartments] = useState<DepartmentBottleneck[]>(
    []
  );
  const [worstCategories, setWorstCategories] = useState<CategoryBottleneck[]>(
    []
  );
  const [pendingEscalations, setPendingEscalations] = useState<PendingEscalation[]>(
    []
  );
  const [chronicHotspots, setChronicHotspots] = useState<ChronicHotspot[]>([]);

  const loadInsights = useCallback(async (forceRefresh = false) => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/sla/bottlenecks${forceRefresh ? "?refresh=true" : ""}`,
        { cache: "no-store" }
      );
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || "Failed to load bottleneck insights");
      }
      const d = json.data;
      setFormulaDoc(d.breachRiskFormula || "");
      setQueryDesc(d.queryDescription || "");
      setWorstDepartments(Array.isArray(d.worstDepartments) ? d.worstDepartments : []);
      setWorstCategories(Array.isArray(d.worstCategories) ? d.worstCategories : []);
      setPendingEscalations(
        Array.isArray(d.pendingEscalations) ? d.pendingEscalations : []
      );
      setChronicHotspots(Array.isArray(d.chronicHotspots) ? d.chronicHotspots : []);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to load SLA insights"
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadInsights(false);
  }, [loadInsights]);

  async function runSlaSweep() {
    setRunningCron(true);
    setCronResult(null);
    setError(null);
    try {
      const res = await fetch("/api/cron/sla?refresh=true", {
        method: "POST",
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || "SLA cron run failed");
      }
      const s = json.data;
      setCronResult(
        `Evaluated ${s.evaluatedCount} open reports: ${s.highRiskCount} high-risk, ${s.escalationsCreated} new escalation(s) fired, ${s.skippedDuplicateEscalations} duplicate(s) skipped, ${s.chronicRecurrences} chronic recurrence(s).`
      );
      await loadInsights(false);
      await onSweepComplete?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to run SLA sweep");
    } finally {
      setRunningCron(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="font-heading text-2xl sm:text-3xl font-bold text-gray-900">
            Supervisor SLA &amp; Bottleneck Console
          </h1>
          <p className="text-sm text-gray-600 mt-1">
            Pre-deadline breach predictions, pending escalations, chronic
            recurrence hotspots, and department bottlenecks from historical resolution benchmarks.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => loadInsights(true)}
            disabled={loading || runningCron}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white border border-gray-200 text-xs font-semibold text-gray-700 hover:bg-cream-200"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            <span>Refresh Cache</span>
          </button>
          <button
            type="button"
            onClick={runSlaSweep}
            disabled={runningCron}
            className="btn-primary px-4 py-2 text-xs inline-flex items-center gap-1.5"
          >
            <Activity className={`w-3.5 h-3.5 ${runningCron ? "animate-pulse" : ""}`} />
            <span>{runningCron ? "Running SLA Sweep..." : "Run SLA Check (/api/cron/sla)"}</span>
          </button>
        </div>
      </div>

      {/* Formula Tooltip / Banner */}
      {formulaDoc && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-4 flex items-start justify-between gap-3">
          <div className="flex items-start gap-2.5 text-xs text-amber-950">
            <Info className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
            <div>
              <span className="font-bold">Predictive breachRisk Formula: </span>
              <span>{formulaDoc}</span>
            </div>
          </div>
          <span className="shrink-0 text-[10px] font-semibold px-2.5 py-0.5 rounded-full bg-white text-amber-800 border border-amber-200">
            AI-generated, unverified
          </span>
        </div>
      )}

      {cronResult && (
        <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">
          {cronResult}
        </div>
      )}
      {error && (
        <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700">
          {error}
        </div>
      )}

      {/* Pending Escalations */}
      <div className="bg-white rounded-2xl shadow-card border border-red-100 p-5 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-red-600" />
            <h2 className="font-heading text-lg font-bold text-gray-900">
              Pending Escalations
            </h2>
          </div>
          <span className="px-2.5 py-1 rounded-full text-xs font-semibold bg-red-50 text-red-700 border border-red-200">
            {pendingEscalations.length} open
          </span>
        </div>

        {pendingEscalations.length === 0 ? (
          <p className="text-xs text-gray-500 py-4 text-center">
            No open escalations right now.
          </p>
        ) : (
          <div className="space-y-2.5">
            {pendingEscalations.map((esc) => (
              <div
                key={esc.id}
                className="rounded-xl border border-gray-200 bg-cream-50/70 p-4 space-y-1.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-red-100 text-red-800">
                      {esc.level}
                    </span>
                    <span className="font-mono text-xs font-bold text-gray-900">
                      {esc.trackingRef}
                    </span>
                    <span className="text-xs text-gray-600">
                      {esc.category || "Grievance"} · Dept: {esc.departmentId || "N/A"}
                    </span>
                    {esc.chronicRecurrence && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-purple-100 text-purple-800">
                        <Flame className="w-3 h-3" /> Chronic Recurrence
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2 text-[11px]">
                    {esc.breachRisk != null && (
                      <span
                        title={formulaDoc}
                        className="px-2 py-0.5 rounded-full font-semibold bg-amber-100 text-amber-900 border border-amber-200 cursor-help"
                      >
                        breachRisk: {esc.breachRisk.toFixed(2)} ({esc.breachRiskBand}) ·{" "}
                        {esc.breachRiskLabel}
                      </span>
                    )}
                    {esc.slaDueAt && (
                      <span className="inline-flex items-center gap-1 text-gray-500">
                        <Clock className="w-3 h-3" />
                        Due {new Date(esc.slaDueAt).toLocaleDateString("en-IN")}
                      </span>
                    )}
                  </div>
                </div>
                <p className="text-xs text-gray-800">{esc.reason}</p>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Bottleneck Insights: Worst Departments */}
      <div className="bg-white rounded-2xl shadow-card border border-gray-100 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-heading text-lg font-bold text-gray-900">
              Department Bottleneck Insights (Worst Predicted Breach Rate)
            </h2>
            {queryDesc && (
              <p className="text-[11px] text-gray-500 mt-0.5">{queryDesc}</p>
            )}
          </div>
          <span
            title={formulaDoc}
            className="text-[10px] font-semibold px-2.5 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 cursor-help"
          >
            AI-generated, unverified
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-cream-100 border-b border-gray-200 text-[11px] uppercase tracking-wider text-gray-600">
                <th className="py-2.5 px-3">Department</th>
                <th className="py-2.5 px-3">Hist Breach Rate</th>
                <th className="py-2.5 px-3">Median / Max p90</th>
                <th className="py-2.5 px-3">Open Backlog</th>
                <th className="py-2.5 px-3">High Risk Open</th>
                <th className="py-2.5 px-3">Avg Live breachRisk</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {worstDepartments.slice(0, 10).map((d) => (
                <tr key={d.department_id} className="hover:bg-cream-50">
                  <td className="py-2.5 px-3 font-medium text-gray-900">
                    <span className="font-mono text-[11px] text-gray-500 mr-1.5">
                      {d.department_id}
                    </span>
                    {d.department_name}
                  </td>
                  <td className="py-2.5 px-3 font-semibold text-red-700">
                    {(d.historicalPredictedBreachRate * 100).toFixed(1)}%
                  </td>
                  <td className="py-2.5 px-3 text-gray-700">
                    {d.historicalMedianDays}d / {d.historicalMaxP90Days}d
                  </td>
                  <td className="py-2.5 px-3">{d.openBacklogCount}</td>
                  <td className="py-2.5 px-3 font-semibold text-amber-800">
                    {d.highRiskOpenCount}
                  </td>
                  <td className="py-2.5 px-3">
                    {d.avgLiveBreachRisk != null ? (
                      <span
                        title={formulaDoc}
                        className="px-2 py-0.5 rounded bg-amber-50 border border-amber-200 text-amber-900 font-semibold cursor-help"
                      >
                        {d.avgLiveBreachRisk.toFixed(2)} ({d.breachRiskLabel})
                      </span>
                    ) : (
                      <span className="text-gray-400">No open reports</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Category Benchmarks & Chronic Hotspots */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white rounded-2xl shadow-card border border-gray-100 p-5 space-y-3">
          <h3 className="font-heading text-base font-bold text-gray-900">
            Worst Categories (Median / p90 vs Configured SLA)
          </h3>
          <div className="space-y-2 max-h-80 overflow-y-auto">
            {worstCategories.slice(0, 10).map((c) => (
              <div
                key={c.benchmarkKey}
                className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-cream-50 border border-gray-100 text-xs"
              >
                <div>
                  <p className="font-semibold text-gray-900">
                    {c.category_id} · {c.category}
                  </p>
                  <p className="text-[11px] text-gray-500">
                    Median: {c.median_resolution_days}d · p90:{" "}
                    {c.p90_resolution_days}d · SLA Target: {c.sla_days}d (n=
                    {c.resolved_count})
                  </p>
                </div>
                <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-red-50 text-red-700 border border-red-200 shrink-0">
                  {(c.predicted_breach_rate * 100).toFixed(1)}% breach
                </span>
              </div>
            ))}
          </div>
        </div>

        <div className="bg-white rounded-2xl shadow-card border border-gray-100 p-5 space-y-3">
          <h3 className="font-heading text-base font-bold text-gray-900">
            Chronic Recurrence Hotspots (≥3 reports / 30d)
          </h3>
          {chronicHotspots.length === 0 ? (
            <p className="text-xs text-gray-500 py-8 text-center">
              No chronic category + locality hotspots detected in open reports.
            </p>
          ) : (
            <div className="space-y-2">
              {chronicHotspots.map((h) => (
                <div
                  key={`${h.categoryId}-${h.locality}`}
                  className="p-3 rounded-xl bg-purple-50 border border-purple-200 text-xs flex items-center justify-between gap-2"
                >
                  <div>
                    <p className="font-semibold text-purple-950">
                      {h.category} — {h.locality}
                    </p>
                    <p className="text-[11px] text-purple-800">
                      Refs: {h.refs.join(", ")}
                    </p>
                  </div>
                  <span className="px-2.5 py-0.5 rounded-full bg-white text-purple-900 font-bold border border-purple-200">
                    {h.count} open
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
