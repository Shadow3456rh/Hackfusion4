"use client";

import React, { useState, useEffect, useCallback } from "react";
import {
  CheckCircle2,
  Sliders,
  ArrowRightLeft,
  ExternalLink,
  RefreshCw,
  Lock,
  RotateCcw,
  AlertTriangle,
} from "lucide-react";

interface DepartmentOption {
  department_id: string;
  department_name: string;
}

interface RetrievedCase {
  grievance_id: string;
  similarity: number;
  category: string;
  resolution_text: string | null;
}

export interface QueueReportItem {
  id: string;
  trackingRef: string;
  category: string;
  categoryId?: string | null;
  subcategory?: string | null;
  departmentId?: string | null;
  departmentName?: string | null;
  assigneeId?: string | null;
  status: string;
  aiSummary: string;
  aiSummaryLabel: string;
  sentiment: string;
  emotionTags: string[];
  emotionIntensity: string | null;
  confidence: number | null;
  policyDecision: string | null;
  policyReason: string | null;
  policyNote: string | null;
  sensitive: boolean;
  duplicateGroup: {
    clusterId: string;
    reportCount: number;
    clusterStatus: string;
    isDuplicate: boolean;
  } | null;
  slaDueAt: string | null;
  slaRisk: string;
  disputeCount: number;
  needsManualReview: boolean;
  inHumanReviewQueue: boolean;
  identityHidden: boolean;
  traceId: string | null;
  traceUrl: string | null;
  retrievedCases: RetrievedCase[];
  createdAt: string;
}

interface HumanReviewPanelProps {
  officerUserId: string;
  onActionComplete?: () => Promise<void> | void;
}

