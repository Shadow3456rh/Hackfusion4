"use client";

import React, { useState } from "react";
import { CheckCircle2, RotateCcw, AlertCircle } from "lucide-react";

export interface ResolutionActionResult {
  status: string;
  disputeCount?: number;
  note?: string;
  action: "CONFIRMED" | "DISPUTED";
}

interface ResolutionFeedbackBarProps {
  reportIdOrRef: string;
  status: string;
  disputeCount?: number;
  sensitive?: boolean;
  onUpdated?: (result: ResolutionActionResult) => void;
  compact?: boolean;
}

export function ResolutionFeedbackBar({
  reportIdOrRef,
  status,
  disputeCount = 0,
  sensitive = false,
  onUpdated,
  compact = false,
}: ResolutionFeedbackBarProps) {
  const [showDisputeForm, setShowDisputeForm] = useState(false);
  const [reason, setReason] = useState("");
  const [submitting, setSubmitting] = useState<"confirm" | "dispute" | null>(
    null
  );
  const [feedback, setFeedback] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  const normalizedStatus = status.toUpperCase();

  async function handleConfirm() {
    setSubmitting("confirm");
    setFeedback(null);
    try {
      const res = await fetch(
        `/api/grievances/${encodeURIComponent(reportIdOrRef)}/confirm`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            note: "Citizen confirmed issue resolution via portal.",
          }),
        }
      );
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || "Unable to confirm resolution");
      }
      setFeedback({
        type: "success",
        text: "Thank you — resolution confirmed and grievance closed.",
      });
      onUpdated?.({
        status: json.data?.report?.status || "CLOSED",
        disputeCount: json.data?.report?.disputeCount ?? disputeCount,
        note: "Citizen confirmed resolution; closed.",
        action: "CONFIRMED",
      });
    } catch (err) {
      setFeedback({
        type: "error",
        text:
          err instanceof Error
            ? err.message
            : "Could not confirm resolution.",
      });
    } finally {
      setSubmitting(null);
    }
  }

  async function handleDisputeSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting("dispute");
    setFeedback(null);
    try {
      const cleanReason =
        reason.trim() || "Citizen reported that the issue is still unresolved.";
      const res = await fetch(
        `/api/grievances/${encodeURIComponent(reportIdOrRef)}/dispute`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ reason: cleanReason }),
        }
      );
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || "Unable to submit dispute");
      }
      const nextCount =
        json.data?.report?.disputeCount ?? (disputeCount || 0) + 1;
      setShowDisputeForm(false);
      setReason("");
      setFeedback({
        type: "success",
        text: `Case reopened (Dispute #${nextCount}) and returned to the human officer review queue.`,
      });
      onUpdated?.({
        status: json.data?.report?.status || "REOPENED",
        disputeCount: nextCount,
        note: `Disputed by citizen: ${cleanReason}`,
        action: "DISPUTED",
      });
    } catch (err) {
      setFeedback({
        type: "error",
        text:
          err instanceof Error ? err.message : "Could not submit dispute.",
      });
    } finally {
      setSubmitting(null);
    }
  }

  if (normalizedStatus === "REOPENED") {
    return (
      <div className="rounded-xl border border-purple-200 bg-purple-50 px-3.5 py-2.5 text-xs text-purple-900 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <RotateCcw className="w-4 h-4 text-purple-700 shrink-0" />
          <span>
            This grievance has been <strong>Reopened</strong> for human officer
            review
            {disputeCount > 0 ? ` (Disputes logged: ${disputeCount})` : ""}.
          </span>
        </div>
      </div>
    );
  }

  if (normalizedStatus === "CLOSED") {
    return (
      <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-900 flex items-center gap-2">
        <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
        <span>
          Confirmed &amp; Closed
          {disputeCount > 0 ? ` (Previously disputed ${disputeCount}×)` : ""}.
        </span>
      </div>
    );
  }

  if (normalizedStatus !== "RESOLVED") {
    return null;
  }

  return (
    <div
      className={`rounded-2xl border border-emerald-200 bg-emerald-50/70 ${
        compact ? "p-3" : "p-4"
      } space-y-3`}
    >
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <p className="text-xs font-bold text-emerald-950">
            This report is marked Resolved. Is the issue actually fixed?
          </p>
          <p className="text-[11px] text-emerald-800 mt-0.5">
            {sensitive
              ? "Sensitive categories require final officer closure, or you may Dispute to reopen immediately."
              : "Confirm to close the grievance, or Dispute to reopen it into the human review queue."}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={submitting !== null}
            onClick={handleConfirm}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs font-semibold transition-colors"
          >
            <CheckCircle2 className="w-3.5 h-3.5" />
            <span>
              {submitting === "confirm" ? "Confirming..." : "Confirm"}
            </span>
          </button>

          <button
            type="button"
            disabled={submitting !== null}
            onClick={() => setShowDisputeForm((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white border border-purple-300 hover:bg-purple-50 text-purple-800 text-xs font-semibold transition-colors"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Dispute Resolution</span>
          </button>
        </div>
      </div>

      {showDisputeForm && (
        <form
          onSubmit={handleDisputeSubmit}
          className="pt-2 border-t border-emerald-200/80 space-y-2"
        >
          <label className="block text-[11px] font-semibold text-gray-800">
            Why is the issue still unresolved? (Reopens into human review queue)
          </label>
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g., Leak restarted / work incomplete at site..."
              className="flex-1 px-3 py-2 rounded-xl border border-gray-300 bg-white text-xs text-gray-900 focus:outline-none focus:ring-2 focus:ring-purple-500"
            />
            <button
              type="submit"
              disabled={submitting !== null}
              className="px-4 py-2 rounded-xl bg-purple-700 hover:bg-purple-800 disabled:opacity-60 text-white text-xs font-semibold shrink-0 transition-colors"
            >
              {submitting === "dispute" ? "Reopening..." : "Submit Dispute"}
            </button>
          </div>
        </form>
      )}

      {feedback && (
        <div
          className={`flex items-start gap-2 rounded-xl px-3 py-2 text-xs ${
            feedback.type === "success"
              ? "bg-white text-emerald-800 border border-emerald-200"
              : "bg-red-50 text-red-700 border border-red-200"
          }`}
        >
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{feedback.text}</span>
        </div>
      )}
    </div>
  );
}
