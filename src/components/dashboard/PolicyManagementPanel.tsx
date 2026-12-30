"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  ShieldCheck,
  GitBranch,
  History,
  ScrollText,
  SlidersHorizontal,
  Plus,
  Trash2,
  CheckCircle2,
  AlertTriangle,
  RotateCcw,
  Search,
  RefreshCw,
  Loader2,
  X,
  Building2,
  Clock,
  FilePlus2,
  Lock,
  Upload,
} from "lucide-react";
import { PolicyCsvImportTab } from "./PolicyCsvImportTab";

type SubTab = "overview" | "rules" | "schema" | "import" | "versions" | "audit";
type FieldType = "text" | "number" | "date" | "dropdown" | "location" | "boolean";

interface CategoryRow {
  category_id: string;
  category: string;
  subcategory: string;
  responsible_department_id: string;
  responsible_department: string;
  default_assignee: string;
  sla_days: number;
  sensitive: boolean;
  identity_hiding: boolean;
  auto_resolution_allowed: boolean;
  policy_note: string | null;
}

interface DepartmentRow {
  department_id: string;
  department_name: string;
}

interface SchemaFieldDraft {
  categoryId: string;
  fieldName: string;
  fieldLabel: string;
  fieldType: FieldType;
  required: boolean;
  helpText?: string | null;
  displayOrder?: number;
  active?: boolean;
  validationRules?: {
    options?: string[];
    minLength?: number;
    maxLength?: number;
    min?: number;
    max?: number;
  };
}

interface PolicyVersionRow {
  id: string;
  versionNumber: number;
  versionTag: string;
  previousVersionId: string | null;
  status: string;
  summary: string;
  changeReason: string | null;
  diffJson: {
    categoryChanges?: Array<{
      categoryId: string;
      category: string;
      subcategory: string;
      departmentChanged?: { from: string; to: string; fromName: string; toName: string };
      slaDaysChanged?: { from: number; to: number };
    }>;
    fieldChanges?: Array<{
      categoryId: string;
      fieldName: string;
      fieldLabel: string;
      changeType: string;
    }>;
    totalChanges?: number;
  };
  migrationStatsJson?: {
    openEvaluated?: number;
    reassignedCount?: number;
    slaRecalculatedCount?: number;
    newlyOverdueCount?: number;
    missingInfoRequestsCreated?: number;
    workOrdersReassigned?: number;
  } | null;
  publishedByEmail: string | null;
  publishedAt: string;
}

interface PolicyAuditRow {
  id: string;
  versionTag: string | null;
  action: string;
  status: string;
  actorEmail: string | null;
  actorRole: string;
  reason: string | null;
  validationErrorsJson: Array<{ code?: string; field?: string; message?: string }> | null;
  createdAt: string;
}

interface ActiveOverview {
  activeVersion: {
    id: string;
    versionNumber: number;
    versionTag: string;
    nextExpectedVersionTag: string;
    status: string;
    summary: string;
    publishedByEmail: string | null;
    publishedAt: string;
  };
  counts: {
    activeCategories: number;
    configuredDepartments: number;
    activeSlaRules: number;
    mandatoryFields: number;
    totalSchemaFields: number;
  };
  categories: CategoryRow[];
  departments: DepartmentRow[];
  schemaFields: SchemaFieldDraft[];
  versions: PolicyVersionRow[];
}

interface ValidationPreview {
  valid: boolean;
  errors: Array<{ code: string; field: string; message: string }>;
  expectedVersionTag: string;
  diff: {
    categoryChanges: unknown[];
    fieldChanges: unknown[];
    totalChanges: number;
  } | null;
  impact: {
    openGrievancesEvaluated: number;
    reassignments: number;
    slaRecalculations: number;
    newlyOverdue: number;
    missingInfoPrompts: number;
  } | null;
}

const FIELD_TYPE_OPTIONS: FieldType[] = [
  "text",
  "number",
  "date",
  "dropdown",
  "location",
  "boolean",
];

