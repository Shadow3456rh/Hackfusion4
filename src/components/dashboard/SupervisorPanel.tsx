"use client";

import React, { useState, useEffect, useCallback } from "react";
import {
  Activity,
  AlertTriangle,
  RefreshCw,
  Clock,
  Info,
  Flame,
  ChevronDown,
  ChevronUp,
  MapPin,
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
  locationText?: string | null;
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

function getDeadlineStatusMeta(esc: PendingEscalation): {
  label: "Overdue" | "At Risk" | "On Track";
  badgeClass: string;
} {
  const dueMs = esc.slaDueAt ? new Date(esc.slaDueAt).getTime() : null;
  const isOverdue =
    esc.breachRiskBand === "BREACHED" || (dueMs !== null && dueMs < Date.now());
  if (isOverdue) {
    return {
      label: "Overdue",
      badgeClass: "bg-red-100 text-red-800 border border-red-200",
    };
  }
  if (
    esc.breachRiskBand === "HIGH" ||
    esc.breachRiskBand === "CRITICAL" ||
    (esc.breachRisk ?? 0) >= 0.65
  ) {
    return {
      label: "At Risk",
      badgeClass: "bg-amber-100 text-amber-900 border border-amber-200",
    };
  }
  return {
    label: "On Track",
    badgeClass: "bg-emerald-50 text-emerald-700 border border-emerald-200",
  };
}

function getDepartmentStatusMeta(d: DepartmentBottleneck): {
  label: "Overdue" | "At Risk" | "On Track";
  badgeClass: string;
} {
  if (d.highRiskOpenCount > 0 && (d.avgLiveBreachRisk ?? 0) >= 0.85) {
    return {
      label: "Overdue",
      badgeClass: "bg-red-100 text-red-800 border border-red-200",
    };
  }
  if (d.highRiskOpenCount > 0 || d.historicalPredictedBreachRate >= 0.3) {
    return {
      label: "At Risk",
      badgeClass: "bg-amber-100 text-amber-900 border border-amber-200",
    };
  }
  return {
    label: "On Track",
    badgeClass: "bg-emerald-50 text-emerald-700 border border-emerald-200",
  };
}

export function SupervisorPanel({ onSweepComplete }: SupervisorPanelProps) {
  const [loading, setLoading] = useState(true);
  const [runningCron, setRunningCron] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cronResult, setCronResult] = useState<string | null>(null);
  const [formulaDoc, setFormulaDoc] = useState("");
  const [queryDesc, setQueryDesc] = useState("");
  const [showTechnicalNotes, setShowTechnicalNotes] = useState(false);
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
        throw new Error(json.error || "Failed to load supervisor insights");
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
        err instanceof Error ? err.message : "Failed to load supervisor insights"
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
        throw new Error(json.error || "Deadline check failed");
      }
      const s = json.data;
      setCronResult(
        `Checked ${s.evaluatedCount} open complaints: ${s.highRiskCount} approaching or past deadline, ${s.escalationsCreated} new supervisor alert(s) created, ${s.chronicRecurrences} recurring area(s) flagged.`
      );
      await loadInsights(false);
      await onSweepComplete?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to check deadlines");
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
            Supervisor SLA &amp; Deadlines
          </h1>
          <p className="text-sm text-gray-600 mt-1">
            Monitor complaints approaching their resolution deadlines, overdue cases,
            pending supervisor escalations, and department performance.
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
            <span>Refresh Data</span>
          </button>
          <button
            type="button"
            onClick={runSlaSweep}
            disabled={runningCron}
            className="btn-primary px-4 py-2 text-xs inline-flex items-center gap-1.5"
          >
            <Activity className={`w-3.5 h-3.5 ${runningCron ? "animate-pulse" : ""}`} />
            <span>
              {runningCron ? "Checking Deadlines..." : "Check Deadlines & Escalations"}
            </span>
          </button>
        </div>
      </div>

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

      {/* Section 1: Cases Requiring Supervisor Attention / Pending Escalations */}
      <div className="bg-white rounded-2xl shadow-card border border-red-100 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-red-600" />
            <h2 className="font-heading text-lg font-bold text-gray-900">
              Cases Requiring Supervisor Attention
            </h2>
          </div>
          <span className="px-2.5 py-1 rounded-full text-xs font-semibold bg-red-50 text-red-700 border border-red-200">
            {pendingEscalations.length} open
          </span>
        </div>

        {pendingEscalations.length === 0 ? (
          <p className="text-xs text-gray-500 py-4 text-center">
            All complaints are currently on track with no pending supervisor alerts.
          </p>
        ) : (
          <div className="space-y-3">
            {pendingEscalations.map((esc) => {
              const statusMeta = getDeadlineStatusMeta(esc);
              return (
                <div
                  key={esc.id}
                  className="rounded-xl border border-gray-200 bg-cream-50/70 p-4 space-y-2"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-bold text-gray-900 bg-white px-2.5 py-0.5 rounded-lg border border-gray-200">
                        {esc.trackingRef}
                      </span>
                      <span
                        className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${statusMeta.badgeClass}`}
                      >
                        {statusMeta.label}
                      </span>
                      <span className="text-xs font-medium text-gray-700">
                        {esc.category || "Civic Complaint"}
                      </span>
                      {esc.chronicRecurrence && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-purple-100 text-purple-800">
                          <Flame className="w-3 h-3" /> Recurring Issue
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 text-[11px]">
                      {esc.breachRisk != null && (
                        <span className="px-2 py-0.5 rounded-full font-medium bg-amber-50 text-amber-900 border border-amber-200">
                          Estimated delay risk: {Math.round(esc.breachRisk * 100)}% (estimate)
                        </span>
                      )}
                      {esc.slaDueAt && (
                        <span className="inline-flex items-center gap-1 text-gray-600 font-medium">
                          <Clock className="w-3 h-3 text-brand-500" />
                          Deadline: {new Date(esc.slaDueAt).toLocaleDateString("en-IN")}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-gray-600">
                    <span>
                      Department:{" "}
                      <span className="font-medium text-gray-800">
                        {esc.departmentId || "Unassigned"}
                      </span>
                    </span>
                    {esc.locationText && (
                      <span className="inline-flex items-center gap-1">
                        <MapPin className="w-3 h-3 text-brand-500" />
                        {esc.locationText}
                      </span>
                    )}
                  </div>

                  <p className="text-xs text-gray-800">
                    <span className="font-semibold text-gray-700">Reason for alert: </span>
                    {esc.reason}
                  </p>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Section 2: Department Performance */}
      <div className="bg-white rounded-2xl shadow-card border border-gray-100 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-heading text-lg font-bold text-gray-900">
              Department Performance
            </h2>
            <p className="text-xs text-gray-500 mt-0.5">
              Current open workload and estimated deadline risk based on past resolution speed.
            </p>
          </div>
          <span className="text-[11px] font-medium px-2.5 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200">
            Estimates based on historical trends
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-cream-100 border-b border-gray-200 text-[11px] uppercase tracking-wider text-gray-600">
                <th className="py-2.5 px-3">Department</th>
                <th className="py-2.5 px-3">Status</th>
                <th className="py-2.5 px-3">Open Cases</th>
                <th className="py-2.5 px-3">At-Risk Open</th>
                <th className="py-2.5 px-3">Typical Resolution</th>
                <th className="py-2.5 px-3">Estimated Delay Rate</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {worstDepartments.slice(0, 10).map((d) => {
                const deptStatus = getDepartmentStatusMeta(d);
                return (
                  <tr key={d.department_id} className="hover:bg-cream-50">
                    <td className="py-2.5 px-3 font-medium text-gray-900">
                      {d.department_name}
                    </td>
                    <td className="py-2.5 px-3">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${deptStatus.badgeClass}`}
                      >
                        {deptStatus.label}
                      </span>
                    </td>
                    <td className="py-2.5 px-3">{d.openBacklogCount}</td>
                    <td className="py-2.5 px-3 font-semibold text-amber-800">
                      {d.highRiskOpenCount}
                    </td>
                    <td className="py-2.5 px-3 text-gray-700">
                      ~{d.historicalMedianDays} days (up to {d.historicalMaxP90Days}d)
                    </td>
                    <td className="py-2.5 px-3 text-gray-700">
                      {(d.historicalPredictedBreachRate * 100).toFixed(0)}% estimate
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Section 3: Resolution Trends & Recurring Hotspots */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white rounded-2xl shadow-card border border-gray-100 p-5 space-y-3">
          <div>
            <h3 className="font-heading text-base font-bold text-gray-900">
              Resolution Trends by Issue Type
            </h3>
            <p className="text-xs text-gray-500">
              Categories taking longer than their target deadline (estimated from past cases).
            </p>
          </div>
          <div className="space-y-2 max-h-80 overflow-y-auto">
            {worstCategories.slice(0, 10).map((c) => (
              <div
                key={c.benchmarkKey}
                className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-cream-50 border border-gray-100 text-xs"
              >
                <div>
                  <p className="font-semibold text-gray-900">{c.category}</p>
                  <p className="text-[11px] text-gray-500">
                    Typical: {c.median_resolution_days}d · Target deadline: {c.sla_days}d ({c.resolved_count} past cases)
                  </p>
                </div>
                <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-50 text-amber-900 border border-amber-200 shrink-0">
                  {(c.predicted_breach_rate * 100).toFixed(0)}% delay est.
                </span>
              </div>
            ))}
          </div>
        </div>

        <div className="bg-white rounded-2xl shadow-card border border-gray-100 p-5 space-y-3">
          <div>
            <h3 className="font-heading text-base font-bold text-gray-900">
              Recurring Issue Hotspots
            </h3>
            <p className="text-xs text-gray-500">
              Areas with 3 or more similar complaints in the last 30 days.
            </p>
          </div>
          {chronicHotspots.length === 0 ? (
            <p className="text-xs text-gray-500 py-8 text-center">
              No recurring area hotspots detected in open complaints.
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
                      Complaints: {h.refs.join(", ")}
                    </p>
                  </div>
                  <span className="px-2.5 py-0.5 rounded-full bg-white text-purple-900 font-bold border border-purple-200 shrink-0">
                    {h.count} open
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Expandable Technical & Formula Explanation */}
      {(formulaDoc || queryDesc) && (
        <div className="rounded-2xl border border-gray-200 bg-white overflow-hidden">
          <button
            type="button"
            onClick={() => setShowTechnicalNotes((prev) => !prev)}
            className="w-full px-5 py-3.5 flex items-center justify-between gap-3 text-left text-xs font-semibold text-gray-700 hover:bg-cream-50 transition-colors"
          >
            <span className="inline-flex items-center gap-2">
              <Info className="w-4 h-4 text-brand-500" />
              <span>How Deadline Risk Estimates Are Calculated (Technical Details)</span>
            </span>
            {showTechnicalNotes ? (
              <ChevronUp className="w-4 h-4 text-gray-500" />
            ) : (
              <ChevronDown className="w-4 h-4 text-gray-500" />
            )}
          </button>
          {showTechnicalNotes && (
            <div className="px-5 pb-4 pt-1 border-t border-gray-100 text-xs text-gray-600 space-y-2">
              <p className="text-[11px] font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-1.5 inline-block">
                Note: All risk scores and breach rates are AI/statistical estimates, not confirmed outcomes.
              </p>
              {formulaDoc && (
                <p>
                  <span className="font-semibold text-gray-800">Formula: </span>
                  {formulaDoc}
                </p>
              )}
              {queryDesc && (
                <p>
                  <span className="font-semibold text-gray-800">Benchmark Query: </span>
                  {queryDesc}
                </p>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
