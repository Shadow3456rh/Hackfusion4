"use client";

import React, { useState, useEffect, useCallback } from "react";
import {
  CheckCircle2,
  XCircle,
  Pencil,
  MessageSquareMore,
  RefreshCw,
  ShieldAlert,
  MapPin,
  Clock,
  ChevronRight,
  ChevronDown,
  ChevronUp,
  X,
  History,
  Sparkles,
  Building2,
} from "lucide-react";
import { VoiceLoader } from "@/components/ui/VoiceLoader";
import { extractOfficerInfoRequest } from "@/components/ui/OfficerInfoRequestCard";

interface DepartmentOption {
  department_id: string;
  department_name: string;
}

interface AuditHistoryItem {
  id: string;
  actor: string;
  userId?: string | null;
  action: string;
  reasoning?: string | null;
  metadata?: string | null;
  timestamp: string;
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
  structuredDescription?: string | null;
  locationText?: string | null;
  address?: string | null;
  severity?: number;
  urgencyReason?: string | null;
  durationText?: string | null;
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
  statusUpdates?: Array<{
    id: string;
    status: string;
    actor?: string | null;
    note: string | null;
    createdAt: string;
  }>;
  auditHistory?: AuditHistoryItem[];
  createdAt: string;
}

interface HumanReviewPanelProps {
  officerUserId: string;
  onActionComplete?: () => Promise<void> | void;
}

function getReviewStatusMeta(report: QueueReportItem): {
  label: string;
  badgeClass: string;
} {
  if (report.policyReason === "CITIZEN_INFO_PROVIDED") {
    return {
      label: "Clarification Received",
      badgeClass: "bg-[#ECFDF5] text-[#059669] border border-[#A7F3D0]",
    };
  }
  if (report.policyReason === "MORE_INFO_REQUIRED") {
    return {
      label: "More Information Required",
      badgeClass: "bg-amber-50 text-amber-800 border border-amber-200",
    };
  }
  if (report.status === "CLOSED" && report.policyReason === "OFFICER_REJECTED") {
    return {
      label: "Rejected",
      badgeClass: "bg-[#FEE2E2] text-[#DC5252] border border-[#FECACA]",
    };
  }
  if (
    !report.needsManualReview &&
    ["IN_PROGRESS", "RESOLVED", "ACKNOWLEDGED"].includes(report.status)
  ) {
    return {
      label: "Approved",
      badgeClass: "bg-[#ECFDF5] text-[#059669] border border-[#A7F3D0]",
    };
  }
  return {
    label: "Pending Review",
    badgeClass: "bg-[#F1F5F9] text-[#334155] border border-[#CBD5E1]",
  };
}

function getPlainReviewReason(report: QueueReportItem): string {
  if (report.sensitive) {
    return "Sensitive complaint — requires human verification (never auto-closed by AI)";
  }
  if (report.disputeCount > 0 || report.status === "REOPENED") {
    return "Citizen disputed or reopened this case";
  }
  if (report.policyReason === "CITIZEN_INFO_PROVIDED") {
    return "Citizen submitted requested clarification — ready for review";
  }
  if (report.policyReason === "MORE_INFO_REQUIRED") {
    return "Waiting for additional details from citizen";
  }
  if (report.confidence !== null && report.confidence < 0.7) {
    return `Low AI confidence (${Math.round(report.confidence * 100)}%) — please verify details`;
  }
  if (report.policyReason) {
    return report.policyReason
      .replace(/_/g, " ")
      .toLowerCase()
      .replace(/^\w/, (c) => c.toUpperCase());
  }
  return "Flagged for officer verification";
}

