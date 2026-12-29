"use client";

import React, { useState } from "react";
import { FlaskConical, Trash2, Loader2, CheckCircle2, AlertTriangle } from "lucide-react";

export function DemoSupportPanel({ onChanged }: { onChanged?: () => void }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const runAction = async (action: "SEED_SCENARIOS" | "RESET_DEMO_DATA") => {
    setBusy(true);
    setMessage(null);
    setError(null);
    try {
      const res = await fetch("/api/demo", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        setError(json.error || "Demo action failed.");
        return;
      }
      if (action === "SEED_SCENARIOS") {
        setMessage(
          `Seeded isolated demo scenarios: ${(json.data.createdReports || []).join(", ")} (+ prompt-injection security event).`
        );
      } else {
        setMessage(
          `Cleaned ${json.data.deletedReports ?? 0} demo fixture report(s) and reset simulated clock.`
        );
      }
      onChanged?.();
    } catch {
      setError("Network error while calling demo endpoint.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="bg-white rounded-2xl shadow-card border border-[#102B4E]/15 p-6 space-y-4">
      <div className="flex items-start gap-3">
        <FlaskConical className="w-5 h-5 text-[#087F83] shrink-0 mt-0.5" />
        <div>
          <h3 className="text-sm font-bold text-[#102B4E]">
            Local Extension Demo Fixtures (Super Admin Only)
          </h3>
          <p className="text-xs text-gray-600 mt-0.5">
            Executes real backend pipelines on isolated <code>isDemoFixture=true</code> records for Extensions 02–07. Reset deletes only isolated demo rows and resets the simulated clock — never touches real user reports.
          </p>
        </div>
      </div>

      {error && (
        <div className="rounded-xl bg-red-50 border border-red-200 px-3 py-2 text-xs text-red-700 flex items-center gap-1.5">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0" /> {error}
        </div>
      )}
      {message && (
        <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-3 py-2 text-xs text-emerald-800 flex items-center gap-1.5">
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" /> {message}
        </div>
      )}

      <div className="flex flex-wrap gap-2.5">
        <button
          type="button"
          disabled={busy}
          onClick={() => void runAction("SEED_SCENARIOS")}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#087F83] text-white text-xs font-semibold hover:bg-[#087F83]/90 disabled:opacity-50"
        >
          {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FlaskConical className="w-3.5 h-3.5" />}
          Seed Demo Scenarios
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => void runAction("RESET_DEMO_DATA")}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-red-200 bg-red-50 text-red-700 text-xs font-semibold hover:bg-red-100 disabled:opacity-50"
        >
          <Trash2 className="w-3.5 h-3.5" />
          Reset Demo Data &amp; Clock
        </button>
      </div>
    </div>
  );
}
