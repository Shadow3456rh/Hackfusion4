"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  UserPlus,
  Shield,
  RefreshCw,
  Loader2,
  KeyRound,
  UserX,
  UserCheck,
  History,
  CheckCircle2,
  AlertTriangle,
} from "lucide-react";

interface AccountRow {
  id: string;
  email: string;
  fullName: string;
  role: "officer" | "admin" | "super_admin";
  isActive: boolean;
  departmentId: string | null;
  departmentName: string | null;
  jurisdiction: string | null;
  escalationRank: number;
  activeWorkload: number;
  createdAt: string;
  lastLoginAt: string | null;
}

interface DepartmentOption {
  department_id: string;
  department_name: string;
}

interface ActivityRow {
  id: string;
  eventType: string;
  severity: string;
  sanitizedNote: string;
  createdAt: string;
}

export function AdminAccountsPanel({ currentUserId }: { currentUserId?: string }) {
  const [accounts, setAccounts] = useState<AccountRow[]>([]);
  const [departments, setDepartments] = useState<DepartmentOption[]>([]);
  const [activity, setActivity] = useState<ActivityRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const [showInvite, setShowInvite] = useState(false);
  const [email, setEmail] = useState("");
  const [fullName, setFullName] = useState("");
  const [role, setRole] = useState<"officer" | "admin">("officer");
  const [departmentId, setDepartmentId] = useState("");
  const [jurisdiction, setJurisdiction] = useState("");
  const [escalationRank, setEscalationRank] = useState(1);
  const [creating, setCreating] = useState(false);

  const loadAccounts = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/accounts", { cache: "no-store" });
      const json = await res.json();
      if (!res.ok || !json.success) {
        setError(json.error || "Failed to load accounts");
        return;
      }
      setAccounts(json.data.accounts || []);
      setDepartments(json.data.departments || []);
      setActivity(json.data.activity || []);
    } catch {
      setError("Network error while loading administrator accounts.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAccounts();
  }, [loadAccounts]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreating(true);
    setError(null);
    setFeedback(null);
    try {
      const res = await fetch("/api/admin/accounts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email,
          fullName,
          role,
          departmentId: departmentId || null,
          jurisdiction: jurisdiction || null,
          escalationRank,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        setError(json.error || "Failed to invite staff account.");
        return;
      }
      setFeedback(`Invited ${email} as ${role}. No plaintext password was generated or stored.`);
      setEmail("");
      setFullName("");
      setDepartmentId("");
      setJurisdiction("");
      setEscalationRank(1);
      setShowInvite(false);
      await loadAccounts();
    } catch {
      setError("Failed to contact server.");
    } finally {
      setCreating(false);
    }
  };

  const handleAction = async (
    id: string,
    payload: Record<string, unknown>,
    successMsg: string
  ) => {
    setBusyId(id);
    setError(null);
    setFeedback(null);
    try {
      const res = await fetch(`/api/admin/accounts/${encodeURIComponent(id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        setError(json.error || "Account update failed.");
        return;
      }
      setFeedback(successMsg);
      await loadAccounts();
    } catch {
      setError("Network error while updating account.");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-heading text-2xl sm:text-3xl font-bold text-[#102B4E] flex items-center gap-2">
            <Shield className="w-6 h-6 text-[#087F83]" />
            Admin &amp; Staff Account Management
          </h1>
          <p className="text-sm text-gray-600 mt-1">
            Super Admin exclusive: invite officers &amp; admins via Supabase Auth, manage activation, department scope, and secure password resets.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void loadAccounts()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-gray-200 bg-white text-sm font-medium text-[#102B4E] hover:bg-[#EAF3FF]/60"
          >
            <RefreshCw className="w-4 h-4" />
            Refresh
          </button>
          <button
            type="button"
            onClick={() => setShowInvite((v) => !v)}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#102B4E] text-white text-sm font-semibold hover:bg-[#102B4E]/90"
          >
            <UserPlus className="w-4 h-4" />
            Invite Staff
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}
      {feedback && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{feedback}</span>
        </div>
      )}

      {showInvite && (
        <form
          onSubmit={handleCreate}
          className="rounded-2xl border border-[#102B4E]/15 bg-[#EAF3FF]/50 p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4"
        >
          <div>
            <label className="block text-xs font-semibold text-[#102B4E] mb-1">Full Name</label>
            <input
              required
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="e.g., Priya Kulkarni"
              className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#102B4E] mb-1">Email</label>
            <input
              required
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="officer@municipality.gov"
              className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#102B4E] mb-1">Application Role</label>
            <select
              value={role}
              onChange={(e) => setRole(e.target.value as "officer" | "admin")}
              className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm"
            >
              <option value="officer">Officer (Assigned reports only)</option>
              <option value="admin">Admin (Operational, no SLA console)</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#102B4E] mb-1">Department</label>
            <select
              value={departmentId}
              onChange={(e) => setDepartmentId(e.target.value)}
              className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm"
            >
              <option value="">All / Unassigned</option>
              {departments.map((d) => (
                <option key={d.department_id} value={d.department_id}>
                  {d.department_name} ({d.department_id})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#102B4E] mb-1">Jurisdiction</label>
            <input
              value={jurisdiction}
              onChange={(e) => setJurisdiction(e.target.value)}
              placeholder="e.g., Ward 12 / Central Zone"
              className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#102B4E] mb-1">Escalation Rank</label>
            <select
              value={escalationRank}
              onChange={(e) => setEscalationRank(Number(e.target.value))}
              className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm"
            >
              <option value={1}>Level 1: Duty Officer</option>
              <option value={2}>Level 2: Supervisor</option>
              <option value={3}>Level 3: Senior Officer</option>
            </select>
          </div>
          <div className="sm:col-span-2 lg:col-span-3 flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowInvite(false)}
              className="px-4 py-2 rounded-xl border border-gray-200 bg-white text-sm text-gray-700"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={creating}
              className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-[#087F83] text-white text-sm font-semibold hover:bg-[#087F83]/90 disabled:opacity-60"
            >
              {creating && <Loader2 className="w-4 h-4 animate-spin" />}
              Send Secure Invite
            </button>
          </div>
        </form>
      )}

      <div className="bg-white rounded-2xl border border-gray-100 shadow-card overflow-hidden">
        {loading ? (
          <div className="p-10 flex items-center justify-center gap-2 text-sm text-gray-500">
            <Loader2 className="w-4 h-4 animate-spin text-[#087F83]" />
            Loading accounts...
          </div>
        ) : (
          <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Administrator accounts table">
            <table className="w-full text-sm text-left">
              <thead className="bg-[#F5F8FC] text-xs font-semibold uppercase tracking-wider text-[#102B4E] border-b border-gray-100">
                <tr>
                  <th className="px-4 py-3">Account</th>
                  <th className="px-4 py-3">Role</th>
                  <th className="px-4 py-3">Dept / Jurisdiction</th>
                  <th className="px-4 py-3">Workload</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Last Login</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {accounts.map((acc) => {
                  const isSelf = acc.id === currentUserId;
                  const busy = busyId === acc.id;
                  return (
                    <tr key={acc.id} className="hover:bg-[#F5F8FC]/60">
                      <td className="px-4 py-3">
                        <div className="font-semibold text-[#102B4E]">
                          {acc.fullName} {isSelf && <span className="text-[11px] text-[#087F83]">(You)</span>}
                        </div>
                        <div className="text-xs text-gray-500">{acc.email}</div>
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`inline-flex px-2.5 py-0.5 rounded-full text-xs font-semibold ${
                            acc.role === "super_admin"
                              ? "bg-[#102B4E] text-white"
                              : acc.role === "admin"
                                ? "bg-[#EAF3FF] text-[#102B4E] border border-[#102B4E]/15"
                                : "bg-[#087F83]/10 text-[#087F83]"
                          }`}
                        >
                          {acc.role === "super_admin"
                            ? "Super Admin"
                            : acc.role === "admin"
                              ? "Admin"
                              : "Officer"}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-xs text-gray-700">
                        <div>{acc.departmentName || "All departments"}</div>
                        {acc.jurisdiction && (
                          <div className="text-gray-500">{acc.jurisdiction}</div>
                        )}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-gray-700">
                        {acc.activeWorkload} open
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`inline-flex px-2 py-0.5 rounded-full text-xs font-semibold ${
                            acc.isActive
                              ? "bg-[#119B78]/10 text-[#119B78]"
                              : "bg-red-50 text-red-700"
                          }`}
                        >
                          {acc.isActive ? "Active" : "Deactivated"}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-xs text-gray-500">
                        {acc.lastLoginAt
                          ? new Date(acc.lastLoginAt).toLocaleString("en-IN", {
                              dateStyle: "medium",
                              timeStyle: "short",
                            })
                          : "Never"}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              void handleAction(
                                acc.id,
                                { action: "RESET_PASSWORD" },
                                `Password reset flow initiated for ${acc.email}.`
                              )
                            }
                            title="Initiate Secure Password Reset"
                            className="p-1.5 rounded-lg border border-gray-200 text-gray-600 hover:bg-[#EAF3FF] hover:text-[#102B4E] disabled:opacity-50"
                          >
                            <KeyRound className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              void handleAction(
                                acc.id,
                                {
                                  action: acc.isActive ? "DEACTIVATE" : "ACTIVATE",
                                },
                                `${acc.email} ${acc.isActive ? "deactivated" : "activated"}.`
                              )
                            }
                            title={acc.isActive ? "Deactivate Account" : "Activate Account"}
                            className={`p-1.5 rounded-lg border disabled:opacity-50 ${
                              acc.isActive
                                ? "border-red-200 text-red-600 hover:bg-red-50"
                                : "border-emerald-200 text-emerald-700 hover:bg-emerald-50"
                            }`}
                          >
                            {acc.isActive ? (
                              <UserX className="w-3.5 h-3.5" />
                            ) : (
                              <UserCheck className="w-3.5 h-3.5" />
                            )}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="bg-white rounded-2xl border border-gray-100 shadow-card p-5 space-y-3">
        <div className="flex items-center gap-2 text-sm font-semibold text-[#102B4E]">
          <History className="w-4 h-4 text-[#087F83]" />
          Account Activity Audit Log
        </div>
        {activity.length === 0 ? (
          <p className="text-xs text-gray-500">No account management events recorded yet.</p>
        ) : (
          <div className="divide-y divide-gray-100 max-h-64 overflow-y-auto">
            {activity.map((ev) => (
              <div key={ev.id} className="py-2 flex items-start justify-between gap-3 text-xs">
                <div>
                  <span className="font-mono font-semibold text-[#102B4E] mr-2">
                    {ev.eventType}
                  </span>
                  <span className="text-gray-700">{ev.sanitizedNote}</span>
                </div>
                <span className="text-gray-400 whitespace-nowrap">
                  {new Date(ev.createdAt).toLocaleString("en-IN", {
                    dateStyle: "short",
                    timeStyle: "short",
                  })}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
