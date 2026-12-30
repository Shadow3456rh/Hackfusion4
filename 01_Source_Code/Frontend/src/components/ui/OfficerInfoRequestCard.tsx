"use client";

import React, { useState } from "react";
import { MessageSquareMore, Send, CheckCircle2, AlertCircle } from "lucide-react";
import { VoiceLoader } from "@/components/ui/VoiceLoader";

export interface InfoRequestStatusUpdate {
  id: string;
  status: string;
  actor?: string | null;
  note: string | null;
  createdAt: string;
}

export interface InfoRequestAuditLog {
  id: string;
  actor: string;
  action: string;
  reasoning: string;
  timestamp: string;
}

export interface InfoRequestReportInput {
  id: string;
  status: string;
  policyReason?: string | null;
  statusUpdates: InfoRequestStatusUpdate[];
  auditLogs?: InfoRequestAuditLog[];
}

export interface OfficerInfoRequestSummary {
  question: string;
  requestedAt: string;
  latestReply: string | null;
  repliedAt: string | null;
  awaitingReply: boolean;
}

function stripPrefix(text: string, prefixRegex: RegExp): string {
  return text.replace(prefixRegex, "").trim();
}

function stripEvidenceTags(text: string): string {
  return text.replace(/\s*\[Evidence:\s*[^\]]+\]/gi, "").trim();
}

const INFO_REQUEST_PREFIX_RE =
  /^(more information required:|additional info requested by officer:)/i;
const INFO_REQUEST_STRIP_RE =
  /^(more information required:|additional info requested by officer:)\s*/i;

/**
 * Extracts the latest officer REQUEST_INFO question and any citizen reply
 * from audit logs and status updates ordered newest-first.
 * Strictly ignores progress updates and completed-task submissions (including [Evidence: ...] tags).
 */
export function extractOfficerInfoRequest(
  report: InfoRequestReportInput
): OfficerInfoRequestSummary | null {
  const auditRequest = report.auditLogs?.find(
    (log) =>
      (log.action === "HUMAN_REVIEW_MORE_INFO_REQUESTED" ||
        log.action === "OFFICER_INFO_REQUEST") &&
      log.reasoning?.trim()
  );

  const statusRequest = report.statusUpdates.find(
    (upd) =>
      Boolean(upd.note?.trim()) &&
      INFO_REQUEST_PREFIX_RE.test(upd.note!.trim())
  );

  let question = "";
  let requestedAt = "";

  if (auditRequest && statusRequest) {
    const auditMs = new Date(auditRequest.timestamp).getTime();
    const statusMs = new Date(statusRequest.createdAt).getTime();
    if (auditMs >= statusMs) {
      question = stripEvidenceTags(auditRequest.reasoning.trim());
      requestedAt = auditRequest.timestamp;
    } else {
      question = stripEvidenceTags(
        stripPrefix(statusRequest.note!, INFO_REQUEST_STRIP_RE)
      );
      requestedAt = statusRequest.createdAt;
    }
  } else if (auditRequest) {
    question = stripEvidenceTags(auditRequest.reasoning.trim());
    requestedAt = auditRequest.timestamp;
  } else if (statusRequest?.note) {
    question = stripEvidenceTags(
      stripPrefix(statusRequest.note, INFO_REQUEST_STRIP_RE)
    );
    requestedAt = statusRequest.createdAt;
  }

  if (!question) {
    return null;
  }

  const auditReply = report.auditLogs?.find(
    (log) => log.action === "CITIZEN_INFO_PROVIDED" && log.reasoning?.trim()
  );
  const statusReply = report.statusUpdates.find(
    (upd) =>
      Boolean(upd.note?.trim()) &&
      (upd.actor === "CITIZEN" || /^citizen clarification:/i.test(upd.note!.trim()))
  );

  let latestReply: string | null = null;
  let repliedAt: string | null = null;

  if (statusReply?.note) {
    latestReply = stripEvidenceTags(
      stripPrefix(statusReply.note, /^citizen clarification:\s*/i)
    );
    repliedAt = statusReply.createdAt;
  } else if (auditReply) {
    latestReply = stripEvidenceTags(
      stripPrefix(
        auditReply.reasoning,
        /^citizen provided requested clarification:\s*/i
      )
    );
    repliedAt = auditReply.timestamp;
  }

  const requestedMs = new Date(requestedAt).getTime();
  const repliedMs = repliedAt ? new Date(repliedAt).getTime() : 0;
  const awaitingReply =
    report.policyReason === "MORE_INFO_REQUIRED" ||
    !repliedAt ||
    requestedMs > repliedMs;

  return {
    question,
    requestedAt,
    latestReply,
    repliedAt,
    awaitingReply,
  };
}

interface OfficerInfoRequestCardProps {
  report: InfoRequestReportInput;
  onReplied?: (res: {
    statusUpdate: InfoRequestStatusUpdate;
    auditLog: InfoRequestAuditLog;
    policyReason: string;
  }) => void;
}

