"use client";

import React, { useState } from "react";
import { AlertCircle, CheckCircle2, Loader2, Send } from "lucide-react";

export interface MissingInfoRequestItem {
  id: string;
  fieldName: string;
  fieldLabel: string;
  fieldType: string;
  validationRules?: {
    options?: string[];
    min?: number;
    max?: number;
    minLength?: number;
    maxLength?: number;
  } | null;
  helpText?: string | null;
  promptMessage: string;
  status: string;
  responseValue?: string | null;
}

export function PolicyMissingInfoCard({
  reportId,
  trackingRef,
  requests,
  onSubmitted,
}: {
  reportId: string;
  trackingRef: string;
  requests: MissingInfoRequestItem[];
  onSubmitted: () => void;
}) {
  const pendingMap = new Map<string, MissingInfoRequestItem>();
  for (const r of requests) {
    if (r.status === "PENDING") {
      pendingMap.set(r.fieldName, r);
    }
  }
  const pending = Array.from(pendingMap.values());
  const [values, setValues] = useState<Record<string, string | boolean>>(() => {
    const init: Record<string, string | boolean> = {};
    for (const req of pending) {
      init[req.fieldName] = req.fieldType === "boolean" ? false : "";
    }
    return init;
  });
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  if (pending.length === 0 && !done) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/grievances/${encodeURIComponent(reportId)}/missing-info`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ responses: values }),
        }
      );
      const json = await res.json();
      if (!res.ok || !json.success) {
        setError(json.error || "Please check the required field values.");
        return;
      }
      setDone(true);
      onSubmitted();
    } catch {
      setError("Unable to submit details right now. Please try again.");
    } finally {
      setSubmitting(false);
    }
  };

  if (done) {
    return (
      <div className="rounded-2xl border border-[#119B78]/30 bg-[#119B78]/10 p-4 flex items-center gap-2.5 text-sm text-[#0a634c]">
        <CheckCircle2 className="w-5 h-5 shrink-0" />
        <span>
          Thank you! Your updated details have been saved against{" "}
          <strong className="font-mono">{trackingRef}</strong>.
        </span>
      </div>
    );
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="rounded-2xl border border-[#F28A35]/40 bg-[#FFF8F1] p-4 sm:p-5 space-y-3"
    >
      <div className="flex items-start gap-2.5">
        <AlertCircle className="w-5 h-5 text-[#F28A35] shrink-0 mt-0.5" />
        <div>
          <h4 className="text-sm font-bold text-[#102B4E]">
            Additional Information Required
          </h4>
          <p className="text-xs text-slate-600 mt-0.5">
            {pending[0].promptMessage} Your reference ID{" "}
            <strong className="font-mono">{trackingRef}</strong> will stay the same.
          </p>
        </div>
      </div>

      <div className="space-y-3">
        {pending.map((req) => (
          <div key={req.id}>
            <label className="block text-xs font-semibold text-[#102B4E] mb-1">
              {req.fieldLabel} <span className="text-[#F28A35]">*</span>
            </label>
            {req.fieldType === "dropdown" && req.validationRules?.options?.length ? (
              <select
                required
                value={String(values[req.fieldName] ?? "")}
                onChange={(e) =>
                  setValues((prev) => ({ ...prev, [req.fieldName]: e.target.value }))
                }
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                <option value="">Select {req.fieldLabel}...</option>
                {req.validationRules.options.map((opt) => (
                  <option key={opt} value={opt}>
                    {opt}
                  </option>
                ))}
              </select>
            ) : req.fieldType === "boolean" ? (
              <label className="inline-flex items-center gap-2 text-sm text-[#102B4E]">
                <input
                  type="checkbox"
                  checked={Boolean(values[req.fieldName])}
                  onChange={(e) =>
                    setValues((prev) => ({ ...prev, [req.fieldName]: e.target.checked }))
                  }
                />
                Yes
              </label>
            ) : (
              <input
                type={
                  req.fieldType === "number"
                    ? "number"
                    : req.fieldType === "date"
                    ? "date"
                    : "text"
                }
                required
                value={String(values[req.fieldName] ?? "")}
                onChange={(e) =>
                  setValues((prev) => ({ ...prev, [req.fieldName]: e.target.value }))
                }
                placeholder={req.helpText || `Enter ${req.fieldLabel.toLowerCase()}...`}
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#087F83]"
              />
            )}
            {req.helpText && (
              <p className="text-[11px] text-slate-500 mt-1">{req.helpText}</p>
            )}
          </div>
        ))}
      </div>

      {error && <p className="text-xs text-red-600 font-medium">{error}</p>}

      <button
        type="submit"
        disabled={submitting}
        className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#102B4E] text-white text-xs font-semibold hover:bg-[#102B4E]/90 disabled:opacity-60"
      >
        {submitting ? (
          <Loader2 className="w-3.5 h-3.5 animate-spin" />
        ) : (
          <Send className="w-3.5 h-3.5" />
        )}
        Submit Missing Details
      </button>
    </form>
  );
}
