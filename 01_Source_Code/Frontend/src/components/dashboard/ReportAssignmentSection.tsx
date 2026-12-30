"use client";

import React, { useCallback, useEffect, useState } from "react";
import { UserCheck, Loader2, CheckCircle2, AlertTriangle, History } from "lucide-react";

interface OfficerOption {
  id: string;
  fullName: string | null;
  email: string | null;
  departmentId: string | null;
  departmentName: string | null;
  jurisdiction: string | null;
  activeWorkload: number;
}

interface DeptOption {
  department_id: string;
  department_name: string;
}

interface AssignmentHistoryRow {
  id: string;
  departmentId: string | null;
  officerName: string | null;
  officerEmail: string | null;
  assignedByEmail: string | null;
  deadlineAt: string | null;
  remarks: string | null;
  active: boolean;
  revokedReason: string | null;
  assignedAt: string;
}

export function ReportAssignmentSection({
  reportId,
  currentDepartmentId,
  currentOfficerId,
  currentDeadline,
  onAssigned,
}: {
  reportId: string;
  currentDepartmentId?: string | null;
  currentOfficerId?: string | null;
  currentDeadline?: string | null;
  onAssigned: () => void;
}) {
  const [officers, setOfficers] = useState<OfficerOption[]>([]);
  const [departments, setDepartments] = useState<DeptOption[]>([]);
  const [history, setHistory] = useState<AssignmentHistoryRow[]>([]);
  const [departmentId, setDepartmentId] = useState(currentDepartmentId || "");
  const [officerUserId, setOfficerUserId] = useState(currentOfficerId || "");
  const [deadline, setDeadline] = useState(
    currentDeadline ? currentDeadline.slice(0, 10) : ""
  );
  const [remarks, setRemarks] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(
        `/api/admin/assign?reportId=${encodeURIComponent(reportId)}`,
        { cache: "no-store" }
      );
      const json = await res.json();
      if (res.ok && json.success) {
        setOfficers(json.data.officers || []);
        setDepartments(json.data.departments || []);
        setHistory(json.data.history || []);
        if (!departmentId && json.data.departments?.[0]?.department_id) {
          setDepartmentId(currentDepartmentId || json.data.departments[0].department_id);
        }
      }
    } finally {
      setLoading(false);
    }
  }, [reportId, departmentId, currentDepartmentId]);

  useEffect(() => {
    setDepartmentId(currentDepartmentId || "");
    setOfficerUserId(currentOfficerId || "");
    setDeadline(currentDeadline ? currentDeadline.slice(0, 10) : "");
    void loadData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reportId]);

  const handleAssign = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!departmentId || !officerUserId) {
      setFeedback({ type: "err", text: "Select both a department and an active officer." });
      return;
    }
    setSaving(true);
    setFeedback(null);
    try {
      const res = await fetch("/api/admin/assign", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          reportId,
          departmentId,
          officerUserId,
          deadlineAt: deadline ? new Date(`${deadline}T18:00:00Z`).toISOString() : null,
          remarks: remarks || null,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        setFeedback({ type: "err", text: json.error || "Assignment failed." });
        return;
      }
      setFeedback({
        type: "ok",
        text: json.data.previousOfficerRevoked
          ? "Reassigned successfully. Previous officer access revoked."
          : "Assigned to officer successfully.",
      });
      setRemarks("");
      await loadData();
      onAssigned();
    } catch {
      setFeedback({ type: "err", text: "Network error during assignment." });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="rounded-2xl border border-[#102B4E]/15 bg-[#EAF3FF]/45 p-4 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-bold uppercase tracking-wider text-[#102B4E] inline-flex items-center gap-1.5">
          <UserCheck className="w-4 h-4 text-[#087F83]" />
          Officer Assignment &amp; Reassignment
        </span>
        {loading && <Loader2 className="w-3.5 h-3.5 animate-spin text-[#087F83]" />}
      </div>

      {feedback && (
        <div
          className={`rounded-xl px-3 py-2 text-xs flex items-center gap-1.5 ${
            feedback.type === "ok"
              ? "bg-emerald-50 text-emerald-800 border border-emerald-200"
              : "bg-red-50 text-red-700 border border-red-200"
          }`}
        >
          {feedback.type === "ok" ? (
            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
          ) : (
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
          )}
          {feedback.text}
        </div>
      )}

      <form onSubmit={handleAssign} className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        <select
          value={departmentId}
          onChange={(e) => setDepartmentId(e.target.value)}
          className="rounded-xl border border-gray-200 bg-white px-3 py-2 text-xs"
        >
          <option value="">Select department...</option>
          {departments.map((d) => (
            <option key={d.department_id} value={d.department_id}>
              {d.department_name} ({d.department_id})
            </option>
          ))}
        </select>

        <select
          value={officerUserId}
          onChange={(e) => setOfficerUserId(e.target.value)}
          className="rounded-xl border border-gray-200 bg-white px-3 py-2 text-xs"
        >
          <option value="">Select eligible officer...</option>
          {officers.map((o) => (
            <option key={o.id} value={o.id}>
              {o.fullName || o.email} ({o.activeWorkload} open)
            </option>
          ))}
        </select>

        <input
          type="date"
          value={deadline}
          onChange={(e) => setDeadline(e.target.value)}
          className="rounded-xl border border-gray-200 bg-white px-3 py-2 text-xs"
        />

        <input
          value={remarks}
          onChange={(e) => setRemarks(e.target.value)}
          placeholder="Assignment remarks (optional)"
          className="rounded-xl border border-gray-200 bg-white px-3 py-2 text-xs"
        />

        <div className="sm:col-span-2 flex justify-end">
          <button
            type="submit"
            disabled={saving || officers.length === 0}
            className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-xl bg-[#102B4E] text-white text-xs font-semibold hover:bg-[#102B4E]/90 disabled:opacity-50"
          >
            {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            {currentOfficerId ? "Confirm Reassignment" : "Assign Officer"}
          </button>
        </div>
      </form>

      {history.length > 0 && (
        <div className="pt-2 border-t border-[#102B4E]/10 space-y-1">
          <div className="text-[11px] font-semibold text-gray-600 inline-flex items-center gap-1">
            <History className="w-3 h-3" />
            Assignment History
          </div>
          <div className="space-y-1 max-h-28 overflow-y-auto">
            {history.map((h) => (
              <div key={h.id} className="text-[11px] text-gray-700 flex items-center justify-between gap-2">
                <span>
                  <span className={`font-semibold ${h.active ? "text-[#119B78]" : "text-gray-500"}`}>
                    {h.active ? "ACTIVE" : "REVOKED"}
                  </span>{" "}
                  · {h.officerName || h.officerEmail} ({h.departmentId})
                  {h.remarks ? ` — ${h.remarks}` : ""}
                </span>
                <span className="text-gray-400 shrink-0">
                  {new Date(h.assignedAt).toLocaleDateString("en-IN")}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