function formatAuditAction(action: string): string {
  const map: Record<string, string> = {
    HUMAN_REVIEW_APPROVED: "Approved by Officer",
    HUMAN_REVIEW_REJECTED: "Rejected by Officer",
    HUMAN_REVIEW_MORE_INFO_REQUESTED: "Requested More Information",
    CITIZEN_INFO_PROVIDED: "Citizen Provided Clarification",
    HUMAN_POLICY_OVERRIDE: "Details / Decision Corrected",
    HUMAN_REASSIGN: "Department Reassigned",
    STATUS_TRANSITION: "Status Updated",
  };
  return map[action] || action.replace(/_/g, " ").toLowerCase();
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
  const [selectedReport, setSelectedReport] = useState<QueueReportItem | null>(null);
  const [actionMode, setActionMode] = useState<
    "NONE" | "REJECT" | "REQUEST_INFO" | "CORRECT"
  >("NONE");
  const [actionReason, setActionReason] = useState("");
  const [correctCategory, setCorrectCategory] = useState("");
  const [correctLocation, setCorrectLocation] = useState("");
  const [correctSeverity, setCorrectSeverity] = useState(3);
  const [correctDeptId, setCorrectDeptId] = useState("");
  const [auditHistoryOpen, setAuditHistoryOpen] = useState(false);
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
        setSelectedReport((prev) =>
          prev ? qJson.data.find((d: QueueReportItem) => d.id === prev.id) || null : null
        );
      }
      if (dRes.ok && dJson.success && Array.isArray(dJson.data)) {
        setDepartments(dJson.data);
      }
    } catch (err) {
      setFeedback({
        type: "error",
        text: err instanceof Error ? err.message : "Failed to load review queue",
      });
    } finally {
      setLoading(false);
    }
  }, [filterMode]);

  useEffect(() => {
    loadQueue();
  }, [loadQueue]);

  function openReport(report: QueueReportItem) {
    setSelectedReport(report);
    setActionMode("NONE");
    setActionReason("");
    setAuditHistoryOpen(false);
    setCorrectCategory(report.category);
    setCorrectLocation(report.locationText || report.address || "");
    setCorrectSeverity(report.severity ?? 3);
    setCorrectDeptId(report.departmentId || "");
  }

  async function submitOfficerAction(
    report: QueueReportItem,
    payload: Record<string, unknown>,
    successMsg: string
  ) {
    setBusyId(report.id);
    setFeedback(null);
    try {
      const res = await fetch("/api/officer/review", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          reportId: report.id,
          userId: officerUserId,
          ...payload,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || "Action failed");
      }
      setActionMode("NONE");
      setActionReason("");
      setFeedback({ type: "success", text: successMsg });
      await loadQueue();
      await onActionComplete?.();
    } catch (err) {
      setFeedback({
        type: "error",
        text: err instanceof Error ? err.message : "Action failed",
      });
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="font-heading text-2xl sm:text-3xl font-bold text-gray-900">
            Human Review Queue
          </h1>
          <p className="text-sm text-gray-600 mt-1">
            Complaints requiring officer verification, approval, or citizen follow-up.
            Sensitive complaints are always reviewed by an officer and never closed automatically.
          </p>
        </div>

        <button
          type="button"
          onClick={loadQueue}
          disabled={loading}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-white border border-gray-200 text-sm font-medium text-gray-700 hover:bg-cream-200 transition-colors self-start"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} />
          <span>{loading ? "Loading..." : "Refresh"}</span>
        </button>
      </div>

      {/* Filter Tabs */}
      <div className="flex flex-wrap gap-2">
        {(
          [
            { id: "human_review", label: "Needs Review" },
            { id: "disputed", label: "Reopened / Disputed" },
            { id: "all", label: "All Cases" },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setFilterMode(tab.id)}
            className={`px-3.5 py-2 rounded-xl text-xs font-semibold transition-colors ${
              filterMode === tab.id
                ? "bg-[#0F172A] text-white shadow-sm"
                : "bg-white border border-[#DCE3E1] text-[#475569] hover:bg-[#F1F5F9] hover:text-[#0F172A]"
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {feedback && (
        <div
          className={`p-3.5 rounded-xl text-xs font-medium border ${
            feedback.type === "success"
              ? "bg-emerald-50 border-emerald-200 text-emerald-800"
              : "bg-red-50 border-red-200 text-red-700"
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* Queue List */}
      {loading && items.length === 0 ? (
        <div className="bg-white rounded-2xl border border-gray-100 p-8 text-center text-sm text-gray-500">
          Loading complaints for review...
        </div>
      ) : items.length === 0 ? (
        <div className="bg-white rounded-2xl border border-gray-100 p-8 text-center text-sm text-gray-500">
          No complaints currently waiting for human review.
        </div>
      ) : (
        <div className="space-y-3">
          {items.map((item) => {
            const statusMeta = getReviewStatusMeta(item);
            const confidencePct =
              item.confidence != null ? `${Math.round(item.confidence * 100)}%` : "N/A";
            const locationDisplay =
              item.locationText || item.address || "Location not specified";

            return (
              <div
                key={item.id}
                onClick={() => openReport(item)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") openReport(item);
                }}
                className={`bg-white rounded-2xl shadow-card border p-4 sm:p-5 transition-all cursor-pointer hover:border-brand-300 ${
                  item.sensitive
                    ? "border-red-200 bg-red-50/20"
                    : "border-gray-100"
                }`}
              >
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                  <div className="space-y-2 flex-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-bold text-gray-900 bg-cream-200 px-2.5 py-0.5 rounded-lg">
                        {item.trackingRef}
                      </span>
                      <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${statusMeta.badgeClass}`}>
                        {statusMeta.label}
                      </span>
                      {item.sensitive && (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-red-100 text-red-800 border border-red-200">
                          <ShieldAlert className="w-3 h-3" />
                          Sensitive · Human Only
                        </span>
                      )}
                      <span className="text-xs font-medium text-gray-700">
                        {item.category}
                        {item.subcategory ? ` — ${item.subcategory}` : ""}
                      </span>
                    </div>

                    <p className="text-sm text-gray-800 line-clamp-2">
                      {item.aiSummary}
                    </p>

                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-gray-500">
                      <span className="inline-flex items-center gap-1">
                        <MapPin className="w-3.5 h-3.5 text-brand-500" />
                        {locationDisplay}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Sparkles className="w-3.5 h-3.5 text-amber-500" />
                        Confidence: {confidencePct}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Clock className="w-3.5 h-3.5 text-gray-400" />
                        {new Date(item.createdAt).toLocaleDateString("en-IN")}
                      </span>
                    </div>

                    <p className="text-xs font-medium text-amber-800 bg-amber-50/80 border border-amber-200/70 rounded-lg px-3 py-1.5 inline-block">
                      Reason: {getPlainReviewReason(item)}
                    </p>
                    {(() => {
                      const infoSummary = extractOfficerInfoRequest({
                        id: item.id,
                        status: item.status,
                        policyReason: item.policyReason,
                        statusUpdates: item.statusUpdates ?? [],
                        auditLogs: (item.auditHistory ?? []).map((a) => ({
                          id: a.id,
                          actor: a.actor,
                          action: a.action,
                          reasoning: a.reasoning || "",
                          timestamp: a.timestamp,
                        })),
                      });
                      if (!infoSummary) return null;
                      return infoSummary.latestReply ? (
                        <div className="mt-2 rounded-lg bg-emerald-50 border border-emerald-200 px-3 py-1.5 text-xs text-emerald-950">
                          <span className="font-semibold text-emerald-800">Citizen Answer:</span>{" "}
                          {infoSummary.latestReply}
                        </div>
                      ) : (
                        <div className="mt-2 rounded-lg bg-amber-50/60 border border-amber-200 px-3 py-1.5 text-xs text-amber-900">
                          <span className="font-semibold">Asked:</span> {infoSummary.question}
                        </div>
                      );
                    })()}
                  </div>

                  <div className="flex items-center gap-2 self-end sm:self-center shrink-0">
                    <span className="inline-flex items-center gap-1 text-xs font-semibold text-brand-600">
                      Open Review
                      <ChevronRight className="w-4 h-4" />
                    </span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Detail & Decision Centered Card Popup */}
      {selectedReport && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6">
          <div
            className="fixed inset-0 bg-[#0F172A]/45 backdrop-blur-[2px] transition-opacity"
            onClick={() => setSelectedReport(null)}
          />
          <div
            role="dialog"
            aria-modal="true"
            className="relative z-10 w-full max-w-2xl max-h-[90vh] bg-white rounded-3xl shadow-[0_24px_60px_-15px_rgba(15,23,42,0.22)] border border-[#DCE3E1] flex flex-col overflow-hidden animate-fade-slide"
          >
            <div className="px-6 py-4 border-b border-[#DCE3E1] bg-[#F8FAFC] flex items-center justify-between gap-3 shrink-0">
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-mono text-sm font-bold text-gray-900">
                    {selectedReport.trackingRef}
                  </span>
                  <span
                    className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${
                      getReviewStatusMeta(selectedReport).badgeClass
                    }`}
                  >
                    {getReviewStatusMeta(selectedReport).label}
                  </span>
                </div>
                <p className="text-xs text-gray-500 mt-0.5">
                  {selectedReport.category}
                  {selectedReport.subcategory ? ` · ${selectedReport.subcategory}` : ""}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedReport(null)}
                className="p-2 rounded-full text-[#475569] hover:bg-[#E2E8F0]/60 transition-colors"
                aria-label="Close review details"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-6 space-y-5">
              {selectedReport.sensitive && (
                <div className="rounded-xl bg-red-50 border border-red-200 p-4 flex items-start gap-3">
                  <ShieldAlert className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
                  <div className="text-xs text-red-900 space-y-1">
                    <p className="font-bold">Sensitive Complaint — Human Verification Required</p>
                    <p>
                      {selectedReport.policyNote ||
                        "This complaint belongs to a sensitive category. AI is strictly prevented from automatically closing or resolving this case without officer sign-off."}
                    </p>
                  </div>
                </div>
              )}

              <div className="rounded-2xl bg-[#F8FAFC] border border-[#DCE3E1] p-4 space-y-3 text-xs">
                <div>
                  <span className="text-[10px] font-mono uppercase tracking-wider text-gray-500">
                    Complaint Summary
                  </span>
                  <p className="mt-1 text-sm text-gray-900 leading-relaxed">
                    {selectedReport.structuredDescription || selectedReport.aiSummary}
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-gray-200/70">
                  <div>
                    <span className="text-[10px] font-mono uppercase tracking-wider text-gray-500">
                      Location
                    </span>
                    <p className="mt-0.5 font-medium text-gray-800 flex items-center gap-1">
                      <MapPin className="w-3.5 h-3.5 text-brand-500 shrink-0" />
                      {selectedReport.locationText || selectedReport.address || "Not specified"}
                    </p>
                  </div>
                  <div>
                    <span className="text-[10px] font-mono uppercase tracking-wider text-gray-500">
                      Assigned Department
                    </span>
                    <p className="mt-0.5 font-medium text-gray-800 flex items-center gap-1">
                      <Building2 className="w-3.5 h-3.5 text-gray-500 shrink-0" />
                      {selectedReport.departmentName || selectedReport.departmentId || "Unassigned"}
                    </p>
                  </div>
                  <div>
                    <span className="text-[10px] font-mono uppercase tracking-wider text-gray-500">
                      Reason for Review
                    </span>
                    <p className="mt-0.5 font-medium text-amber-800">
                      {getPlainReviewReason(selectedReport)}
                    </p>
                  </div>
                  <div>
                    <span className="text-[10px] font-mono uppercase tracking-wider text-gray-500">
                      AI Confidence &amp; Severity
                    </span>
                    <p className="mt-0.5 font-medium text-gray-800">
                      {selectedReport.confidence != null
                        ? `${Math.round(selectedReport.confidence * 100)}% confidence`
                        : "Confidence N/A"}{" "}
                      · Severity {selectedReport.severity ?? 3}/5
                    </p>
                  </div>
                </div>
              </div>

              {(() => {
                const infoSummary = extractOfficerInfoRequest({
                  id: selectedReport.id,
                  status: selectedReport.status,
                  policyReason: selectedReport.policyReason,
                  statusUpdates: selectedReport.statusUpdates ?? [],
                  auditLogs: (selectedReport.auditHistory ?? []).map((a) => ({
                    id: a.id,
                    actor: a.actor,
                    action: a.action,
                    reasoning: a.reasoning || "",
                    timestamp: a.timestamp,
                  })),
                });
                if (!infoSummary) return null;
                return (
                  <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-4 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-amber-900">
                        <MessageSquareMore className="w-4 h-4" />
                        Officer Question &amp; Citizen Clarification
                      </span>
                      <span
                        className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                          infoSummary.awaitingReply
                            ? "bg-amber-100 text-amber-900 border-amber-300"
                            : "bg-emerald-50 text-emerald-700 border-emerald-200"
                        }`}
                      >
                        {infoSummary.awaitingReply ? "Awaiting Reply" : "Answered"}
                      </span>
                    </div>
                    <div className="rounded-xl bg-white border border-amber-200/70 p-3 text-xs space-y-1">
                      <div className="flex items-center justify-between text-[11px] font-semibold text-amber-900">
                        <span>Officer Asked</span>
                        <span>{new Date(infoSummary.requestedAt).toLocaleString("en-IN")}</span>
                      </div>
                      <p className="text-gray-900 leading-relaxed">{infoSummary.question}</p>
                    </div>
                    {infoSummary.latestReply && (
                      <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-3 text-xs space-y-1">
                        <div className="flex items-center justify-between text-[11px] font-semibold text-emerald-800">
                          <span>Citizen Answered</span>
                          {infoSummary.repliedAt && (
                            <span>
                              {new Date(infoSummary.repliedAt).toLocaleString("en-IN")}
                            </span>
                          )}
                        </div>
                        <p className="text-emerald-950 font-medium leading-relaxed">
                          {infoSummary.latestReply}
                        </p>
                      </div>
                    )}
                  </div>
                );
              })()}

              {/* Officer Actions */}
              <div className="rounded-2xl border border-gray-200 p-4 space-y-4">
                <h3 className="text-sm font-bold text-gray-900">Officer Decision</h3>

                {feedback && (
                  <div
                    className={`p-3 rounded-xl text-xs font-medium border ${
                      feedback.type === "success"
                        ? "bg-emerald-50 border-emerald-200 text-emerald-800"
                        : "bg-red-50 border-red-200 text-red-700"
                    }`}
                  >
                    {feedback.text}
                  </div>
                )}

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  <button
                    type="button"
                    disabled={busyId === selectedReport.id}
                    onClick={() =>
                      submitOfficerAction(
                        selectedReport,
                        {
                          action: "APPROVE",
                          reason: "Officer approved complaint details and routing.",
                        },
                        `Approved ${selectedReport.trackingRef}.`
                      )
                    }
                    className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700 disabled:opacity-60"
                  >
                    {busyId === selectedReport.id && actionMode === "NONE" ? (
                      <>
                        <VoiceLoader size="xs" inline barClassName="bg-white" />
                        <span>Approving...</span>
                      </>
                    ) : (
                      <>
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>Approve</span>
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    disabled={busyId === selectedReport.id}
                    onClick={() => {
                      setActionMode(actionMode === "REJECT" ? "NONE" : "REJECT");
                      setActionReason("");
                    }}
                    className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl bg-red-50 text-red-700 border border-red-200 text-xs font-semibold hover:bg-red-100 disabled:opacity-50"
                  >
                    <XCircle className="w-3.5 h-3.5" />
                    <span>Reject</span>
                  </button>

                  <button
                    type="button"
                    disabled={busyId === selectedReport.id}
                    onClick={() => {
                      setActionMode(actionMode === "CORRECT" ? "NONE" : "CORRECT");
                      setActionReason("");
                    }}
                    className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl bg-cream-100 text-gray-800 border border-orange-200 text-xs font-semibold hover:bg-cream-200 disabled:opacity-50"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    <span>Correct Details</span>
                  </button>

                  <button
                    type="button"
                    disabled={busyId === selectedReport.id}
                    onClick={() => {
                      setActionMode(
                        actionMode === "REQUEST_INFO" ? "NONE" : "REQUEST_INFO"
                      );
                      setActionReason("");
                    }}
                    className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl bg-amber-50 text-amber-800 border border-amber-200 text-xs font-semibold hover:bg-amber-100 disabled:opacity-50"
                  >
                    <MessageSquareMore className="w-3.5 h-3.5" />
                    <span>Request Info</span>
                  </button>
                </div>

                {actionMode === "REJECT" && (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      submitOfficerAction(
                        selectedReport,
                        { action: "REJECT", reason: actionReason },
                        `Rejected ${selectedReport.trackingRef}.`
                      );
                    }}
                    className="space-y-3 pt-2 border-t border-gray-100"
                  >
                    <label className="block text-xs font-semibold text-gray-700">
                      Reason for rejection (logged in audit history)
                    </label>
                    <textarea
                      rows={2}
                      required
                      minLength={3}
                      disabled={busyId === selectedReport.id}
                      value={actionReason}
                      onChange={(e) => setActionReason(e.target.value)}
                      placeholder="e.g. Duplicate submission or outside municipal jurisdiction..."
                      className="input-field py-2 text-xs disabled:opacity-60"
                    />
                    <button
                      type="submit"
                      disabled={busyId === selectedReport.id}
                      className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-red-600 text-white text-xs font-semibold hover:bg-red-700 disabled:opacity-60"
                    >
                      {busyId === selectedReport.id ? (
                        <>
                          <VoiceLoader size="xs" inline barClassName="bg-white" />
                          <span>Rejecting...</span>
                        </>
                      ) : (
                        "Confirm Rejection"
                      )}
                    </button>
                  </form>
                )}

                {actionMode === "REQUEST_INFO" && (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      submitOfficerAction(
                        selectedReport,
                        { action: "REQUEST_INFO", reason: actionReason },
                        `Requested more information for ${selectedReport.trackingRef}.`
                      );
                    }}
                    className="space-y-3 pt-2 border-t border-gray-100"
                  >
                    <label className="block text-xs font-semibold text-gray-700">
                      What additional information is needed from the citizen?
                    </label>
                    <textarea
                      rows={2}
                      required
                      minLength={3}
                      disabled={busyId === selectedReport.id}
                      value={actionReason}
                      onChange={(e) => setActionReason(e.target.value)}
                      placeholder="e.g. Please share exact street landmark or photo of the damaged pole..."
                      className="input-field py-2 text-xs disabled:opacity-60"
                    />
                    <button
                      type="submit"
                      disabled={busyId === selectedReport.id}
                      className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-amber-600 text-white text-xs font-semibold hover:bg-amber-700 disabled:opacity-60"
                    >
                      {busyId === selectedReport.id ? (
                        <>
                          <VoiceLoader size="xs" inline barClassName="bg-white" />
                          <span>Sending request...</span>
                        </>
                      ) : (
                        "Send Info Request"
                      )}
                    </button>
                  </form>
                )}

                {actionMode === "CORRECT" && (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      submitOfficerAction(
                        selectedReport,
                        {
                          action: "OVERRIDE",
                          reason: actionReason,
                          category: correctCategory || undefined,
                          locationText: correctLocation || undefined,
                          severity: correctSeverity,
                          departmentId: correctDeptId || undefined,
                          targetStatus: "IN_PROGRESS",
                        },
                        `Corrected details for ${selectedReport.trackingRef}.`
                      );
                    }}
                    className="space-y-3 pt-2 border-t border-gray-100 text-xs"
                  >
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block font-semibold text-gray-700 mb-1">
                          Category
                        </label>
                        <input
                          type="text"
                          value={correctCategory}
                          onChange={(e) => setCorrectCategory(e.target.value)}
                          className="input-field py-2 text-xs"
                        />
                      </div>
                      <div>
                        <label className="block font-semibold text-gray-700 mb-1">
                          Department
                        </label>
                        <select
                          value={correctDeptId}
                          onChange={(e) => setCorrectDeptId(e.target.value)}
                          className="input-field py-2 text-xs"
                        >
                          <option value="">Keep current department</option>
                          {departments.map((d) => (
                            <option key={d.department_id} value={d.department_id}>
                              {d.department_name}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block font-semibold text-gray-700 mb-1">
                          Location
                        </label>
                        <input
                          type="text"
                          value={correctLocation}
                          onChange={(e) => setCorrectLocation(e.target.value)}
                          className="input-field py-2 text-xs"
                        />
                      </div>
                      <div>
                        <label className="block font-semibold text-gray-700 mb-1">
                          Severity (1–5)
                        </label>
                        <select
                          value={correctSeverity}
                          onChange={(e) => setCorrectSeverity(Number(e.target.value))}
                          className="input-field py-2 text-xs"
                        >
                          {[1, 2, 3, 4, 5].map((n) => (
                            <option key={n} value={n}>
                              {n} / 5
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                    <div>
                      <label className="block font-semibold text-gray-700 mb-1">
                        Reason for correction (required)
                      </label>
                      <input
                        type="text"
                        required
                        minLength={3}
                        value={actionReason}
                        onChange={(e) => setActionReason(e.target.value)}
                        placeholder="Explain what was corrected..."
                        className="input-field py-2 text-xs"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={busyId === selectedReport.id}
                      className="btn-primary inline-flex items-center justify-center gap-2 py-2 px-4 text-xs disabled:opacity-60"
                    >
                      {busyId === selectedReport.id ? (
                        <>
                          <VoiceLoader size="xs" inline barClassName="bg-white" />
                          <span>Saving corrections...</span>
                        </>
                      ) : (
                        "Save Corrections & Approve"
                      )}
                    </button>
                  </form>
                )}
              </div>

              {/* Decision Audit History (Collapsible) */}
              <div className="rounded-2xl border border-gray-200/80 bg-cream-50/60 overflow-hidden">
                <button
                  type="button"
                  onClick={() => setAuditHistoryOpen((prev) => !prev)}
                  className="w-full px-4 py-3 flex items-center justify-between gap-2 text-left hover:bg-cream-100/80 transition-colors"
                >
                  <span className="text-xs font-bold uppercase tracking-wider text-gray-600 flex items-center gap-1.5">
                    <History className="w-3.5 h-3.5" />
                    Decision Audit History
                    <span className="ml-1 px-1.5 py-0.5 rounded-full bg-white border border-gray-200 text-[10px] font-semibold text-gray-700">
                      {selectedReport.auditHistory?.length ?? 0}
                    </span>
                  </span>
                  {auditHistoryOpen ? (
                    <ChevronUp className="w-4 h-4 text-gray-500" />
                  ) : (
                    <ChevronDown className="w-4 h-4 text-gray-500" />
                  )}
                </button>
                {auditHistoryOpen && (
                  <div className="px-4 pb-4 pt-1 border-t border-gray-100">
                    {!selectedReport.auditHistory || selectedReport.auditHistory.length === 0 ? (
                      <p className="text-xs text-gray-500 bg-white rounded-xl p-3 border border-gray-100">
                        No prior officer decisions recorded yet.
                      </p>
                    ) : (
                      <div className="space-y-2 mt-2">
                        {selectedReport.auditHistory.map((log) => (
                          <div
                            key={log.id}
                            className="rounded-xl bg-white border border-gray-100 p-3 text-xs space-y-1"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-semibold text-gray-900">
                                {formatAuditAction(log.action)}
                              </span>
                              <span className="text-[10px] text-gray-500">
                                {new Date(log.timestamp).toLocaleString("en-IN")}
                              </span>
                            </div>
                            <p className="text-gray-600">
                              Reviewed by: <span className="font-medium">{log.userId || log.actor}</span>
                            </p>
                            {log.reasoning && (
                              <p className="text-gray-700 italic">{log.reasoning}</p>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