function formatDateTime(raw: string | undefined): string {
  if (!raw) return "—";
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function PolicyManagementPanel({
  onPolicyChanged,
}: {
  onPolicyChanged?: () => void;
}) {
  const [subTab, setSubTab] = useState<SubTab>("overview");
  const [loading, setLoading] = useState(true);
  const [overview, setOverview] = useState<ActiveOverview | null>(null);
  const [auditLogs, setAuditLogs] = useState<PolicyAuditRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<{ kind: "success" | "error"; text: string } | null>(null);

  // Draft state for live editing
  const [draftRules, setDraftRules] = useState<
    Record<string, { departmentId: string; slaDays: number; policyNote: string | null }>
  >({});
  const [draftFields, setDraftFields] = useState<SchemaFieldDraft[]>([]);
  const [ruleSearch, setRuleSearch] = useState("");
  const [selectedSchemaCat, setSelectedSchemaCat] = useState<string>("C001");

  // New field composer
  const [newField, setNewField] = useState<{
    fieldName: string;
    fieldLabel: string;
    fieldType: FieldType;
    required: boolean;
    helpText: string;
    optionsText: string;
  }>({
    fieldName: "",
    fieldLabel: "",
    fieldType: "text",
    required: true,
    helpText: "",
    optionsText: "",
  });

  // Publish / validate modal state
  const [targetVersionTag, setTargetVersionTag] = useState("V2");
  const [changeReason, setChangeReason] = useState("");
  const [validating, setValidating] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [preview, setPreview] = useState<ValidationPreview | null>(null);
  const [showPublishModal, setShowPublishModal] = useState(false);

  // Rollback / Category-specific version switch modal state
  const [rollbackTarget, setRollbackTarget] = useState<string | null>(null);
  const [rollbackCategoryId, setRollbackCategoryId] = useState<string | null>(null);
  const [rollbackReason, setRollbackReason] = useState("");
  const [rollingBack, setRollingBack] = useState(false);
  const [selectedVersionCategory, setSelectedVersionCategory] = useState<string>("ALL");

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [activeRes, auditRes] = await Promise.all([
        fetch("/api/policies/active", { cache: "no-store" }),
        fetch("/api/policies/audit?limit=80", { cache: "no-store" }),
      ]);
      const activeJson = await activeRes.json();
      if (!activeRes.ok || !activeJson.success) {
        throw new Error(activeJson.error || "Failed to load active policy.");
      }
      const data: ActiveOverview = activeJson.data;
      setOverview(data);
      setTargetVersionTag(data.activeVersion.nextExpectedVersionTag);

      const nextRules: Record<
        string,
        { departmentId: string; slaDays: number; policyNote: string | null }
      > = {};
      for (const c of data.categories) {
        nextRules[c.category_id] = {
          departmentId: c.responsible_department_id,
          slaDays: c.sla_days,
          policyNote: c.policy_note,
        };
      }
      setDraftRules(nextRules);
      setDraftFields(data.schemaFields || []);
      if (data.categories.length > 0 && !data.categories.some((c) => c.category_id === selectedSchemaCat)) {
        setSelectedSchemaCat(data.categories[0].category_id);
      }

      if (auditRes.ok) {
        const auditJson = await auditRes.json();
        if (auditJson.success) setAuditLogs(auditJson.data || []);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to load policy data.");
    } finally {
      setLoading(false);
    }
  }, [selectedSchemaCat]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const modifiedRuleCount = useMemo(() => {
    if (!overview) return 0;
    return overview.categories.filter((c) => {
      const d = draftRules[c.category_id];
      return (
        d &&
        (d.departmentId !== c.responsible_department_id ||
          d.slaDays !== c.sla_days ||
          (d.policyNote ?? "") !== (c.policy_note ?? ""))
      );
    }).length;
  }, [overview, draftRules]);

  const filteredCategories = useMemo(() => {
    if (!overview) return [];
    const q = ruleSearch.trim().toLowerCase();
    if (!q) return overview.categories;
    return overview.categories.filter(
      (c) =>
        c.category_id.toLowerCase().includes(q) ||
        c.category.toLowerCase().includes(q) ||
        c.subcategory.toLowerCase().includes(q) ||
        c.responsible_department.toLowerCase().includes(q)
    );
  }, [overview, ruleSearch]);

  const categoryFields = useMemo(
    () =>
      draftFields
        .filter((f) => f.categoryId === selectedSchemaCat)
        .sort((a, b) => (a.displayOrder ?? 0) - (b.displayOrder ?? 0)),
    [draftFields, selectedSchemaCat]
  );

  // Derive category-specific policy versions from diffJson:
  // ONLY categories that actually have versioned changes (V2+) appear here.
  const categoryVersionMeta = useMemo(() => {
    const versionsAsc = [...(overview?.versions || [])].sort(
      (a, b) => a.versionNumber - b.versionNumber
    );
    const catNameById = new Map(
      (overview?.categories || []).map((c) => [c.category_id, c.category])
    );
    const catSubById = new Map(
      (overview?.categories || []).map((c) => [c.category_id, c.subcategory])
    );
    const baseline = versionsAsc[0] ?? null;

    const touchedVersionTagsByCat = new Map<string, string[]>();
    const touchedCategoriesByVersion = new Map<string, string[]>();

    for (const v of versionsAsc) {
      const catIds = new Set<string>();
      for (const cc of v.diffJson?.categoryChanges || []) {
        if (cc.categoryId && cc.categoryId !== "*") catIds.add(cc.categoryId);
      }
      for (const fc of v.diffJson?.fieldChanges || []) {
        if (fc.categoryId && fc.categoryId !== "*") catIds.add(fc.categoryId);
      }
      const sortedIds = Array.from(catIds).sort();
      touchedCategoriesByVersion.set(v.id, sortedIds);
      for (const cid of sortedIds) {
        const list = touchedVersionTagsByCat.get(cid) ?? [];
        if (baseline && !list.includes(baseline.versionTag)) {
          list.push(baseline.versionTag);
        }
        if (!list.includes(v.versionTag)) {
          list.push(v.versionTag);
        }
        touchedVersionTagsByCat.set(cid, list);
      }
    }

    const versionedCategories = Array.from(touchedVersionTagsByCat.entries())
      .map(([categoryId, versionTags]) => ({
        categoryId,
        categoryName: catNameById.get(categoryId) || categoryId,
        subcategory: catSubById.get(categoryId) || "",
        versionTags,
        latestVersionTag: versionTags[versionTags.length - 1] || baseline?.versionTag || "V1",
      }))
      .sort((a, b) => a.categoryId.localeCompare(b.categoryId));

    const versionedByCatId = new Map(
      versionedCategories.map((vc) => [vc.categoryId, vc])
    );

    return {
      baselineTag: baseline?.versionTag || "V1",
      versionedCategories,
      versionedByCatId,
      touchedCategoriesByVersion,
    };
  }, [overview]);

  const displayedVersions = useMemo(() => {
    const allVersions = overview?.versions || [];
    if (selectedVersionCategory === "ALL") return allVersions;
    const meta = categoryVersionMeta.versionedByCatId.get(selectedVersionCategory);
    if (!meta) return [];
    const allowed = new Set(meta.versionTags);
    return allVersions.filter((v) => allowed.has(v.versionTag));
  }, [overview, selectedVersionCategory, categoryVersionMeta]);

  const buildProposalPayload = () => {
    const categoryRules = (overview?.categories || []).map((c) => {
      const d = draftRules[c.category_id];
      return {
        categoryId: c.category_id,
        departmentId: d?.departmentId ?? c.responsible_department_id,
        slaDays: Number(d?.slaDays ?? c.sla_days),
        policyNote: d?.policyNote ?? c.policy_note,
      };
    });
    return {
      targetVersionTag: targetVersionTag.trim().toUpperCase(),
      changeReason: changeReason.trim() || undefined,
      categoryRules,
      schemaFields: draftFields.map((f, idx) => ({
        ...f,
        displayOrder: f.displayOrder ?? idx,
        active: f.active !== false,
      })),
    };
  };

  const handleValidate = async () => {
    setValidating(true);
    setToast(null);
    setPreview(null);
    try {
      const res = await fetch("/api/policies/validate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(buildProposalPayload()),
      });
      const json = await res.json();
      setPreview(json.data);
      if (json.data?.valid) {
        setShowPublishModal(true);
      } else {
        setToast({
          kind: "error",
          text:
            json.data?.errors?.[0]?.message ||
            "Policy validation failed. Active policy was not changed.",
        });
      }
    } catch {
      setToast({ kind: "error", text: "Unable to validate policy right now." });
    } finally {
      setValidating(false);
    }
  };

  const handlePublishConfirmed = async () => {
    setPublishing(true);
    setToast(null);
    try {
      const payload = buildProposalPayload();
      const res = await fetch("/api/policies/publish", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        setToast({
          kind: "error",
          text: json.error || "Policy publication rejected. Previous version remains active.",
        });
        setShowPublishModal(false);
        await loadData();
        return;
      }

      const stats = json.data?.migrationStats;
      setShowPublishModal(false);
      setChangeReason("");
      setPreview(null);
      setToast({
        kind: "success",
        text: json.idempotentReplay
          ? `Idempotent replay: ${json.data?.policyVersion?.versionTag} was already active — no duplicates created.`
          : `Published ${json.data?.policyVersion?.versionTag}. Migrated ${stats?.impactedGrievancesCount ?? 0} open grievance(s), reassigned ${stats?.reassignedCount ?? 0}, requested ${stats?.missingInfoRequestsCreated ?? 0} missing field(s).`,
      });
      await loadData();
      onPolicyChanged?.();
    } catch {
      setToast({ kind: "error", text: "Network error while publishing policy." });
    } finally {
      setPublishing(false);
    }
  };

  const handleRollbackConfirmed = async () => {
    if (!rollbackTarget || !rollbackReason.trim()) return;
    setRollingBack(true);
    setToast(null);
    try {
      const res = await fetch("/api/policies/rollback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          targetVersionTag: rollbackTarget,
          reason: rollbackReason.trim(),
          ...(rollbackCategoryId ? { categoryId: rollbackCategoryId } : {}),
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        setToast({ kind: "error", text: json.error || "Version switch failed." });
        return;
      }
      const switchedCat = rollbackCategoryId;
      setRollbackTarget(null);
      setRollbackCategoryId(null);
      setRollbackReason("");
      setToast({
        kind: "success",
        text: switchedCat
          ? `Switched category ${switchedCat} to ${rollbackTarget} configuration (published as ${json.data?.policyVersion?.versionTag}).`
          : `Rolled back to ${rollbackTarget} as new immutable version ${json.data?.policyVersion?.versionTag}.`,
      });
      await loadData();
      onPolicyChanged?.();
    } catch {
      setToast({ kind: "error", text: "Network error during rollback." });
    } finally {
      setRollingBack(false);
    }
  };

  const handleAddField = () => {
    const cleanName = newField.fieldName
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_]/g, "_");
    if (!/^[a-z][a-z0-9_]{1,48}$/.test(cleanName)) {
      setToast({
        kind: "error",
        text: "Field name must be snake_case (e.g., nearest_landmark).",
      });
      return;
    }
    if (!newField.fieldLabel.trim()) {
      setToast({ kind: "error", text: "Field label is required." });
      return;
    }
    if (
      draftFields.some(
        (f) => f.categoryId === selectedSchemaCat && f.fieldName === cleanName
      )
    ) {
      setToast({
        kind: "error",
        text: `Field "${cleanName}" already exists for ${selectedSchemaCat}.`,
      });
      return;
    }
    const options =
      newField.fieldType === "dropdown"
        ? newField.optionsText
            .split(",")
            .map((o) => o.trim())
            .filter(Boolean)
        : undefined;
    if (newField.fieldType === "dropdown" && (!options || options.length === 0)) {
      setToast({
        kind: "error",
        text: "Dropdown fields require at least one comma-separated option.",
      });
      return;
    }

    setDraftFields((prev) => [
      ...prev,
      {
        categoryId: selectedSchemaCat,
        fieldName: cleanName,
        fieldLabel: newField.fieldLabel.trim(),
        fieldType: newField.fieldType,
        required: newField.required,
        helpText: newField.helpText.trim() || null,
        displayOrder: prev.filter((f) => f.categoryId === selectedSchemaCat).length,
        active: true,
        validationRules: options ? { options } : {},
      },
    ]);
    setNewField({
      fieldName: "",
      fieldLabel: "",
      fieldType: "text",
      required: true,
      helpText: "",
      optionsText: "",
    });
    setToast(null);
  };

  if (loading && !overview) {
    return (
      <div className="flex items-center justify-center py-20 text-[#102B4E]">
        <Loader2 className="w-6 h-6 animate-spin mr-2" />
        <span className="text-sm font-medium">Loading live policy configuration...</span>
      </div>
    );
  }

  if (error || !overview) {
    return (
      <div className="rounded-2xl border border-red-200 bg-red-50 p-6 text-red-800">
        <p className="font-semibold">Unable to load Policy & Configuration</p>
        <p className="text-sm mt-1">{error}</p>
        <button
          onClick={loadData}
          className="mt-4 inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#102B4E] text-white text-sm font-medium"
        >
          <RefreshCw className="w-4 h-4" /> Retry
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-6 bg-[#F5F8FC] rounded-2xl p-1 sm:p-2">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 bg-white border border-[#102B4E]/10 rounded-2xl p-5 shadow-sm">
        <div>
          <div className="flex items-center gap-2.5 flex-wrap">
            <span className="inline-flex items-center justify-center w-9 h-9 rounded-xl bg-[#102B4E] text-white">
              <ShieldCheck className="w-5 h-5" />
            </span>
            <h1 className="font-heading text-2xl font-bold text-[#102B4E]">
              Policy & Configuration
            </h1>
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-[#119B78]/15 text-[#119B78] border border-[#119B78]/30">
              <CheckCircle2 className="w-3.5 h-3.5" />
              Active: {overview.activeVersion.versionTag}
            </span>
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-[#EAF3FF] text-[#102B4E]">
              <Lock className="w-3 h-3" /> Superadmin Only
            </span>
          </div>
          <p className="text-sm text-slate-600 mt-1.5">
            Live database-backed policies. Publish updates sequentially (
            <strong>{overview.activeVersion.versionTag} → {overview.activeVersion.nextExpectedVersionTag}</strong>
            ) with zero server restart or redeployment.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            onClick={loadData}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[#102B4E]/15 bg-white text-[#102B4E] text-xs font-semibold hover:bg-[#EAF3FF] transition-colors"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Refresh
          </button>
          <button
            onClick={handleValidate}
            disabled={validating || publishing}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#102B4E] text-white text-xs font-semibold hover:bg-[#102B4E]/90 disabled:opacity-60 transition-colors"
          >
            {validating ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <GitBranch className="w-3.5 h-3.5" />
            )}
            Validate & Publish {targetVersionTag}
          </button>
        </div>
      </div>

      {/* Toast */}
      {toast && (
        <div
          className={`flex items-start justify-between gap-3 rounded-xl px-4 py-3 text-sm border ${
            toast.kind === "success"
              ? "bg-[#119B78]/10 border-[#119B78]/30 text-[#0a634c]"
              : "bg-[#F28A35]/10 border-[#F28A35]/40 text-[#8a4710]"
          }`}
        >
          <div className="flex items-start gap-2">
            {toast.kind === "success" ? (
              <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
            )}
            <span>{toast.text}</span>
          </div>
          <button onClick={() => setToast(null)} className="opacity-70 hover:opacity-100">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Validation Error Summary */}
      {preview && !preview.valid && preview.errors.length > 0 && (
        <div className="rounded-xl border border-[#F28A35]/50 bg-[#F28A35]/10 p-4 space-y-2">
          <div className="flex items-center gap-2 text-[#8a4710] font-semibold text-sm">
            <AlertTriangle className="w-4 h-4" />
            Validation failed — active policy {overview.activeVersion.versionTag} remains unchanged
          </div>
          <ul className="list-disc list-inside text-xs text-[#7c3f0c] space-y-1">
            {preview.errors.map((err, i) => (
              <li key={i}>
                <span className="font-mono font-semibold">{err.code}</span> ({err.field}): {err.message}
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Sub-navigation */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1">
        {(
          [
            { id: "overview", label: "Policy Overview", icon: ShieldCheck },
            {
              id: "rules",
              label: `Departments & SLA${modifiedRuleCount > 0 ? ` (${modifiedRuleCount} edited)` : ""}`,
              icon: SlidersHorizontal,
            },
            {
              id: "schema",
              label: `Schema Builder (${draftFields.length})`,
              icon: FilePlus2,
            },
            {
              id: "import",
              label: "Import CSV Bundle",
              icon: Upload,
            },
            {
              id: "versions",
              label: `Version History (${overview.versions.length})`,
              icon: History,
            },
            {
              id: "audit",
              label: `Audit Logs (${auditLogs.length})`,
              icon: ScrollText,
            },
          ] as Array<{ id: SubTab; label: string; icon: React.ComponentType<{ className?: string }> }>
        ).map((tab) => {
          const Icon = tab.icon;
          const active = subTab === tab.id;
          return (
            <button
              key={tab.id}
              onClick={() => setSubTab(tab.id)}
              className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold whitespace-nowrap transition-colors ${
                active
                  ? "bg-[#102B4E] text-white shadow-sm"
                  : "bg-white text-[#102B4E] border border-[#102B4E]/10 hover:bg-[#EAF3FF]"
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* OVERVIEW */}
      {subTab === "overview" && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
            {[
              { label: "Active Version", value: overview.activeVersion.versionTag, accent: "text-[#119B78]" },
              { label: "Active Categories", value: String(overview.counts.activeCategories), accent: "text-[#102B4E]" },
              { label: "Departments", value: String(overview.counts.configuredDepartments), accent: "text-[#087F83]" },
              { label: "Active SLA Rules", value: String(overview.counts.activeSlaRules), accent: "text-[#102B4E]" },
              { label: "Mandatory Fields", value: String(overview.counts.mandatoryFields), accent: "text-[#F28A35]" },
              { label: "Status", value: overview.activeVersion.status, accent: "text-[#119B78]" },
            ].map((kpi) => (
              <div
                key={kpi.label}
                className="bg-white rounded-2xl border border-[#102B4E]/10 p-4 shadow-sm"
              >
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  {kpi.label}
                </p>
                <p className={`mt-1 text-xl font-bold ${kpi.accent}`}>{kpi.value}</p>
              </div>
            ))}
          </div>

          <div className="bg-[#EAF3FF] border border-[#102B4E]/10 rounded-2xl p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-[#102B4E]">
                Active Publication Details ({overview.activeVersion.versionTag})
              </h2>
              <span className="text-xs text-[#102B4E]/80">
                Last updated: {formatDateTime(overview.activeVersion.publishedAt)}
              </span>
            </div>
            <p className="text-sm text-[#102B4E]/90">{overview.activeVersion.summary}</p>
            <div className="grid sm:grid-cols-2 gap-3 pt-2">
              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wider text-[#102B4E]/70 mb-1">
                  Target Version Tag (Expected: {overview.activeVersion.nextExpectedVersionTag})
                </label>
                <input
                  type="text"
                  value={targetVersionTag}
                  onChange={(e) => setTargetVersionTag(e.target.value)}
                  className="w-full rounded-xl border border-[#102B4E]/20 bg-white px-3 py-2 text-sm text-[#102B4E] font-mono focus:outline-none focus:ring-2 focus:ring-[#087F83]"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wider text-[#102B4E]/70 mb-1">
                  Change Reason (Logged in Audit Trail)
                </label>
                <input
                  type="text"
                  value={changeReason}
                  onChange={(e) => setChangeReason(e.target.value)}
                  placeholder="e.g., Monsoon SLA update & mandatory nearest landmark"
                  className="w-full rounded-xl border border-[#102B4E]/20 bg-white px-3 py-2 text-sm text-[#102B4E] focus:outline-none focus:ring-2 focus:ring-[#087F83]"
                />
              </div>
            </div>
          </div>
        </div>
      )}

      {/* DEPARTMENTS & SLA */}
      {subTab === "rules" && (
        <div className="bg-white rounded-2xl border border-[#102B4E]/10 shadow-sm overflow-hidden">
          <div className="p-4 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="relative flex-1 max-w-md">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={ruleSearch}
                onChange={(e) => setRuleSearch(e.target.value)}
                placeholder="Search category, subcategory, or department..."
                className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-[#087F83]"
              />
            </div>
            <div className="text-xs text-slate-600">
              {modifiedRuleCount} unsaved change(s) — click <strong>Validate & Publish {targetVersionTag}</strong> to apply live.
            </div>
          </div>

          <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Policy rules table">
            <table className="w-full text-sm">
              <thead className="bg-[#EAF3FF]/60 text-[#102B4E] text-[11px] uppercase tracking-wider">
                <tr>
                  <th className="text-left px-4 py-3 font-semibold">Category</th>
                  <th className="text-left px-4 py-3 font-semibold">Assigned Department</th>
                  <th className="text-left px-4 py-3 font-semibold">SLA (Days)</th>
                  <th className="text-left px-4 py-3 font-semibold">Flags</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredCategories.map((c) => {
                  const draft = draftRules[c.category_id] ?? {
                    departmentId: c.responsible_department_id,
                    slaDays: c.sla_days,
                    policyNote: c.policy_note,
                  };
                  const changed =
                    draft.departmentId !== c.responsible_department_id ||
                    draft.slaDays !== c.sla_days;
                  return (
                    <tr key={c.category_id} className={changed ? "bg-[#F28A35]/5" : "hover:bg-slate-50"}>
                      <td className="px-4 py-3">
                        <div className="font-semibold text-[#102B4E]">
                          {c.category_id} — {c.category}
                        </div>
                        <div className="text-xs text-slate-500">{c.subcategory}</div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-1.5">
                          <Building2 className="w-3.5 h-3.5 text-[#087F83] shrink-0" />
                          <select
                            value={draft.departmentId}
                            onChange={(e) =>
                              setDraftRules((prev) => ({
                                ...prev,
                                [c.category_id]: { ...draft, departmentId: e.target.value },
                              }))
                            }
                            className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs bg-white focus:ring-2 focus:ring-[#087F83]"
                          >
                            {overview.departments.map((d) => (
                              <option key={d.department_id} value={d.department_id}>
                                {d.department_name} ({d.department_id})
                              </option>
                            ))}
                          </select>
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-1.5">
                          <Clock className="w-3.5 h-3.5 text-[#102B4E]" />
                          <input
                            type="number"
                            min={1}
                            max={365}
                            value={draft.slaDays}
                            onChange={(e) =>
                              setDraftRules((prev) => ({
                                ...prev,
                                [c.category_id]: {
                                  ...draft,
                                  slaDays: Number(e.target.value),
                                },
                              }))
                            }
                            className="w-20 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-semibold focus:ring-2 focus:ring-[#087F83]"
                          />
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          {categoryVersionMeta.versionedByCatId.has(c.category_id) && (
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedVersionCategory(c.category_id);
                                setSubTab("versions");
                              }}
                              title="View category-specific policy versions"
                              className="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-[#102B4E]/10 text-[#102B4E] hover:bg-[#102B4E]/20 transition-colors"
                            >
                              {categoryVersionMeta.versionedByCatId
                                .get(c.category_id)!
                                .versionTags.join(" → ")}
                            </button>
                          )}
                          {c.sensitive && (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-red-100 text-red-700">
                              Sensitive
                            </span>
                          )}
                          {c.identity_hiding && (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-purple-100 text-purple-700">
                              ID Hidden
                            </span>
                          )}
                          {changed && (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#F28A35]/20 text-[#9a4e10]">
                              Modified
                            </span>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* SCHEMA BUILDER */}
      {subTab === "schema" && (
        <div className="grid lg:grid-cols-3 gap-4">
          <div className="lg:col-span-2 bg-white rounded-2xl border border-[#102B4E]/10 p-5 shadow-sm space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-base font-bold text-[#102B4E]">
                Dynamic Complaint Fields
              </h2>
              <select
                value={selectedSchemaCat}
                onChange={(e) => setSelectedSchemaCat(e.target.value)}
                className="rounded-xl border border-[#102B4E]/20 px-3 py-2 text-xs font-semibold text-[#102B4E] bg-[#EAF3FF]/50"
              >
                <option value="*">All Categories (*)</option>
                {overview.categories.map((c) => (
                  <option key={c.category_id} value={c.category_id}>
                    {c.category_id} — {c.category} ({c.subcategory})
                  </option>
                ))}
              </select>
            </div>

            {categoryFields.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-300 bg-[#F5F8FC] p-8 text-center text-sm text-slate-500">
                No custom schema fields configured for <strong>{selectedSchemaCat}</strong> yet.
              </div>
            ) : (
              <div className="space-y-2.5">
                {categoryFields.map((f) => (
                  <div
                    key={`${f.categoryId}::${f.fieldName}`}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-[#F5F8FC] p-3.5"
                  >
                    <div className="space-y-0.5">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-bold text-[#102B4E]">{f.fieldLabel}</span>
                        <span className="font-mono text-[11px] px-2 py-0.5 rounded bg-white border border-slate-200 text-slate-600">
                          {f.fieldName}
                        </span>
                        <span className="text-[11px] px-2 py-0.5 rounded-full bg-[#EAF3FF] text-[#087F83] font-semibold">
                          {f.fieldType}
                        </span>
                        {f.required && (
                          <span className="text-[10px] px-2 py-0.5 rounded-full bg-[#F28A35]/20 text-[#9a4e10] font-bold">
                            Required
                          </span>
                        )}
                      </div>
                      {f.helpText && (
                        <p className="text-xs text-slate-500">{f.helpText}</p>
                      )}
                      {f.validationRules?.options?.length ? (
                        <p className="text-[11px] text-slate-500">
                          Options: {f.validationRules.options.join(", ")}
                        </p>
                      ) : null}
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        onClick={() =>
                          setDraftFields((prev) =>
                            prev.map((item) =>
                              item.categoryId === f.categoryId && item.fieldName === f.fieldName
                                ? { ...item, required: !item.required }
                                : item
                            )
                          )
                        }
                        className="text-xs px-2.5 py-1 rounded-lg border border-slate-300 bg-white text-[#102B4E] hover:bg-[#EAF3FF]"
                      >
                        {f.required ? "Make Optional" : "Make Required"}
                      </button>
                      <button
                        onClick={() =>
                          setDraftFields((prev) =>
                            prev.filter(
                              (item) =>
                                !(
                                  item.categoryId === f.categoryId &&
                                  item.fieldName === f.fieldName
                                )
                            )
                          )
                        }
                        className="p-1.5 rounded-lg text-red-600 hover:bg-red-50"
                        title="Remove field"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Add Field Card */}
          <div className="bg-white rounded-2xl border border-[#102B4E]/10 p-5 shadow-sm space-y-3 h-fit">
            <h3 className="text-sm font-bold text-[#102B4E] flex items-center gap-2">
              <Plus className="w-4 h-4 text-[#087F83]" /> Add Field to {selectedSchemaCat}
            </h3>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                Field Name (snake_case)
              </label>
              <input
                type="text"
                value={newField.fieldName}
                onChange={(e) => setNewField((p) => ({ ...p, fieldName: e.target.value }))}
                placeholder="nearest_landmark"
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs font-mono"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                Field Label
              </label>
              <input
                type="text"
                value={newField.fieldLabel}
                onChange={(e) => setNewField((p) => ({ ...p, fieldLabel: e.target.value }))}
                placeholder="Nearest Landmark"
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                Field Type
              </label>
              <select
                value={newField.fieldType}
                onChange={(e) =>
                  setNewField((p) => ({ ...p, fieldType: e.target.value as FieldType }))
                }
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs bg-white"
              >
                {FIELD_TYPE_OPTIONS.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </div>
            {newField.fieldType === "dropdown" && (
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Dropdown Options (comma-separated)
                </label>
                <input
                  type="text"
                  value={newField.optionsText}
                  onChange={(e) => setNewField((p) => ({ ...p, optionsText: e.target.value }))}
                  placeholder="Small, Medium, Large"
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs"
                />
              </div>
            )}
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                Help Text (optional)
              </label>
              <input
                type="text"
                value={newField.helpText}
                onChange={(e) => setNewField((p) => ({ ...p, helpText: e.target.value }))}
                placeholder="E.g., School, temple, or bus stop nearby"
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs"
              />
            </div>
            <label className="flex items-center gap-2 text-xs font-medium text-[#102B4E]">
              <input
                type="checkbox"
                checked={newField.required}
                onChange={(e) => setNewField((p) => ({ ...p, required: e.target.checked }))}
                className="rounded border-slate-300 text-[#087F83]"
              />
              Mandatory field (asked on open & new grievances)
            </label>
            <button
              onClick={handleAddField}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-[#087F83] text-white text-xs font-semibold hover:bg-[#087F83]/90"
            >
              <Plus className="w-3.5 h-3.5" /> Add Field to Draft
            </button>
          </div>
        </div>
      )}

      {/* CSV BUNDLE IMPORT */}
      {subTab === "import" && (
        <PolicyCsvImportTab
          activeVersionTag={overview.activeVersion.versionTag}
          onActivated={async () => {
            await loadData();
          }}
        />
      )}

      {/* VERSION HISTORY */}
      {subTab === "versions" && (
        <div className="bg-white rounded-2xl border border-[#102B4E]/10 p-5 shadow-sm space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-bold text-[#102B4E]">
                Category-Specific Policy Versions (V1–{overview.activeVersion.versionTag})
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Only categories with custom policy updates appear as filter pills below. Switch a single category between its versions without affecting other categories.
              </p>
            </div>
          </div>

          {/* Category filter pills */}
          <div className="flex items-center gap-2 flex-wrap pt-1">
            <button
              type="button"
              onClick={() => setSelectedVersionCategory("ALL")}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold border transition-colors ${
                selectedVersionCategory === "ALL"
                  ? "bg-[#102B4E] text-white border-[#102B4E]"
                  : "bg-[#F5F8FC] text-[#102B4E] border-[#102B4E]/15 hover:bg-[#EAF3FF]"
              }`}
            >
              All Versions ({overview.versions.length})
            </button>
            {categoryVersionMeta.versionedCategories.map((vc) => {
              const active = selectedVersionCategory === vc.categoryId;
              return (
                <button
                  key={vc.categoryId}
                  type="button"
                  onClick={() => setSelectedVersionCategory(vc.categoryId)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-semibold border transition-colors ${
                    active
                      ? "bg-[#087F83] text-white border-[#087F83]"
                      : "bg-[#EAF3FF]/60 text-[#102B4E] border-[#102B4E]/15 hover:bg-[#EAF3FF]"
                  }`}
                >
                  <span className="font-mono font-bold">{vc.categoryId}</span>
                  {" · "}
                  {vc.categoryName}
                  <span className={`ml-1.5 font-mono text-[10px] px-1.5 py-0.5 rounded ${active ? "bg-white/20 text-white" : "bg-white text-[#087F83]"}`}>
                    {vc.versionTags.join(", ")}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="space-y-3">
            {displayedVersions.map((v) => {
              const touchedCats = categoryVersionMeta.touchedCategoriesByVersion.get(v.id) || [];
              const catChanges = selectedVersionCategory === "ALL"
                ? v.diffJson?.categoryChanges || []
                : (v.diffJson?.categoryChanges || []).filter(
                    (c) => c.categoryId === selectedVersionCategory
                  );
              const fieldChanges = selectedVersionCategory === "ALL"
                ? v.diffJson?.fieldChanges || []
                : (v.diffJson?.fieldChanges || []).filter(
                    (f) => f.categoryId === selectedVersionCategory
                  );

              const isScoped = selectedVersionCategory !== "ALL";
              const selectedMeta = isScoped
                ? categoryVersionMeta.versionedByCatId.get(selectedVersionCategory)
                : null;
              const isCurrentForCategory = isScoped
                ? selectedMeta?.latestVersionTag === v.versionTag
                : v.status === "ACTIVE";

              return (
                <div
                  key={v.id}
                  className={`rounded-xl border p-4 ${
                    isCurrentForCategory
                      ? "border-[#119B78]/40 bg-[#119B78]/5"
                      : "border-slate-200 bg-[#F5F8FC]"
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-mono font-bold text-base text-[#102B4E]">
                        {v.versionTag}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                          isCurrentForCategory
                            ? "bg-[#119B78]/20 text-[#0a634c]"
                            : "bg-slate-200 text-slate-600"
                        }`}
                      >
                        {isScoped
                          ? isCurrentForCategory
                            ? `LATEST FOR ${selectedVersionCategory}`
                            : "HISTORICAL"
                          : v.status}
                      </span>
                      {!isScoped &&
                        touchedCats.map((cid) => (
                          <button
                            key={cid}
                            type="button"
                            onClick={() => setSelectedVersionCategory(cid)}
                            className="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-[#EAF3FF] text-[#087F83] border border-[#087F83]/20 hover:bg-[#087F83] hover:text-white transition-colors"
                          >
                            {cid}
                          </button>
                        ))}
                      <span className="text-xs text-slate-500">
                        by {v.publishedByEmail || "system"} · {formatDateTime(v.publishedAt)}
                      </span>
                    </div>

                    {isScoped ? (
                      <button
                        onClick={() => {
                          setRollbackCategoryId(selectedVersionCategory);
                          setRollbackTarget(v.versionTag);
                          setRollbackReason("");
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#087F83]/40 text-[#087F83] bg-white hover:bg-[#EAF3FF] text-xs font-semibold"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        Switch {selectedVersionCategory} to {v.versionTag}
                      </button>
                    ) : (
                      v.status !== "ACTIVE" && (
                        <button
                          onClick={() => {
                            setRollbackCategoryId(null);
                            setRollbackTarget(v.versionTag);
                            setRollbackReason("");
                          }}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#F28A35]/50 text-[#9a4e10] bg-white hover:bg-[#F28A35]/10 text-xs font-semibold"
                        >
                          <RotateCcw className="w-3.5 h-3.5" /> Rollback All to {v.versionTag}
                        </button>
                      )
                    )}
                  </div>

                  <p className="text-sm text-slate-700 mt-2">
                    {isScoped && v.versionTag === categoryVersionMeta.baselineTag
                      ? `Baseline ${v.versionTag} policy configuration for ${selectedVersionCategory} (${selectedMeta?.categoryName || selectedVersionCategory}).`
                      : v.summary}
                  </p>

                  {(catChanges.length > 0 || fieldChanges.length > 0) && (
                    <div className="mt-2.5 rounded-lg bg-white border border-slate-200/80 p-3 space-y-1.5 text-xs">
                      {catChanges.map((cc, i) => (
                        <div key={`cc-${i}`} className="text-[#102B4E]">
                          <span className="font-mono font-bold text-[#087F83]">{cc.categoryId}</span>
                          {cc.departmentChanged && (
                            <span className="ml-2">
                              Dept: {cc.departmentChanged.fromName} → <strong>{cc.departmentChanged.toName}</strong>
                            </span>
                          )}
                          {cc.slaDaysChanged && (
                            <span className="ml-2">
                              SLA: {cc.slaDaysChanged.from}d → <strong>{cc.slaDaysChanged.to}d</strong>
                            </span>
                          )}
                        </div>
                      ))}
                      {fieldChanges.map((fc, i) => (
                        <div key={`fc-${i}`} className="text-slate-700">
                          <span className="font-mono font-bold text-[#087F83]">{fc.categoryId}</span>
                          <span className="ml-2 px-1.5 py-0.5 rounded bg-slate-100 font-mono text-[10px] font-semibold">
                            {fc.changeType}
                          </span>
                          <span className="ml-1.5">
                            field <strong>{fc.fieldLabel}</strong> (<code>{fc.fieldName}</code>)
                          </span>
                        </div>
                      ))}
                    </div>
                  )}

                  {v.changeReason && (
                    <p className="text-xs text-slate-500 mt-1.5">Reason: {v.changeReason}</p>
                  )}
                  {v.migrationStatsJson && (
                    <div className="flex flex-wrap gap-3 mt-2.5 text-[11px] text-[#102B4E]/80 font-medium">
                      <span>Open Evaluated: {v.migrationStatsJson.openEvaluated ?? 0}</span>
                      <span>Reassigned: {v.migrationStatsJson.reassignedCount ?? 0}</span>
                      <span>SLA Recalculated: {v.migrationStatsJson.slaRecalculatedCount ?? 0}</span>
                      <span>Missing Info Sent: {v.migrationStatsJson.missingInfoRequestsCreated ?? 0}</span>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* AUDIT LOGS */}
      {subTab === "audit" && (
        <div className="bg-white rounded-2xl border border-[#102B4E]/10 shadow-sm overflow-hidden">
          <div className="p-4 border-b border-slate-100">
            <h2 className="text-base font-bold text-[#102B4E]">
              Immutable Policy Audit Logs (Read-Only)
            </h2>
          </div>
          <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Policy audit log table">
            <table className="w-full text-xs">
              <thead className="bg-[#EAF3FF]/60 text-[#102B4E] uppercase tracking-wider">
                <tr>
                  <th className="text-left px-4 py-3">Timestamp</th>
                  <th className="text-left px-4 py-3">Action</th>
                  <th className="text-left px-4 py-3">Version</th>
                  <th className="text-left px-4 py-3">Status</th>
                  <th className="text-left px-4 py-3">Actor</th>
                  <th className="text-left px-4 py-3">Reason / Errors</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {auditLogs.map((log) => (
                  <tr key={log.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3 whitespace-nowrap text-slate-600">
                      {formatDateTime(log.createdAt)}
                    </td>
                    <td className="px-4 py-3 font-mono font-semibold text-[#102B4E]">
                      {log.action}
                    </td>
                    <td className="px-4 py-3 font-mono">{log.versionTag || "—"}</td>
                    <td className="px-4 py-3">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                          log.status === "SUCCESS"
                            ? "bg-[#119B78]/15 text-[#0a634c]"
                            : "bg-[#F28A35]/20 text-[#9a4e10]"
                        }`}
                      >
                        {log.status}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-slate-600">
                      {log.actorEmail || "system"} ({log.actorRole})
                    </td>
                    <td className="px-4 py-3 text-slate-700 max-w-sm">
                      <div>{log.reason || "—"}</div>
                      {Array.isArray(log.validationErrorsJson) && log.validationErrorsJson.length > 0 && (
                        <div className="text-[11px] text-[#9a4e10] mt-1">
                          {log.validationErrorsJson.map((e) => e.message).join(" | ")}
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* PUBLISH CONFIRMATION MODAL */}
      {showPublishModal && preview && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-3 sm:p-4">
          <div className="bg-white rounded-2xl max-w-lg w-full max-h-[90dvh] overflow-y-auto p-4 sm:p-6 shadow-xl space-y-4">
            <h3 className="text-lg font-bold text-[#102B4E]">
              Confirm Live Policy Publication: {targetVersionTag}
            </h3>
            <p className="text-sm text-slate-600">
              This will atomically activate <strong>{targetVersionTag}</strong> without restarting the server and migrate affected open grievances using their <strong>original submission dates</strong>.
            </p>
            {preview.impact && (
              <div className="grid grid-cols-2 gap-2.5 bg-[#EAF3FF] rounded-xl p-4 text-xs text-[#102B4E]">
                <div>Open evaluated: <strong>{preview.impact.openGrievancesEvaluated}</strong></div>
                <div>Reassignments: <strong>{preview.impact.reassignments}</strong></div>
                <div>SLA recalculated: <strong>{preview.impact.slaRecalculations}</strong></div>
                <div>Newly overdue: <strong className="text-[#F28A35]">{preview.impact.newlyOverdue}</strong></div>
                <div className="col-span-2">Missing info prompts: <strong>{preview.impact.missingInfoPrompts}</strong></div>
              </div>
            )}
            <div className="flex justify-end gap-2 pt-2">
              <button
                onClick={() => setShowPublishModal(false)}
                className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700"
              >
                Cancel
              </button>
              <button
                onClick={handlePublishConfirmed}
                disabled={publishing}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#119B78] text-white text-xs font-semibold hover:bg-[#119B78]/90 disabled:opacity-60"
              >
                {publishing && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Publish {targetVersionTag} Live
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ROLLBACK CONFIRMATION MODAL */}
      {rollbackTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-3 sm:p-4">
          <div className="bg-white rounded-2xl max-w-md w-full max-h-[90dvh] overflow-y-auto p-4 sm:p-6 shadow-xl space-y-4">
            <h3 className="text-lg font-bold text-[#102B4E]">
              {rollbackCategoryId
                ? `Switch ${rollbackCategoryId} to ${rollbackTarget}?`
                : `Rollback to ${rollbackTarget}?`}
            </h3>
            <p className="text-sm text-slate-600">
              {rollbackCategoryId ? (
                <>
                  Creates a new immutable version ({overview.activeVersion.nextExpectedVersionTag}) restoring <strong>only {rollbackCategoryId}</strong> to its <strong>{rollbackTarget}</strong> rules &amp; custom fields. All other categories remain unchanged.
                </>
              ) : (
                <>
                  Creates a new immutable version ({overview.activeVersion.nextExpectedVersionTag}) restoring the configuration from <strong>{rollbackTarget}</strong>. Historical versions remain untouched.
                </>
              )}
            </p>
            <div>
              <label className="block text-xs font-semibold text-[#102B4E] mb-1">
                Rollback Reason (required)
              </label>
              <input
                type="text"
                value={rollbackReason}
                onChange={(e) => setRollbackReason(e.target.value)}
                placeholder="Reason for reverting..."
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                onClick={() => {
                  setRollbackTarget(null);
                  setRollbackCategoryId(null);
                }}
                className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700"
              >
                Cancel
              </button>
              <button
                onClick={handleRollbackConfirmed}
                disabled={rollingBack || rollbackReason.trim().length < 3}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#F28A35] text-white text-xs font-semibold disabled:opacity-50"
              >
                {rollingBack && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Confirm Rollback
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
