"use client";

import React, { useCallback, useEffect, useState } from "react";
import { ShieldCheck, AlertTriangle, Loader2, CheckCircle2, XCircle, HelpCircle } from "lucide-react";

interface VerificationRow {
  id: string;
  beforePhotoUrl: string | null;
  afterPhotoUrl: string;
  repairRemarks: string;
  submittedByUserId: string;
  status: string;
  reviewerDecision: string | null;
  reviewerNotes: string | null;
  findingsJson: {
    visibleChanges?: string[];
    matchingInfo?: string[];
    suspiciousInfo?: string[];
    missingEvidence?: string[];
    uncertainty?: string[];
    recommendedNextAction?: string;
    distanceMeters?: number | null;
  };
  createdAt: string;
}

export function RepairVerificationSection({
  reportId,
  currentUserId,
  onReviewed,
}: {
  reportId: string;
  currentUserId?: string;
  onReviewed?: () => void;
}) {
  const [items, setItems] = useState<VerificationRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [sliderPos, setSliderPos] = useState<Record<string, number>>({});
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [feedback, setFeedback] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(
        `/api/repair-verifications?reportId=${encodeURIComponent(reportId)}`,
        { cache: "no-store" }
      );
      const json = await res.json();
      if (res.ok && json.success) setItems(json.data || []);
    } finally {
      setLoading(false);
    }
  }, [reportId]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleReview = async (
    id: string,
    decision: "APPROVED" | "REJECTED" | "MORE_EVIDENCE_REQUESTED"
  ) => {
    setBusyId(id);
    setFeedback(null);
    try {
      const res = await fetch(`/api/repair-verifications/${encodeURIComponent(id)}/review`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          decision,
          notes: notes[id]?.trim() || `Admin decision: ${decision}`,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        setFeedback({ type: "err", text: json.error || "Review failed." });
        return;
      }
      setFeedback({ type: "ok", text: `Evidence marked ${decision}.` });
      await load();
      onReviewed?.();
    } finally {
      setBusyId(null);
    }
  };

  if (loading) {
    return (
      <div className="text-xs text-gray-500 flex items-center gap-1.5">
        <Loader2 className="w-3.5 h-3.5 animate-spin" /> Loading repair verifications...
      </div>
    );
  }
  if (items.length === 0) return null;

  return (
    <div className="rounded-2xl border border-[#102B4E]/15 bg-white p-4 space-y-4">
      <div className="text-xs font-bold uppercase tracking-wider text-[#102B4E] inline-flex items-center gap-1.5">
        <ShieldCheck className="w-4 h-4 text-[#087F83]" />
        Before / After Repair Verification ({items.length})
      </div>

      {feedback && (
        <div
          className={`rounded-xl px-3 py-2 text-xs ${
            feedback.type === "ok"
              ? "bg-emerald-50 text-emerald-800 border border-emerald-200"
              : "bg-red-50 text-red-700 border border-red-200"
          }`}
        >
          {feedback.text}
        </div>
      )}

      {items.map((item) => {
        const pct = sliderPos[item.id] ?? 50;
        const isSelf = Boolean(currentUserId && item.submittedByUserId === currentUserId);
        const f = item.findingsJson || {};
        return (
          <div key={item.id} className="rounded-xl border border-gray-200 p-3 space-y-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span
                className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${
                  item.status === "PLAUSIBLE_REPAIR"
                    ? "bg-[#119B78]/15 text-[#119B78]"
                    : item.status === "SUSPICIOUS_EVIDENCE" || item.status === "LOCATION_MISMATCH"
                      ? "bg-red-100 text-red-700"
                      : "bg-amber-100 text-amber-800"
                }`}
              >
                {item.status.replace(/_/g, " ")}
              </span>
              {f.distanceMeters != null && (
                <span className="text-gray-600 font-mono">
                  GPS delta: {Math.round(f.distanceMeters)}m
                </span>
              )}
            </div>

            {/* Interactive Before / After Comparison Slider */}
            {item.beforePhotoUrl ? (
              <div className="space-y-1.5">
                <div className="relative w-full h-48 rounded-xl overflow-hidden border border-gray-200 bg-gray-100">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={item.afterPhotoUrl}
                    alt="After repair"
                    className="absolute inset-0 w-full h-full object-cover"
                  />
                  <div
                    className="absolute inset-0 overflow-hidden"
                    style={{ clipPath: `inset(0 ${100 - pct}% 0 0)` }}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={item.beforePhotoUrl}
                      alt="Before repair"
                      className="absolute inset-0 w-full h-full object-cover"
                    />
                  </div>
                  <div
                    className="absolute top-0 bottom-0 w-0.5 bg-white shadow"
                    style={{ left: `${pct}%` }}
                  />
                  <span className="absolute top-2 left-2 bg-black/60 text-white text-[10px] px-2 py-0.5 rounded-full">
                    Before
                  </span>
                  <span className="absolute top-2 right-2 bg-[#087F83]/85 text-white text-[10px] px-2 py-0.5 rounded-full">
                    After
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={pct}
                  onChange={(e) =>
                    setSliderPos((prev) => ({ ...prev, [item.id]: Number(e.target.value) }))
                  }
                  className="w-full accent-[#087F83]"
                  aria-label="Before and after comparison slider"
                />
              </div>
            ) : (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={item.afterPhotoUrl}
                alt="After repair evidence"
                className="w-full h-44 object-cover rounded-xl border border-gray-200"
              />
            )}

            <p className="text-gray-700">
              <strong>Officer Remarks:</strong> {item.repairRemarks}
            </p>

            {(f.suspiciousInfo?.length || 0) > 0 && (
              <div className="rounded-lg bg-red-50 border border-red-200 p-2 text-red-700 space-y-0.5">
                {f.suspiciousInfo!.map((s, i) => (
                  <div key={i} className="flex items-start gap-1">
                    <AlertTriangle className="w-3 h-3 mt-0.5 shrink-0" />
                    <span>{s}</span>
                  </div>
                ))}
              </div>
            )}

            {(f.missingEvidence?.length || 0) > 0 && (
              <div className="rounded-lg bg-amber-50 border border-amber-200 p-2 text-amber-800 space-y-0.5">
                {f.missingEvidence!.map((m, i) => (
                  <div key={i} className="flex items-start gap-1">
                    <HelpCircle className="w-3 h-3 mt-0.5 shrink-0" />
                    <span>{m}</span>
                  </div>
                ))}
              </div>
            )}

            {item.reviewerDecision ? (
              <div className="rounded-lg bg-[#EAF3FF] px-3 py-2 text-[#102B4E] font-medium">
                Reviewed: <strong>{item.reviewerDecision}</strong> — {item.reviewerNotes}
              </div>
            ) : (
              <div className="space-y-2 pt-1">
                {isSelf && (
                  <div className="text-[11px] text-red-700 font-semibold">
                    Self-approval blocked: another Admin must verify evidence you submitted.
                  </div>
                )}
                <input
                  value={notes[item.id] || ""}
                  onChange={(e) => setNotes((prev) => ({ ...prev, [item.id]: e.target.value }))}
                  placeholder="Reviewer decision note..."
                  className="w-full rounded-lg border border-gray-200 px-2.5 py-1.5"
                />
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={isSelf || busyId === item.id}
                    onClick={() => void handleReview(item.id, "APPROVED")}
                    className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-[#119B78] text-white font-semibold disabled:opacity-40"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" /> Approve
                  </button>
                  <button
                    type="button"
                    disabled={isSelf || busyId === item.id}
                    onClick={() => void handleReview(item.id, "MORE_EVIDENCE_REQUESTED")}
                    className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-amber-500 text-white font-semibold disabled:opacity-40"
                  >
                    <HelpCircle className="w-3.5 h-3.5" /> Request More
                  </button>
                  <button
                    type="button"
                    disabled={isSelf || busyId === item.id}
                    onClick={() => void handleReview(item.id, "REJECTED")}
                    className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-red-600 text-white font-semibold disabled:opacity-40"
                  >
                    <XCircle className="w-3.5 h-3.5" /> Reject
                  </button>
                </div>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
