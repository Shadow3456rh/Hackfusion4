"use client";

import React, { useState, useEffect, useCallback, useMemo } from "react";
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
  Building2,
  ArrowRight,
  CheckCircle2,
  ClipboardList,
} from "lucide-react";
import { SimulatedClockControls } from "./SimulatedClockControls";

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
  actor: string;
  reason: string;
  createdAt: string;
  category: string | null;
  locationText?: string | null;
  reportStatus: string | null;
  slaDueAt: string | null;
  breachRisk: number | null;
  breachRiskBand: string | null;
  chronicRecurrence: boolean;
}

interface ChronicHotspot {
  categoryId: string | null;
  category: string;
  locality: string;
  count: number;
  refs: string[];
}

export interface SupervisorReportSummary {
  id: string;
  trackingRef: string;
  category: string;
  subcategory?: string | null;
  summary?: string | null;
  structuredDescription: string;
  locationText?: string | null;
  address?: string | null;
  departmentId?: string | null;
  status: string;
  severity: number;
  escalationFlag?: boolean;
  slaDueAt?: string | null;
  breachRisk?: string | null;
  breachRiskScore?: number | null;
  slaRisk?: string | null;
  chronicRecurrence?: boolean;
  createdAt: string;
}

interface DepartmentOption {
  department_id: string;
  department_name: string;
}

interface SupervisorPanelProps {
  reports?: SupervisorReportSummary[];
  onSweepComplete?: () => Promise<void> | void;
  onOpenReport?: (reportIdOrRef: string) => void;
}

type ActualDeadlineStatus = "Overdue" | "Due Soon" | "On Track";

const DUE_SOON_WINDOW_MS = 48 * 60 * 60 * 1000;

function getActualDeadlineInfo(
  slaDueAt: string | null | undefined,
  nowMs: number
): {
  status: ActualDeadlineStatus;
  timeText: string;
  msRemaining: number | null;
} {
  if (!slaDueAt) {
    return { status: "On Track", timeText: "No deadline set", msRemaining: null };
  }
  const dueMs = new Date(slaDueAt).getTime();
  if (Number.isNaN(dueMs)) {
    return { status: "On Track", timeText: "No deadline set", msRemaining: null };
  }
  const diffMs = dueMs - nowMs;
  const absHours = Math.max(1, Math.round(Math.abs(diffMs) / (60 * 60 * 1000)));
  const absDays = Math.round(Math.abs(diffMs) / (24 * 60 * 60 * 1000));

  const durationLabel =
    absHours < 48 ? `${absHours} hour${absHours === 1 ? "" : "s"}` : `${absDays} day${absDays === 1 ? "" : "s"}`;

  if (diffMs < 0) {
    return {
      status: "Overdue",
      timeText: `Overdue by ${durationLabel}`,
      msRemaining: diffMs,
    };
  }
  if (diffMs <= DUE_SOON_WINDOW_MS) {
    return {
      status: "Due Soon",
      timeText: `Due in ${durationLabel}`,
      msRemaining: diffMs,
    };
  }
  return {
    status: "On Track",
    timeText: `Due in ${durationLabel}`,
    msRemaining: diffMs,
  };
}

function getDeadlineBadgeClass(status: ActualDeadlineStatus): string {
  if (status === "Overdue") {
    return "bg-red-100 text-red-800 border border-red-200";
  }
  if (status === "Due Soon") {
    return "bg-amber-100 text-amber-900 border border-amber-200";
  }
  return "bg-emerald-50 text-emerald-700 border border-emerald-200";
}