export function HumanReviewPanel({
  officerUserId,
  onActionComplete,
}: HumanReviewPanelProps) {
  const [filterMode, setFilterMode] = useState<"human_review" | "disputed" | "all">(
    "human_review"
  );
  const [items, setItems] = useState<QueueReportItem[]>([]);
  const [departments, setDepartments] = useState<DepartmentOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [activeModal, setActiveModal] = useState<{
    report: QueueReportItem;
    mode: "OVERRIDE" | "REASSIGN";
  } | null>(null);
  const [overrideReason, setOverrideReason] = useState("");
  const [overrideStatus, setOverrideStatus] = useState("IN_PROGRESS");
  const [overridePolicyDecision, setOverridePolicyDecision] = useState<
    "AUTO_RESOLVE" | "HUMAN_REVIEW"
  >("HUMAN_REVIEW");
  const [reassignDeptId, setReassignDeptId] = useState("");
  const [reassignNote, setReassignNote] = useState("");
  const [feedback, setFeedback] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  const loadQueue = useCallback(async () => {
    setLoading(true);
    try {
      const [qRes, dRes] = await Promise.all([
        fetch(`/api/officer/queue?filter=${filterMode}&limit=100`, {
          cache: "no-store",
        }),
        fetch("/api/mock/departments", { cache: "no-store" }),
      ]);
      const [qJson, dJson] = await Promise.all([qRes.json(), dRes.json()]);
      if (qRes.ok && qJson.success && Array.isArray(qJson.data)) {
        setItems(qJson.data);
      }
      if (dRes.ok && dJson.success && Array.isArray(dJson.data)) {
        setDepartments(dJson.data);
      }
    } catch (err) {
      setFeedback({
        type: "error",
        text: err instanceof Error ? err.message : "Failed to load queue",
      });
    } finally {
      setLoading(false);
    }
  }, [filterMode]);

  useEffect(() => {
    loadQueue();
  }, [loadQueue]);

  async function submitApprove(report: QueueReportItem) {
    setBusyId(report.id);
    setFeedback(null);
    try {
      const res = await fetch("/api/officer/review", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          reportId: report.id,
          action: "APPROVE",
          userId: officerUserId,
          reason: "Officer approved AI routing after review.",
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || "Approve failed");
      }
      setFeedback({
        type: "success",
        text: `Approved ${report.trackingRef} as HUMAN_OFFICER (${officerUserId}).`,
      });
      await loadQueue();
      await onActionComplete?.();
    } catch (err) {
      setFeedback({
        type: "error",
        text: err instanceof Error ? err.message : "Approve failed",
      });
    } finally {
      setBusyId(null);
    }
  }

  async function submitModalAction(e: React.FormEvent) {
    e.preventDefault();
    if (!activeModal) return;
    const { report, mode } = activeModal;
    setBusyId(report.id);
    setFeedback(null);

    try {
      const payload =
        mode === "OVERRIDE"
          ? {
              reportId: report.id,
              action: "OVERRIDE",
              userId: officerUserId,
              reason: overrideReason,
              targetStatus: overrideStatus,
              policyDecision: overridePolicyDecision,
            }
          : {
              reportId: report.id,
              action: "REASSIGN",
              userId: officerUserId,
              departmentId: reassignDeptId,
              reason: reassignNote || undefined,
            };

      const res = await fetch("/api/officer/review", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || `${mode} failed`);
      }

      setActiveModal(null);
      setOverrideReason("");
      setReassignNote("");
      setFeedback({
        type: "success",
        text: `${mode} saved for ${report.trackingRef} (logged as HUMAN_OFFICER: ${officerUserId}).`,
      });
      await loadQueue();
      await onActionComplete?.();
    } catch (err) {
      setFeedback({
        type: "error",
        text: err instanceof Error ? err.message : `${mode} failed`,
      });
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="font-heading text-2xl sm:text-3xl font-bold text-gray-900">
            Human Review Queue
          </h1>
          <p className="text-sm text-gray-600 mt-1">
            Disputed, sensitive, low-confidence, and escalated grievances requiring
            officer sign-off. Every Approve, Override, or Reassign writes a{" "}
            <span className="font-mono text-xs">HUMAN_OFFICER</span> audit row.
          </p>
        </div>

        <button
          type="button"
          onClick={loadQueue}
          disabled={loading}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-white border border-gray-200 text-sm font-medium text-gray-700 hover:bg-cream-200 transition-colors self-start"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} />
          <span>{loading ? "Loading..." : "Refresh Queue"}</span>
        </button>
      </div>

      {/* Filter Pills */}
      <div className="flex flex-wrap gap-2">
        {(
          [
            { id: "human_review", label: "Human Review Queue" },
            { id: "disputed", label: "Reopened / Disputed" },
            { id: "all", label: "All Queue Items" },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setFilterMode(tab.id)}
            className={`px-3.5 py-2 rounded-xl text-xs font-semibold transition-colors ${
              filterMode === tab.id
                ? "bg-brand-500 text-white"
                : "bg-white border border-gray-200 text-gray-700 hover:bg-cream-200"
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {feedback && (
        <div
          className={`p-3.5 rounded-xl text-xs border ${
            feedback.type === "success"
              ? "bg-emerald-50 border-emerald-200 text-emerald-800"
              : "bg-red-50 border-red-200 text-red-700"
          }`}
        >
          {feedback.text}
        </div>
      )}

      {items.length === 0 ? (
        <div className="bg-white rounded-2xl border border-gray-100 p-10 text-center text-sm text-gray-500">
          {loading ? "Loading review queue..." : "No grievances match this queue filter."}
        </div>
      ) : (
        <div className="space-y-3">
          {items.map((item) => (
            <div
              key={item.id}
              className="bg-white rounded-2xl shadow-card border border-gray-100 p-5 space-y-3"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs font-bold px-2.5 py-1 rounded-lg bg-cream-200 text-gray-900">
                      {item.trackingRef}
                    </span>
                    <span className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-amber-50 text-amber-800 border border-amber-200">
                      {item.status}
                    </span>
                    {item.disputeCount > 0 && (
                      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-purple-100 text-purple-800 border border-purple-200">
                        <RotateCcw className="w-3 h-3" />
                        Disputed ×{item.disputeCount}
                      </span>
                    )}
                    {item.identityHidden && (
                      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-gray-900 text-white">
                        <Lock className="w-3 h-3" />
                        Identity Masked
                      </span>
                    )}
                    {item.sensitive && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-red-50 text-red-700 border border-red-200">
                        <AlertTriangle className="w-3 h-3" />
                        Sensitive
                      </span>
                    )}
                  </div>
                  <p className="text-sm font-semibold text-gray-900">
                    {item.category}
                    {item.subcategory ? ` — ${item.subcategory}` : ""}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={busyId === item.id}
                    onClick={() => submitApprove(item)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs font-semibold"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    Approve
                  </button>
                  <button
                    type="button"
                    disabled={busyId === item.id}
                    onClick={() => {
                      setOverrideStatus(item.status === "RESOLVED" ? "RESOLVED" : "IN_PROGRESS");
                      setOverridePolicyDecision(
                        item.policyDecision === "AUTO_RESOLVE"
                          ? "AUTO_RESOLVE"
                          : "HUMAN_REVIEW"
                      );
                      setOverrideReason("");
                      setActiveModal({ report: item, mode: "OVERRIDE" });
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 disabled:opacity-60 text-white text-xs font-semibold"
                  >
                    <Sliders className="w-3.5 h-3.5" />
                    Override
                  </button>
                  <button
                    type="button"
                    disabled={busyId === item.id}
                    onClick={() => {
                      setReassignDeptId(
                        item.departmentId || departments[0]?.department_id || ""
                      );
                      setReassignNote("");
                      setActiveModal({ report: item, mode: "REASSIGN" });
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white border border-gray-300 hover:bg-cream-100 text-gray-800 text-xs font-semibold"
                  >
                    <ArrowRightLeft className="w-3.5 h-3.5" />
                    Reassign
                  </button>
                </div>
              </div>

              {/* AI Summary + Unverified Label */}
              <div className="rounded-xl bg-cream-50 border border-orange-100 p-3 space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-gray-500">
                    AI Summary
                  </span>
                  <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200">
                    {item.aiSummaryLabel}
                  </span>
                </div>
                <p className="text-xs text-gray-800">{item.aiSummary}</p>
              </div>

              {/* Metadata Grid */}
              <div className="grid grid-cols-2 md:grid-cols-5 gap-2.5 text-xs">
                <div className="rounded-xl border border-gray-100 bg-gray-50/70 p-2.5">
                  <p className="text-[10px] uppercase text-gray-500 font-semibold">
                    Sentiment / Confidence
                  </p>
                  <p className="font-semibold text-gray-900 mt-0.5 capitalize">
                    {item.sentiment} ·{" "}
                    {item.confidence != null
                      ? `${Math.round(item.confidence * 100)}%`
                      : "N/A"}
                  </p>
                </div>

                <div className="rounded-xl border border-gray-100 bg-gray-50/70 p-2.5">
                  <p className="text-[10px] uppercase text-gray-500 font-semibold">
                    Policy &amp; Rule
                  </p>
                  <p className="font-semibold text-gray-900 mt-0.5">
                    {item.policyDecision || "HUMAN_REVIEW"}
                  </p>
                  <p className="text-[10px] font-mono text-gray-600 truncate">
                    {item.policyReason || "RULE_DEFAULT"}
                  </p>
                </div>

                <div className="rounded-xl border border-gray-100 bg-gray-50/70 p-2.5">
                  <p className="text-[10px] uppercase text-gray-500 font-semibold">
                    Department
                  </p>
                  <p className="font-semibold text-gray-900 mt-0.5 truncate">
                    {item.departmentName || item.departmentId || "Unassigned"}
                  </p>
                </div>

                <div className="rounded-xl border border-gray-100 bg-gray-50/70 p-2.5">
                  <p className="text-[10px] uppercase text-gray-500 font-semibold">
                    Duplicate Group
                  </p>
                  <p className="font-semibold text-gray-900 mt-0.5">
                    {item.duplicateGroup
                      ? `${item.duplicateGroup.reportCount} report(s)`
                      : "Standalone"}
                  </p>
                </div>

                <div className="rounded-xl border border-gray-100 bg-gray-50/70 p-2.5">
                  <p className="text-[10px] uppercase text-gray-500 font-semibold">
                    SLA Risk
                  </p>
                  <p
                    className={`font-bold mt-0.5 ${
                      ["BREACHED", "CRITICAL", "HIGH"].includes(item.slaRisk)
                        ? "text-red-700"
                        : "text-gray-800"
                    }`}
                  >
                    {item.slaRisk}
                  </p>
                </div>
              </div>

              {item.policyNote && (
                <p className="text-[11px] text-gray-600">
                  <strong className="text-gray-800">Policy Note:</strong>{" "}
                  {item.policyNote}
                </p>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px] text-gray-500">
                <span>
                  RAG Evidence: {item.retrievedCases?.length ?? 0} similar historical
                  case(s)
                </span>
                {item.traceUrl ? (
                  <a
                    href={item.traceUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 font-semibold text-brand-600 hover:text-brand-700 underline"
                  >
                    <span>Langfuse Trace ({item.traceId?.slice(0, 10)}...)</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                ) : (
                  <span>No trace ID recorded</span>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Override / Reassign Modal */}
      {activeModal && (
        <div
          className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4"
          onClick={() => setActiveModal(null)}
        >
          <form
            onSubmit={submitModalAction}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md bg-white rounded-2xl shadow-xl border border-gray-200 p-6 space-y-4"
          >
            <h2 className="font-heading text-lg font-bold text-gray-900">
              {activeModal.mode === "OVERRIDE"
                ? `Override Policy / Status — ${activeModal.report.trackingRef}`
                : `Reassign Department — ${activeModal.report.trackingRef}`}
            </h2>

            {activeModal.mode === "OVERRIDE" ? (
              <>
                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">
                    Override Policy Decision
                  </label>
                  <select
                    value={overridePolicyDecision}
                    onChange={(e) =>
                      setOverridePolicyDecision(
                        e.target.value as "AUTO_RESOLVE" | "HUMAN_REVIEW"
                      )
                    }
                    className="w-full px-3 py-2 rounded-xl border border-gray-300 text-xs"
                  >
                    <option value="HUMAN_REVIEW">HUMAN_REVIEW</option>
                    <option value="AUTO_RESOLVE">AUTO_RESOLVE</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">
                    Target Status
                  </label>
                  <select
                    value={overrideStatus}
                    onChange={(e) => setOverrideStatus(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-gray-300 text-xs"
                  >
                    <option value="UNDER_REVIEW">UNDER_REVIEW</option>
                    <option value="IN_PROGRESS">IN_PROGRESS</option>
                    <option value="RESOLVED">RESOLVED</option>
                    <option value="CLOSED">CLOSED</option>
                    <option value="REOPENED">REOPENED</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">
                    Override Reason (Required)
                  </label>
                  <textarea
                    required
                    minLength={3}
                    rows={3}
                    value={overrideReason}
                    onChange={(e) => setOverrideReason(e.target.value)}
                    placeholder="Explain why AI routing/policy decision is being overridden..."
                    className="w-full px-3 py-2 rounded-xl border border-gray-300 text-xs"
                  />
                </div>
              </>
            ) : (
              <>
                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">
                    Target Department (from DB)
                  </label>
                  <select
                    required
                    value={reassignDeptId}
                    onChange={(e) => setReassignDeptId(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-gray-300 text-xs"
                  >
                    {departments.map((d) => (
                      <option key={d.department_id} value={d.department_id}>
                        {d.department_id} — {d.department_name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">
                    Reassignment Note (Optional)
                  </label>
                  <input
                    type="text"
                    value={reassignNote}
                    onChange={(e) => setReassignNote(e.target.value)}
                    placeholder="Reason for transfer to new department..."
                    className="w-full px-3 py-2 rounded-xl border border-gray-300 text-xs"
                  />
                </div>
              </>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setActiveModal(null)}
                className="px-4 py-2 rounded-xl border border-gray-200 text-xs font-semibold text-gray-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busyId === activeModal.report.id}
                className="btn-primary px-4 py-2 text-xs"
              >
                {busyId === activeModal.report.id ? "Saving..." : "Confirm"}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
