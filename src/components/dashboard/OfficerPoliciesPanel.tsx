"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  Building2,
  Clock,
  FileText,
  Lock,
  Loader2,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";

interface CategoryRow {
  category_id: string;
  category: string;
  subcategory: string;
  responsible_department_id: string;
  responsible_department: string;
  sla_days: number;
  sensitive: boolean;
}

interface DepartmentRow {
  department_id: string;
  department_name: string;
}

interface SchemaFieldRow {
  categoryId: string;
  fieldName: string;
  fieldLabel: string;
  fieldType: string;
  required: boolean;
  helpText?: string | null;
  active?: boolean;
}

interface ActiveOverview {
  activeVersion: {
    versionTag: string;
    publishedByEmail: string | null;
    publishedAt: string;
    summary: string;
  };
  categories: CategoryRow[];
  departments: DepartmentRow[];
  schemaFields: SchemaFieldRow[];
}

export function OfficerPoliciesPanel() {
  const [data, setData] = useState<ActiveOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [deptFilter, setDeptFilter] = useState("ALL");

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/policies/active", { cache: "no-store" });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || "Unable to load active department policies.");
      }
      setData(json.data);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load policies.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const filteredCategories = useMemo(() => {
    if (!data) return [];
    if (deptFilter === "ALL") return data.categories;
    return data.categories.filter((c) => c.responsible_department_id === deptFilter);
  }, [data, deptFilter]);

  if (loading && !data) {
    return (
      <div className="flex items-center justify-center py-20 text-[#102B4E]">
        <Loader2 className="w-5 h-5 animate-spin mr-2" />
        <span className="text-sm font-medium">Loading active department policies...</span>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="rounded-2xl border border-red-200 bg-red-50 p-6 text-red-800 text-sm">
        {error || "No policy data available."}
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="bg-white rounded-2xl border border-[#102B4E]/10 p-5 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5 flex-wrap">
            <span className="inline-flex items-center justify-center w-9 h-9 rounded-xl bg-[#087F83] text-white">
              <ShieldCheck className="w-5 h-5" />
            </span>
            <h1 className="font-heading text-2xl font-bold text-[#102B4E]">
              Active Department Policies
            </h1>
            <span className="px-3 py-1 rounded-full text-xs font-bold bg-[#119B78]/15 text-[#119B78]">
              {data.activeVersion.versionTag}
            </span>
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-[#EAF3FF] text-[#102B4E]">
              <Lock className="w-3 h-3" /> Read-Only (Updated by Superadmin)
            </span>
          </div>
          <p className="text-xs text-slate-600 mt-1.5">
            {data.activeVersion.summary} · Last updated{" "}
            {new Date(data.activeVersion.publishedAt).toLocaleString("en-IN")}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <select
            value={deptFilter}
            onChange={(e) => setDeptFilter(e.target.value)}
            className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-[#102B4E]"
          >
            <option value="ALL">All Departments</option>
            {data.departments.map((d) => (
              <option key={d.department_id} value={d.department_id}>
                {d.department_name}
              </option>
            ))}
          </select>
          <button
            onClick={load}
            className="p-2 rounded-xl border border-slate-200 hover:bg-[#EAF3FF] text-[#102B4E]"
            title="Refresh policies"
          >
            <RefreshCw className="w-4 h-4" />
          </button>
        </div>
      </div>

      <div className="grid md:grid-cols-2 gap-4">
        {filteredCategories.map((c) => {
          const reqFields = (data.schemaFields || []).filter(
            (f) =>
              f.active !== false &&
              (f.categoryId === "*" || f.categoryId === c.category_id)
          );
          return (
            <div
              key={c.category_id}
              className="bg-white rounded-2xl border border-[#102B4E]/10 p-4 shadow-sm space-y-2.5"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-[#102B4E]">
                    {c.category_id} — {c.category}
                  </h3>
                  <p className="text-xs text-slate-500">{c.subcategory}</p>
                </div>
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-bold bg-[#EAF3FF] text-[#102B4E]">
                  <Clock className="w-3 h-3" /> {c.sla_days}d SLA
                </span>
              </div>
              <div className="flex items-center gap-1.5 text-xs text-[#087F83] font-semibold">
                <Building2 className="w-3.5 h-3.5" />
                {c.responsible_department} ({c.responsible_department_id})
              </div>
              <div className="pt-1 border-t border-slate-100">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1 mb-1">
                  <FileText className="w-3 h-3" /> Required Complaint Information
                </p>
                {reqFields.length === 0 ? (
                  <p className="text-xs text-slate-500">
                    Standard fields (Category, description, location).
                  </p>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {reqFields.map((f) => (
                      <span
                        key={f.fieldName}
                        className={`px-2 py-0.5 rounded-md text-[11px] font-medium ${
                          f.required
                            ? "bg-[#F28A35]/15 text-[#9a4e10]"
                            : "bg-slate-100 text-slate-600"
                        }`}
                      >
                        {f.fieldLabel}
                        {f.required ? " *" : ""}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
