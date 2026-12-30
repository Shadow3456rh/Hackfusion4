"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  GitBranch,
  Plus,
  Loader2,
  AlertTriangle,
  ArrowRightLeft,
  CheckCircle2,
  Lock,
} from "lucide-react";

interface WorkOrderDep {
  dependsOnWorkOrder: {
    id: string;
    title: string;
    status: string;
    departmentId: string;
  };
}

interface TransferRow {
  id: string;
  fromDepartmentId: string | null;
  toDepartmentId: string;
  reason: string;
  hadMeaningfulWork: boolean;
  loopFlagged: boolean;
  createdAt: string;
}

interface WorkOrderRow {
  id: string;
  title: string;
  description: string;
  departmentId: string;
  assignedOfficerId: string | null;
  status: string;
  required: boolean;
  loopDetected: boolean;
  transferCount: number;
  dependencies: WorkOrderDep[];
  transfers: TransferRow[];
}

interface OfficerOption {
  id: string;
  fullName: string | null;
  email: string | null;
  departmentId: string | null;
}

export function WorkOrdersSection({
  reportId,
  onChanged,
}: {
  reportId: string;
  onChanged?: () => void;
}) {
  const [items, setItems] = useState<WorkOrderRow[]>([]);
  const [departments, setDepartments] = useState<
    Array<{ department_id: string; department_name: string }>
  >([]);
  const [officers, setOfficers] = useState<OfficerOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [showCreate, setShowCreate] = useState(false);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [departmentId, setDepartmentId] = useState("D001");
  const [assignedOfficerId, setAssignedOfficerId] = useState("");
  const [required, setRequired] = useState(true);
  const [dependsOnIds, setDependsOnIds] = useState<string[]>([]);
  const [feedback, setFeedback] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [transferTarget, setTransferTarget] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [woRes, deptRes] = await Promise.all([
        fetch(`/api/work-orders?reportId=${encodeURIComponent(reportId)}`, {
          cache: "no-store",
        }),
        fetch("/api/admin/assign", { cache: "no-store" }),
      ]);
      const [woJson, deptJson] = await Promise.all([woRes.json(), deptRes.json()]);
      if (woRes.ok && woJson.success) setItems(woJson.data || []);
      if (deptRes.ok && deptJson.success) {
        setDepartments(deptJson.data.departments || []);
        setOfficers(deptJson.data.officers || []);
      }
    } finally {
      setLoading(false);
    }
  }, [reportId]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    const res = await fetch("/api/work-orders", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        reportId,
        departmentId,
        assignedOfficerId: assignedOfficerId || null,
        title,
        description,
        required,
        dependsOnIds,
      }),
    });
    const json = await res.json();
    if (!res.ok || !json.success) {
      setFeedback({ type: "err", text: json.error || "Failed to create work order." });
      return;
    }
    setTitle("");
    setDescription("");
    setAssignedOfficerId("");
    setDependsOnIds([]);
    setShowCreate(false);
    setFeedback({ type: "ok", text: "Work order created." });
    await load();
    onChanged?.();
  };

  const handleAssignOfficer = async (workOrderId: string, nextOfficerId: string) => {
    setBusyId(workOrderId);
    setFeedback(null);
    try {
      const res = await fetch(`/api/work-orders/${encodeURIComponent(workOrderId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ assignedOfficerId: nextOfficerId || null }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        setFeedback({ type: "err", text: json.error || "Failed to assign officer." });
        return;
      }
      setFeedback({
        type: "ok",
        text: nextOfficerId ? "Officer assigned to work order." : "Officer unassigned from work order.",
      });
      await load();
      onChanged?.();
    } finally {
      setBusyId(null);
    }
  };

  const handleComplete = async (id: string) => {
    setBusyId(id);
    setFeedback(null);
    try {
      const res = await fetch(`/api/work-orders/${encodeURIComponent(id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "COMPLETED", progressNote: "Verified complete by Admin" }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        setFeedback({ type: "err", text: json.error || "Cannot complete work order." });
        return;
      }
      setFeedback({ type: "ok", text: "Work order completed; dependent tasks updated." });
      await load();
      onChanged?.();
    } finally {
      setBusyId(null);
    }
  };

  const handleTransfer = async (id: string) => {
    const toDepartmentId = transferTarget[id];
    if (!toDepartmentId) return;
    setBusyId(id);
    setFeedback(null);
    try {
      const res = await fetch(`/api/work-orders/${encodeURIComponent(id)}/transfer`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          toDepartmentId,
          reason: "Reassigned via Admin work order console",
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        setFeedback({
          type: "err",
          text: json.loopDetected
            ? `Loop Stopped! ${json.error}`
            : json.error || "Transfer failed.",
        });
        await load();
        return;
      }
      setFeedback({ type: "ok", text: `Transferred to ${toDepartmentId}.` });
      await load();
      onChanged?.();
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="rounded-2xl border border-[#087F83]/20 bg-white p-4 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-bold uppercase tracking-wider text-[#102B4E] inline-flex items-center gap-1.5">
          <GitBranch className="w-4 h-4 text-[#087F83]" />
          Multi-Department Work Orders ({items.length})
        </span>
        <button
          type="button"
          onClick={() => setShowCreate((v) => !v)}
          className="inline-flex items-center gap-1 text-xs font-semibold text-[#087F83] hover:underline"
        >
          <Plus className="w-3.5 h-3.5" />
          Add Task
        </button>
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

      {showCreate && (
        <form onSubmit={handleCreate} className="rounded-xl bg-[#F5F8FC] p-3 space-y-2 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <input
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Task title (e.g., Shut water valve)"
              className="rounded-lg border border-gray-200 bg-white px-2.5 py-1.5"
            />
            <select
              value={departmentId}
              onChange={(e) => setDepartmentId(e.target.value)}
              className="rounded-lg border border-gray-200 bg-white px-2.5 py-1.5"
            >
              {departments.map((d) => (
                <option key={d.department_id} value={d.department_id}>
                  {d.department_name} ({d.department_id})
                </option>
              ))}
            </select>
          </div>
          <input
            required
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Brief scope of work..."
            className="w-full rounded-lg border border-gray-200 bg-white px-2.5 py-1.5"
          />
          <select
            value={assignedOfficerId}
            onChange={(e) => setAssignedOfficerId(e.target.value)}
            className="w-full rounded-lg border border-gray-200 bg-white px-2.5 py-1.5"
          >
            <option value="">Assign officer (optional)</option>
            {officers.map((off) => (
              <option key={off.id} value={off.id}>
                {off.fullName || off.email || off.id}
                {off.departmentId ? ` (${off.departmentId})` : ""}
              </option>
            ))}
          </select>
          {items.length > 0 && (
            <div className="space-y-1">
              <div className="text-[11px] font-semibold text-gray-600">Depends on (prerequisites):</div>
              <div className="flex flex-wrap gap-2">
                {items.map((w) => (
                  <label key={w.id} className="inline-flex items-center gap-1 bg-white border border-gray-200 rounded-lg px-2 py-1 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={dependsOnIds.includes(w.id)}
                      onChange={(e) =>
                        setDependsOnIds((prev) =>
                          e.target.checked ? [...prev, w.id] : prev.filter((x) => x !== w.id)
                        )
                      }
                    />
                    <span>{w.title}</span>
                  </label>
                ))}
              </div>
            </div>
          )}
          <div className="flex items-center justify-between pt-1">
            <label className="inline-flex items-center gap-1.5">
              <input type="checkbox" checked={required} onChange={(e) => setRequired(e.target.checked)} />
              Required before closure
            </label>
            <button type="submit" className="px-3 py-1.5 rounded-lg bg-[#102B4E] text-white font-semibold">
              Create Work Order
            </button>
          </div>
        </form>
      )}

      {loading ? (
        <div className="text-xs text-gray-500 flex items-center gap-1.5">
          <Loader2 className="w-3.5 h-3.5 animate-spin" /> Loading work orders...
        </div>
      ) : items.length === 0 ? (
        <p className="text-xs text-gray-500">Single-department workflow active. Add tasks for multi-department coordination.</p>
      ) : (
        <div className="space-y-2">
          {items.map((wo) => {
            const busy = busyId === wo.id;
            const blockedDeps = wo.dependencies.filter(
              (d) => d.dependsOnWorkOrder.status !== "COMPLETED"
            );
            const assignedOfficer = wo.assignedOfficerId
              ? officers.find((o) => o.id === wo.assignedOfficerId)
              : null;
            return (
              <div key={wo.id} className="rounded-xl border border-gray-200 p-3 space-y-2 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-semibold text-[#102B4E] flex items-center gap-1.5">
                    {wo.status === "BLOCKED" && <Lock className="w-3 h-3 text-amber-600" />}
                    {wo.title}
                    <span className="font-mono text-[10px] text-gray-500">({wo.departmentId})</span>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                      wo.status === "COMPLETED"
                        ? "bg-[#119B78]/15 text-[#119B78]"
                        : wo.status === "ESCALATED" || wo.loopDetected
                          ? "bg-red-100 text-red-700"
                          : wo.status === "BLOCKED"
                            ? "bg-amber-100 text-amber-800"
                            : "bg-[#EAF3FF] text-[#102B4E]"
                    }`}
                  >
                    {wo.status}
                  </span>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-gray-600">
                  <span>
                    Officer:{" "}
                    <strong className={assignedOfficer ? "text-[#102B4E]" : "text-gray-400"}>
                      {assignedOfficer
                        ? assignedOfficer.fullName || assignedOfficer.email
                        : wo.assignedOfficerId
                          ? "Assigned"
                          : "Unassigned"}
                    </strong>
                  </span>
                  {wo.status !== "COMPLETED" && (
                    <select
                      disabled={busy}
                      value={wo.assignedOfficerId || ""}
                      onChange={(e) => void handleAssignOfficer(wo.id, e.target.value)}
                      className="rounded-lg border border-gray-200 bg-white px-2 py-1 text-[11px] disabled:opacity-50"
                      aria-label={`Assign officer to ${wo.title}`}
                    >
                      <option value="">Unassigned</option>
                      {officers.map((off) => (
                        <option key={off.id} value={off.id}>
                          {off.fullName || off.email || off.id}
                          {off.departmentId ? ` (${off.departmentId})` : ""}
                        </option>
                      ))}
                    </select>
                  )}
                </div>

                {blockedDeps.length > 0 && (
                  <div className="text-[11px] text-amber-800 bg-amber-50 rounded-lg px-2 py-1">
                    Blocked by: {blockedDeps.map((d) => `${d.dependsOnWorkOrder.title} (${d.dependsOnWorkOrder.status})`).join(", ")}
                  </div>
                )}

                {wo.loopDetected && (
                  <div className="text-[11px] text-red-700 bg-red-50 rounded-lg px-2 py-1 font-medium">
                    Hand-off loop detected &amp; stopped. Escalated to Senior Officer.
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-2">
                  {wo.status !== "COMPLETED" && (
                    <button
                      type="button"
                      disabled={busy || blockedDeps.length > 0}
                      onClick={() => void handleComplete(wo.id)}
                      className="px-2.5 py-1 rounded-lg bg-[#119B78] text-white font-semibold disabled:opacity-40"
                    >
                      Mark Completed
                    </button>
                  )}
                  <select
                    value={transferTarget[wo.id] || ""}
                    onChange={(e) =>
                      setTransferTarget((prev) => ({ ...prev, [wo.id]: e.target.value }))
                    }
                    className="rounded-lg border border-gray-200 bg-white px-2 py-1 text-[11px]"
                  >
                    <option value="">Transfer dept...</option>
                    {departments
                      .filter((d) => d.department_id !== wo.departmentId)
                      .map((d) => (
                        <option key={d.department_id} value={d.department_id}>
                          {d.department_id} · {d.department_name}
                        </option>
                      ))}
                  </select>
                  <button
                    type="button"
                    disabled={busy || !transferTarget[wo.id]}
                    onClick={() => void handleTransfer(wo.id)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-gray-300 text-[#102B4E] font-medium disabled:opacity-40"
                  >
                    <ArrowRightLeft className="w-3 h-3" />
                    Transfer
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