export function SupervisorPanel({
  reports = [],
  onSweepComplete,
  onOpenReport,
}: SupervisorPanelProps) {
  const [loading, setLoading] = useState(true);
  const [runningCron, setRunningCron] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cronResult, setCronResult] = useState<string | null>(null);
  const [formulaDoc, setFormulaDoc] = useState("");
  const [queryDesc, setQueryDesc] = useState("");
  const [showInsights, setShowInsights] = useState(false);
  const [showTechnicalDetails, setShowTechnicalDetails] = useState(false);
  const [departments, setDepartments] = useState<DepartmentOption[]>([]);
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
      const [slaRes, deptRes] = await Promise.all([
        fetch(`/api/sla/bottlenecks${forceRefresh ? "?refresh=true" : ""}`, {
          cache: "no-store",
        }),
        fetch("/api/mock/departments", { cache: "no-store" }),
      ]);
      const [slaJson, deptJson] = await Promise.all([
        slaRes.json(),
        deptRes.json(),
      ]);
      if (!slaRes.ok || !slaJson.success) {
        throw new Error(slaJson.error || "Failed to load supervisor deadlines");
      }
      const d = slaJson.data;
      setFormulaDoc(d.breachRiskFormula || "");
      setQueryDesc(d.queryDescription || "");
      setWorstDepartments(Array.isArray(d.worstDepartments) ? d.worstDepartments : []);
      setWorstCategories(Array.isArray(d.worstCategories) ? d.worstCategories : []);
      setPendingEscalations(
        Array.isArray(d.pendingEscalations) ? d.pendingEscalations : []
      );
      setChronicHotspots(Array.isArray(d.chronicHotspots) ? d.chronicHotspots : []);
      if (deptRes.ok && deptJson.success && Array.isArray(deptJson.data)) {
        setDepartments(deptJson.data);
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to load supervisor deadlines"
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadInsights(false);
  }, [loadInsights]);

  const deptNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const d of departments) {
      map.set(d.department_id, d.department_name);
    }
    for (const d of worstDepartments) {
      map.set(d.department_id, d.department_name);
    }
    return map;
  }, [departments, worstDepartments]);

  const nowMs = Date.now();

  const activeReports = useMemo(
    () =>
      reports.filter((r) => r.status !== "RESOLVED" && r.status !== "CLOSED"),
    [reports]
  );

  const summaryCounts = useMemo(() => {
    let dueSoon = 0;
    let overdue = 0;
    for (const r of activeReports) {
      const info = getActualDeadlineInfo(r.slaDueAt, nowMs);
      if (info.status === "Overdue") overdue += 1;
      else if (info.status === "Due Soon") dueSoon += 1;
    }
    return {
      active: activeReports.length,
      dueSoon,
      overdue,
    };
  }, [activeReports, nowMs]);

  const escalationByReportId = useMemo(() => {
    const map = new Map<string, PendingEscalation>();
    for (const esc of pendingEscalations) {
      if (!map.has(esc.reportId)) map.set(esc.reportId, esc);
    }
    return map;
  }, [pendingEscalations]);

  // Prioritised list of complaints needing supervisor attention
  const attentionList = useMemo(() => {
    const seen = new Set<string>();
    const items: Array<{
      id: string;
      trackingRef: string;
      title: string;
      departmentName: string;
      location: string;
      slaDueAt: string | null;
      deadlineStatus: ActualDeadlineStatus;
      timeText: string;
      msRemaining: number | null;
      attentionReason: string;
      predictedRiskPct: number | null;
      chronicRecurrence: boolean;
    }> = [];

    for (const r of activeReports) {
      const info = getActualDeadlineInfo(r.slaDueAt, nowMs);
      const esc = escalationByReportId.get(r.id);
      const riskScore = r.breachRiskScore ?? esc?.breachRisk ?? null;
      const riskBand = r.breachRisk || r.slaRisk || esc?.breachRiskBand || null;
      const hasHighPredictedRisk =
        (riskScore !== null && riskScore >= 0.7) ||
        riskBand === "HIGH" ||
        riskBand === "CRITICAL" ||
        riskBand === "BREACHED";

      const needsAttention =
        info.status === "Overdue" ||
        info.status === "Due Soon" ||
        Boolean(esc) ||
        Boolean(r.escalationFlag) ||
        hasHighPredictedRisk;

      if (!needsAttention) continue;
      seen.add(r.id);

      let attentionReason = "";
      if (info.status === "Overdue") {
        attentionReason = "Resolution deadline has passed and needs immediate follow-up.";
      } else if (info.status === "Due Soon") {
        attentionReason = "Approaching resolution deadline within 48 hours.";
      } else if (esc?.reason) {
        attentionReason = esc.reason;
      } else if (r.escalationFlag) {
        attentionReason = "Flagged for urgent supervisor attention.";
      } else {
        attentionReason = "Estimated high risk of missing upcoming deadline.";
      }

      const rawTitle =
        r.summary ||
        r.structuredDescription ||
        (r.subcategory ? `${r.category} — ${r.subcategory}` : r.category);

      items.push({
        id: r.id,
        trackingRef: r.trackingRef,
        title: rawTitle,
        departmentName:
          (r.departmentId && deptNameById.get(r.departmentId)) ||
          r.departmentId ||
          "Unassigned",
        location: r.locationText || r.address || "Location not specified",
        slaDueAt: r.slaDueAt ?? null,
        deadlineStatus: info.status,
        timeText: info.timeText,
        msRemaining: info.msRemaining,
        attentionReason,
        predictedRiskPct: riskScore !== null ? Math.round(riskScore * 100) : null,
        chronicRecurrence: Boolean(r.chronicRecurrence || esc?.chronicRecurrence),
      });
    }

    // Fallback: include any pendingEscalation whose report wasn't in activeReports
    for (const esc of pendingEscalations) {
      if (seen.has(esc.reportId)) continue;
      const info = getActualDeadlineInfo(esc.slaDueAt, nowMs);
      items.push({
        id: esc.reportId,
        trackingRef: esc.trackingRef,
        title: esc.category || "Escalated Complaint",
        departmentName:
          (esc.departmentId && deptNameById.get(esc.departmentId)) ||
          esc.departmentId ||
          "Unassigned",
        location: esc.locationText || "Location not specified",
        slaDueAt: esc.slaDueAt,
        deadlineStatus: info.status,
        timeText: info.timeText,
        msRemaining: info.msRemaining,
        attentionReason: esc.reason,
        predictedRiskPct:
          esc.breachRisk !== null ? Math.round(esc.breachRisk * 100) : null,
        chronicRecurrence: esc.chronicRecurrence,
      });
    }

    const rank: Record<ActualDeadlineStatus, number> = {
      Overdue: 0,
      "Due Soon": 1,
      "On Track": 2,
    };

    return items.sort((a, b) => {
      if (rank[a.deadlineStatus] !== rank[b.deadlineStatus]) {
        return rank[a.deadlineStatus] - rank[b.deadlineStatus];
      }
      if (a.msRemaining !== null && b.msRemaining !== null) {
        return a.msRemaining - b.msRemaining;
      }
      if (a.msRemaining !== null) return -1;
      if (b.msRemaining !== null) return 1;
      return 0;
    });
  }, [activeReports, escalationByReportId, pendingEscalations, deptNameById, nowMs]);

  // Simple Department Workload from live active complaints
  const departmentWorkload = useMemo(() => {
    const stats = new Map<
      string,
      { id: string; name: string; active: number; delayed: number }
    >();

    for (const r of activeReports) {
      const deptId = r.departmentId || "UNASSIGNED";
      const deptName =
        (r.departmentId && deptNameById.get(r.departmentId)) ||
        (r.departmentId ? r.departmentId : "Unassigned");
      const entry = stats.get(deptId) || {
        id: deptId,
        name: deptName,
        active: 0,
        delayed: 0,
      };
      entry.active += 1;
      const info = getActualDeadlineInfo(r.slaDueAt, nowMs);
      if (info.status === "Overdue" || info.status === "Due Soon") {
        entry.delayed += 1;
      }
      stats.set(deptId, entry);
    }

    return Array.from(stats.values()).sort(
      (a, b) => b.delayed - a.delayed || b.active - a.active
    );
  }, [activeReports, deptNameById, nowMs]);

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
        `Checked ${s.evaluatedCount} active complaints: ${s.highRiskCount} need deadline attention, ${s.escalationsCreated} new supervisor alert(s) created.`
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
      {/* Local Simulated Clock Controls (Super Admin only) */}
      <SimulatedClockControls
        onChanged={() => {
          void loadInsights(false);
          onSweepComplete?.();
        }}
      />

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="font-heading text-2xl sm:text-3xl font-bold text-gray-900">
            Supervisor SLA &amp; Deadlines
          </h1>
          <p className="text-sm text-gray-600 mt-1">
            Track active complaint deadlines, see what is overdue or due soon, and
            open cases that need supervisor action.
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
            <span>Refresh</span>
          </button>
          <button
            type="button"
            onClick={runSlaSweep}
            disabled={runningCron}
            className="btn-primary px-4 py-2 text-xs inline-flex items-center gap-1.5"
          >
            <Activity className={`w-3.5 h-3.5 ${runningCron ? "animate-pulse" : ""}`} />
            <span>
              {runningCron ? "Checking Deadlines..." : "Check Deadlines Now"}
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

      {/* 3 Clear Summary Cards */}
      <section className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white rounded-2xl shadow-card border border-gray-100 p-5 flex items-center justify-between">
          <div>
            <p className="text-xs font-medium text-gray-500">Active Complaints</p>
            <p className="mt-1 text-2xl font-bold text-gray-900 tabular-nums">
              {summaryCounts.active}
            </p>
          </div>
          <div className="w-10 h-10 rounded-2xl bg-brand-50 text-brand-600 flex items-center justify-center">
            <ClipboardList className="w-5 h-5" />
          </div>
        </div>

        <div className="bg-white rounded-2xl shadow-card border border-amber-100 p-5 flex items-center justify-between">
          <div>
            <p className="text-xs font-medium text-gray-500">Due Soon (48h)</p>
            <p className="mt-1 text-2xl font-bold text-amber-700 tabular-nums">
              {summaryCounts.dueSoon}
            </p>
          </div>
          <div className="w-10 h-10 rounded-2xl bg-amber-50 text-amber-600 flex items-center justify-center">
            <Clock className="w-5 h-5" />
          </div>
        </div>

        <div className="bg-white rounded-2xl shadow-card border border-red-100 p-5 flex items-center justify-between">
          <div>
            <p className="text-xs font-medium text-gray-500">Overdue</p>
            <p className="mt-1 text-2xl font-bold text-red-600 tabular-nums">
              {summaryCounts.overdue}
            </p>
          </div>
          <div className="w-10 h-10 rounded-2xl bg-red-50 text-red-600 flex items-center justify-center">
            <AlertTriangle className="w-5 h-5" />
          </div>
        </div>
      </section>

      {/* Prioritised List of Complaints Needing Attention */}
      <section className="bg-white rounded-2xl shadow-card border border-gray-100 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-heading text-lg font-bold text-gray-900">
              Complaints Needing Attention
            </h2>
            <p className="text-xs text-gray-500">
              Ordered by urgency: overdue cases first, followed by upcoming deadlines and supervisor alerts.
            </p>
          </div>
          <span className="px-2.5 py-1 rounded-full text-xs font-semibold bg-cream-200 text-gray-800">
            {attentionList.length} case{attentionList.length === 1 ? "" : "s"}
          </span>
        </div>

        {attentionList.length === 0 ? (
          <div className="py-8 text-center space-y-2">
            <CheckCircle2 className="w-8 h-8 text-emerald-500 mx-auto" />
            <p className="text-sm font-medium text-gray-800">
              All active complaints are on track.
            </p>
            <p className="text-xs text-gray-500">
              No overdue cases, upcoming 48-hour deadlines, or open escalations.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-gray-100 border border-gray-100 rounded-2xl overflow-hidden bg-white">
            {attentionList.map((item) => (
              <div
                key={item.id}
                onClick={() => onOpenReport?.(item.id)}
                role={onOpenReport ? "button" : undefined}
                tabIndex={onOpenReport ? 0 : undefined}
                onKeyDown={(e) => {
                  if (onOpenReport && (e.key === "Enter" || e.key === " ")) {
                    e.preventDefault();
                    onOpenReport(item.id);
                  }
                }}
                className={`p-4 sm:p-5 hover:bg-cream-50/70 transition-colors space-y-2.5 ${
                  onOpenReport ? "cursor-pointer" : ""
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs font-bold text-gray-900 bg-cream-100 px-2.5 py-0.5 rounded-lg border border-orange-100">
                      {item.trackingRef}
                    </span>
                    <span
                      className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${getDeadlineBadgeClass(
                        item.deadlineStatus
                      )}`}
                    >
                      {item.deadlineStatus}
                      {item.slaDueAt ? ` · ${item.timeText}` : ""}
                    </span>
                    {item.chronicRecurrence && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-purple-100 text-purple-800">
                        <Flame className="w-3 h-3" /> Recurring Area
                      </span>
                    )}
                  </div>

                  {onOpenReport && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenReport(item.id);
                      }}
                      className="inline-flex items-center gap-1.5 text-xs font-semibold text-brand-600 hover:text-brand-700 px-3 py-1.5 rounded-xl bg-brand-50/70 hover:bg-brand-100/80 transition-colors shrink-0"
                    >
                      <span>Open &amp; Review</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                <p className="text-sm font-semibold text-gray-900 leading-snug">
                  {item.title}
                </p>

                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-gray-500">
                  <span className="inline-flex items-center gap-1 text-gray-700">
                    <Building2 className="w-3.5 h-3.5 text-gray-400" />
                    {item.departmentName}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <MapPin className="w-3.5 h-3.5 text-brand-500" />
                    {item.location}
                  </span>
                  {item.slaDueAt && (
                    <span className="inline-flex items-center gap-1">
                      <Clock className="w-3.5 h-3.5 text-gray-400" />
                      Due {new Date(item.slaDueAt).toLocaleDateString("en-IN")}
                    </span>
                  )}
                  {item.predictedRiskPct !== null && (
                    <span className="text-[11px] text-gray-400">
                      • Est. delay risk: {item.predictedRiskPct}%
                    </span>
                  )}
                </div>

                {item.deadlineStatus === "On Track" && (
                  <p className="text-xs text-gray-600">
                    <span className="font-medium text-gray-700">Alert: </span>
                    {item.attentionReason}
                  </p>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Simple Department Workload Section */}
      <section className="bg-white rounded-2xl shadow-card border border-gray-100 p-5 space-y-4">
        <div>
          <h2 className="font-heading text-lg font-bold text-gray-900">
            Department Workload
          </h2>
          <p className="text-xs text-gray-500">
            Active and deadline-sensitive complaints currently assigned to each department.
          </p>
        </div>

        {departmentWorkload.length === 0 ? (
          <p className="text-xs text-gray-500 py-4 text-center">
            No active complaints assigned to departments right now.
          </p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {departmentWorkload.map((dept) => (
              <div
                key={dept.id}
                className="rounded-xl border border-gray-200 bg-cream-50/70 p-4 flex items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-gray-900 truncate">
                    {dept.name}
                  </p>
                  <p className="text-[11px] text-gray-500 mt-0.5">
                    {dept.active} active complaint{dept.active === 1 ? "" : "s"}
                  </p>
                </div>
                <span
                  className={`px-2.5 py-1 rounded-full text-[11px] font-semibold shrink-0 ${
                    dept.delayed > 0
                      ? "bg-amber-100 text-amber-900 border border-amber-200"
                      : "bg-emerald-50 text-emerald-700 border border-emerald-200"
                  }`}
                >
                  {dept.delayed} delayed / due soon
                </span>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Secondary Expandable Section: Department Insights */}
      <section className="bg-white rounded-2xl shadow-card border border-gray-200 overflow-hidden">
        <button
          type="button"
          onClick={() => setShowInsights((prev) => !prev)}
          className="w-full px-5 py-4 flex items-center justify-between gap-3 text-left hover:bg-cream-50 transition-colors"
        >
          <div>
            <h2 className="font-heading text-base font-bold text-gray-900">
              Department Insights
            </h2>
            <p className="text-xs text-gray-500 mt-0.5">
              Historical resolution trends, recurring issue hotspots, and AI delay estimates.
            </p>
          </div>
          {showInsights ? (
            <ChevronUp className="w-5 h-5 text-gray-500 shrink-0" />
          ) : (
            <ChevronDown className="w-5 h-5 text-gray-500 shrink-0" />
          )}
        </button>

        {showInsights && (
          <div className="px-5 pb-5 pt-2 border-t border-gray-100 space-y-5">
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              {/* Historical Resolution Trends */}
              <div className="space-y-2.5">
                <h3 className="text-xs font-bold uppercase tracking-wider text-gray-500">
                  Historical Resolution Trends
                </h3>
                {worstCategories.length === 0 ? (
                  <p className="text-xs text-gray-500">No historical benchmark data.</p>
                ) : (
                  <div className="space-y-2 max-h-64 overflow-y-auto">
                    {worstCategories.slice(0, 8).map((c) => (
                      <div
                        key={c.benchmarkKey}
                        className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-cream-50 border border-gray-100 text-xs"
                      >
                        <div>
                          <p className="font-semibold text-gray-900">{c.category}</p>
                          <p className="text-[11px] text-gray-500">
                            Typical: {c.median_resolution_days}d · Target: {c.sla_days}d
                          </p>
                        </div>
                        <span className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-amber-50 text-amber-900 border border-amber-200 shrink-0">
                          {(c.predicted_breach_rate * 100).toFixed(0)}% delay estimate
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Recurring Issue Hotspots */}
              <div className="space-y-2.5">
                <h3 className="text-xs font-bold uppercase tracking-wider text-gray-500">
                  Recurring Issue Hotspots
                </h3>
                {chronicHotspots.length === 0 ? (
                  <p className="text-xs text-gray-500 bg-cream-50 rounded-xl p-4 border border-gray-100">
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

            {/* Technical Details (Nested inside Department Insights) */}
            {(formulaDoc || queryDesc) && (
              <div className="rounded-xl border border-gray-200 bg-cream-50/70">
                <button
                  type="button"
                  onClick={() => setShowTechnicalDetails((prev) => !prev)}
                  className="w-full px-4 py-2.5 flex items-center justify-between text-xs font-semibold text-gray-700"
                >
                  <span className="inline-flex items-center gap-1.5">
                    <Info className="w-3.5 h-3.5 text-brand-500" />
                    <span>Technical Details (Prediction Formula &amp; Query)</span>
                  </span>
                  {showTechnicalDetails ? (
                    <ChevronUp className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5" />
                  )}
                </button>
                {showTechnicalDetails && (
                  <div className="px-4 pb-3 pt-1 border-t border-gray-200/70 text-[11px] text-gray-600 space-y-1.5">
                    <p className="text-amber-800 font-medium">
                      All predicted delay risks are statistical estimates, not confirmed outcomes.
                    </p>
                    {formulaDoc && (
                      <p>
                        <span className="font-semibold text-gray-800">Formula: </span>
                        {formulaDoc}
                      </p>
                    )}
                    {queryDesc && (
                      <p>
                        <span className="font-semibold text-gray-800">Query: </span>
                        {queryDesc}
                      </p>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