export function OfficerInfoRequestCard({
  report,
  onReplied,
}: OfficerInfoRequestCardProps) {
  const info = extractOfficerInfoRequest(report);
  const [replyText, setReplyText] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  if (!info) return null;

  const isClosed = report.status.toUpperCase() === "CLOSED";

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = replyText.trim();
    if (trimmed.length < 3 || submitting) return;

    setSubmitting(true);
    setFeedback(null);

    try {
      const res = await fetch(
        `/api/grievances/${encodeURIComponent(report.id)}/reply`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ message: trimmed }),
        }
      );
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || "Failed to send clarification");
      }

      setReplyText("");
      setFeedback({
        type: "success",
        text: "Your reply has been sent to the reviewing officer.",
      });

      if (json.data?.statusUpdate && json.data?.auditLog) {
        onReplied?.({
          statusUpdate: json.data.statusUpdate,
          auditLog: json.data.auditLog,
          policyReason: "CITIZEN_INFO_PROVIDED",
        });
      }
    } catch (err) {
      setFeedback({
        type: "error",
        text:
          err instanceof Error ? err.message : "Could not send clarification.",
      });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      className={`rounded-2xl border p-4 space-y-3 ${
        info.awaitingReply
          ? "border-amber-300 bg-amber-50/80"
          : "border-orange-200 bg-[#FFFBF5]"
      }`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-2">
          <div className="w-7 h-7 rounded-lg bg-amber-100 border border-amber-200 text-amber-800 flex items-center justify-center shrink-0">
            <MessageSquareMore className="w-4 h-4" />
          </div>
          <div>
            <h4 className="text-xs font-bold uppercase tracking-wider text-amber-900">
              {info.awaitingReply
                ? "Officer Requested More Information"
                : "Officer Information Request"}
            </h4>
            <p className="text-[11px] text-amber-800/80">
              Asked on{" "}
              {new Date(info.requestedAt).toLocaleString("en-IN", {
                day: "numeric",
                month: "short",
                hour: "2-digit",
                minute: "2-digit",
              })}
            </p>
          </div>
        </div>

        <span
          className={`shrink-0 text-[10px] font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-full border ${
            info.awaitingReply
              ? "bg-amber-200/70 text-amber-950 border-amber-300"
              : "bg-emerald-50 text-emerald-700 border-emerald-200"
          }`}
        >
          {info.awaitingReply ? "Action Needed" : "Replied"}
        </span>
      </div>

      <div className="rounded-xl bg-white border border-amber-200/80 p-3">
        <p className="text-sm text-[#111827] font-medium leading-relaxed">
          {info.question}
        </p>
      </div>

      {info.latestReply && (
        <div className="rounded-xl bg-emerald-50/70 border border-emerald-200 p-3 space-y-1">
          <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-emerald-800">
            <span>Your Latest Reply</span>
            {info.repliedAt && (
              <span>
                {new Date(info.repliedAt).toLocaleString("en-IN", {
                  day: "numeric",
                  month: "short",
                  hour: "2-digit",
                  minute: "2-digit",
                })}
              </span>
            )}
          </div>
          <p className="text-xs text-emerald-950 leading-relaxed">
            {info.latestReply}
          </p>
        </div>
      )}

      {!isClosed && (
        <form onSubmit={handleSubmit} className="space-y-2 pt-1">
          <label
            htmlFor={`reply-${report.id}`}
            className="block text-xs font-semibold text-[#111827]"
          >
            {info.latestReply ? "Add Another Clarification" : "Reply to Officer"}
          </label>
          <textarea
            id={`reply-${report.id}`}
            rows={2}
            required
            minLength={3}
            disabled={submitting}
            value={replyText}
            onChange={(e) => setReplyText(e.target.value)}
            placeholder="Share the requested landmark, details, or clarification..."
            className="w-full rounded-xl bg-white border border-amber-200 px-3 py-2 text-xs text-[#111827] placeholder:text-[#9CA3AF] focus:outline-none focus:border-[#F97316] disabled:opacity-60"
          />
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] text-[#6B7280]">
              Visible to the assigned municipal officer.
            </span>
            <button
              type="submit"
              disabled={submitting || replyText.trim().length < 3}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#0F172A] hover:bg-[#1E293B] text-white text-xs font-semibold transition-colors disabled:opacity-60"
            >
              {submitting ? (
                <>
                  <VoiceLoader size="xs" inline barClassName="bg-white" />
                  <span>Sending...</span>
                </>
              ) : (
                <>
                  <Send className="w-3.5 h-3.5 text-[#F97316]" />
                  <span>Send Reply</span>
                </>
              )}
            </button>
          </div>
        </form>
      )}

      {feedback && (
        <div
          className={`flex items-center gap-2 text-xs px-3 py-2 rounded-xl border ${
            feedback.type === "success"
              ? "bg-emerald-50 text-emerald-800 border-emerald-200"
              : "bg-red-50 text-red-700 border-red-200"
          }`}
        >
          {feedback.type === "success" ? (
            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
          ) : (
            <AlertCircle className="w-3.5 h-3.5 shrink-0" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}
    </div>
  );
}
