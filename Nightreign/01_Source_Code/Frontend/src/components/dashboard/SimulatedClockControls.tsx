"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Clock, FastForward, RotateCcw, Loader2, CheckCircle2, AlertTriangle } from "lucide-react";

export function SimulatedClockControls({ onChanged }: { onChanged?: () => void }) {
  const [effectiveNow, setEffectiveNow] = useState<string | null>(null);
  const [offsetHours, setOffsetHours] = useState(0);
  const [simulated, setSimulated] = useState(false);
  const [customHours, setCustomHours] = useState("6");
  const [runSweep, setRunSweep] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/clock", { cache: "no-store" });
      const json = await res.json();
      if (res.ok && json.success) {
        setEffectiveNow(json.data.effectiveNow);
        setOffsetHours(json.data.offsetHours);
        setSimulated(json.data.simulated);
      }
    } catch {
      // non-blocking
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const trigger = async (
    action: "ADVANCE_1H" | "ADVANCE_24H" | "ADVANCE_CUSTOM" | "JUMP_NEXT_DEADLINE" | "RESET"
  ) => {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch("/api/clock", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action,
          hours: action === "ADVANCE_CUSTOM" ? Number(customHours) || 1 : undefined,
          runSweep,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        setError(json.error || "Clock update failed.");
        return;
      }
      setEffectiveNow(json.data.effectiveNow);
      setOffsetHours(json.data.offsetHours);
      setSimulated(json.data.simulated);
      const extra = json.data.reminders
        ? ` · Reminders sent: ${json.data.reminders.remindersSent}, Urgent routed: ${json.data.reminders.urgentRoutedToReview}`
        : "";
      setMessage(`Clock updated (${json.data.offsetHours}h offset)${extra}`);
      onChanged?.();
    } catch {
      setError("Network error while updating clock.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-2xl border border-[#102B4E]/15 bg-[#EAF3FF]/60 p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Clock className="w-4 h-4 text-[#087F83]" />
          <span className="text-xs font-bold uppercase tracking-wider text-[#102B4E]">
            Local Simulated Clock (Super Admin Only)
          </span>
          {simulated && (
            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#F28A35] text-white">
              +{offsetHours}h
            </span>
          )}
        </div>
        {effectiveNow && (
          <span className="font-mono text-[11px] text-[#102B4E]">
            {new Date(effectiveNow).toLocaleString("en-IN")}
          </span>
        )}
      </div>

      {error && (
        <div className="rounded-lg bg-red-50 border border-red-200 px-3 py-1.5 text-xs text-red-700 flex items-center gap-1.5">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0" /> {error}
        </div>
      )}
      {message && (
        <div className="rounded-lg bg-emerald-50 border border-emerald-200 px-3 py-1.5 text-xs text-emerald-800 flex items-center gap-1.5">
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" /> {message}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2 text-xs">
        <button
          type="button"
          disabled={busy}
          onClick={() => void trigger("ADVANCE_1H")}
          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-white border border-gray-200 font-semibold text-[#102B4E] hover:bg-[#EAF3FF] disabled:opacity-50"
        >
          <FastForward className="w-3 h-3" /> +1h
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => void trigger("ADVANCE_24H")}
          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-white border border-gray-200 font-semibold text-[#102B4E] hover:bg-[#EAF3FF] disabled:opacity-50"
        >
          <FastForward className="w-3 h-3" /> +24h
        </button>
        <div className="inline-flex items-center gap-1">
          <input
            type="number"
            min="1"
            max="2160"
            value={customHours}
            onChange={(e) => setCustomHours(e.target.value)}
            className="w-16 rounded-lg border border-gray-200 bg-white px-2 py-1.5"
          />
          <button
            type="button"
            disabled={busy}
            onClick={() => void trigger("ADVANCE_CUSTOM")}
            className="px-2.5 py-1.5 rounded-lg bg-[#087F83] text-white font-semibold disabled:opacity-50"
          >
            +Custom h
          </button>
        </div>
        <button
          type="button"
          disabled={busy}
          onClick={() => void trigger("JUMP_NEXT_DEADLINE")}
          className="px-3 py-1.5 rounded-lg bg-[#102B4E] text-white font-semibold disabled:opacity-50"
        >
          Jump Next Deadline
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => void trigger("RESET")}
          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-gray-300 bg-white text-gray-700 font-medium disabled:opacity-50"
        >
          <RotateCcw className="w-3 h-3" /> Reset
        </button>
        <label className="inline-flex items-center gap-1.5 ml-auto text-gray-700 cursor-pointer">
          <input
            type="checkbox"
            checked={runSweep}
            onChange={(e) => setRunSweep(e.target.checked)}
          />
          Run SLA &amp; reminders
        </label>
        {busy && <Loader2 className="w-3.5 h-3.5 animate-spin text-[#087F83]" />}
      </div>
      <p className="text-[11px] text-gray-600">
        Does not modify the OS clock. Affects SLA checks, missed-deadline escalations, and silent-citizen reminders.
      </p>
    </div>
  );
}
