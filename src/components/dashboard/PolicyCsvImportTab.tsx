"use client";

import React, { useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  FolderOpen,
  Loader2,
  ShieldCheck,
  Upload,
} from "lucide-react";

interface CsvErrorItem {
  code: string;
  file: string;
  row: number;
  field: string;
  message: string;
}

interface CsvPreview {
  sourceBundleVersion: string;
  targetVersionTag: string;
  departmentsCount: number;
  departmentsAdded: number;
  categoriesCount: number;
  categoriesAdded: number;
  localRulesCount: number;
  schemaFieldsCount: number;
  hasEvidenceMode: boolean;
  hasEscalationHours: boolean;
  openEvaluated: number;
  reassignments: number;
  slaRecalculations: number;
  newlyOverdue: number;
  missingOrInvalidFieldPrompts: number;
  localRuleMatches: number;
}

interface BundleFiles {
  departmentDirectoryCsv: string;
  categoryMasterCsv: string;
  localRulesCsv: string;
  fieldsCsv: string;
}

interface FileNames {
  departmentDirectoryCsv: string;
  categoryMasterCsv: string;
  localRulesCsv: string;
  fieldsCsv: string;
}

export function PolicyCsvImportTab({
  activeVersionTag,
  onActivated,
}: {
  activeVersionTag: string;
  onActivated: () => Promise<void> | void;
}) {
  const [versionLabel, setVersionLabel] = useState("V2");
  const [files, setFiles] = useState<BundleFiles>({
    departmentDirectoryCsv: "",
    categoryMasterCsv: "",
    localRulesCsv: "",
    fieldsCsv: "",
  });
  const [fileNames, setFileNames] = useState<FileNames>({
    departmentDirectoryCsv: "",
    categoryMasterCsv: "",
    localRulesCsv: "",
    fieldsCsv: "",
  });
  const [ignoredPolicyCases, setIgnoredPolicyCases] = useState(false);
  const [busy, setBusy] = useState<"preview" | "activate" | null>(null);
  const [errors, setErrors] = useState<CsvErrorItem[]>([]);
  const [errorSummary, setErrorSummary] = useState<string | null>(null);
  const [preview, setPreview] = useState<CsvPreview | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const allLoaded =
    Boolean(files.departmentDirectoryCsv) &&
    Boolean(files.categoryMasterCsv) &&
    Boolean(files.localRulesCsv) &&
    Boolean(files.fieldsCsv);

  const handleFolderSelect = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setErrors([]);
    setErrorSummary(null);
    setPreview(null);
    setSuccessMsg(null);
    let sawPolicyCases = false;
    const nextFiles: BundleFiles = { ...files };
    const nextNames: FileNames = { ...fileNames };

    for (const file of Array.from(fileList)) {
      const lower = file.name.toLowerCase();
      if (lower === "policy_cases.csv") {
        sawPolicyCases = true;
        continue;
      }
      if (lower === "department_directory.csv") {
        nextFiles.departmentDirectoryCsv = await file.text();
        nextNames.departmentDirectoryCsv = file.name;
      } else if (lower === "grievance_category_master.csv") {
        nextFiles.categoryMasterCsv = await file.text();
        nextNames.categoryMasterCsv = file.name;
      } else if (lower === "local_rules.csv") {
        nextFiles.localRulesCsv = await file.text();
        nextNames.localRulesCsv = file.name;
      } else if (lower === "fields.csv") {
        nextFiles.fieldsCsv = await file.text();
        nextNames.fieldsCsv = file.name;
      }
    }

    const samplePath = (fileList[0] as File & { webkitRelativePath?: string })
      .webkitRelativePath;
    if (samplePath) {
      const folder = samplePath.split("/")[0]?.trim().toUpperCase();
      if (/^V[1-9]\d*$/.test(folder)) {
        setVersionLabel(folder);
      }
    }

    setIgnoredPolicyCases(sawPolicyCases);
    setFiles(nextFiles);
    setFileNames(nextNames);
  };

  const handleSingleFile = async (key: keyof BundleFiles, file: File | null) => {
    if (!file) return;
    if (file.name.toLowerCase() === "policy_cases.csv") {
      setErrorSummary(
        "policy_cases.csv is test-only fixture data and must never be imported into policies or history."
      );
      return;
    }
    const text = await file.text();
    setFiles((prev) => ({ ...prev, [key]: text }));
    setFileNames((prev) => ({ ...prev, [key]: file.name }));
    setErrors([]);
    setErrorSummary(null);
    setPreview(null);
    setSuccessMsg(null);
  };

  const runImport = async (dryRun: boolean) => {
    if (!allLoaded) {
      setErrorSummary("Please select all 4 configuration CSV files first.");
      return;
    }
    setBusy(dryRun ? "preview" : "activate");
    setErrors([]);
    setErrorSummary(null);
    setSuccessMsg(null);

    try {
      const res = await fetch("/api/policies/import-csv", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          versionLabel: versionLabel.trim().toUpperCase(),
          dryRun,
          files,
        }),
      });
      const json = (await res.json().catch(() => null)) as {
        success?: boolean;
        error?: string;
        validationErrors?: CsvErrorItem[];
        data?: {
          dryRun?: boolean;
          idempotentReplay?: boolean;
          preview?: CsvPreview;
          policyVersion?: { versionTag: string };
        };
      } | null;

      if (!res.ok || !json?.success) {
        setErrorSummary(
          json?.error ||
            `Validation failed. Active policy ${activeVersionTag} remains unchanged.`
        );
        setErrors(Array.isArray(json?.validationErrors) ? json.validationErrors : []);
        return;
      }

      if (json.data?.preview) {
        setPreview(json.data.preview);
      }

      if (!dryRun) {
        const tag =
          json.data?.policyVersion?.versionTag ||
          json.data?.preview?.targetVersionTag ||
          versionLabel;
        if (json.data?.idempotentReplay) {
          setSuccessMsg(
            `Idempotent replay: Policy ${tag} with this exact snapshot is already active — zero duplicate work orders or versions created.`
          );
        } else {
          setSuccessMsg(
            `Policy ${tag} activated live without restarting. Affected open grievances were re-evaluated using original submission dates.`
          );
        }
        await onActivated();
      }
    } catch {
      setErrorSummary("Network error while uploading CSV bundle.");
    } finally {
      setBusy(null);
    }
  };

  const slots: Array<{ key: keyof BundleFiles; label: string; hint: string }> = [
    {
      key: "departmentDirectoryCsv",
      label: "department_directory.csv",
      hint: "D001–D028 routing & mock webhooks",
    },
    {
      key: "categoryMasterCsv",
      label: "grievance_category_master.csv",
      hint: "40 / 50 / 60 categories (or swap invalid_V3/*.csv)",
    },
    {
      key: "localRulesCsv",
      label: "local_rules.csv",
      hint: "(category_id, taluka) overrides",
    },
    {
      key: "fieldsCsv",
      label: "fields.csv",
      hint: "Dynamic required intake fields & constraints",
    },
  ];

  return (
    <div className="bg-white rounded-2xl border border-[#102B4E]/10 p-4 sm:p-6 shadow-sm space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-[#102B4E]">
            Import Policy Snapshot (CSV Bundle)
          </h2>
          <p className="text-xs text-slate-600 mt-0.5">
            Activate official V2, V3, or V4 4-file snapshots atomically.{" "}
            <span className="font-semibold text-[#102B4E]">policy_cases.csv</span>{" "}
            is automatically ignored and never imported into the database or RAG history.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <label className="text-xs font-semibold text-[#102B4E]" htmlFor="csv-bundle-version">
            Snapshot:
          </label>
          <input
            id="csv-bundle-version"
            value={versionLabel}
            onChange={(e) => setVersionLabel(e.target.value.toUpperCase())}
            placeholder="V2"
            className="w-20 rounded-xl border border-slate-300 px-3 py-1.5 text-xs font-mono font-bold text-[#102B4E]"
          />
          <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#EAF3FF] border border-[#102B4E]/15 text-xs font-semibold text-[#102B4E] cursor-pointer hover:bg-[#dcebff]">
            <FolderOpen className="w-3.5 h-3.5" />
            Select Folder
            <input
              type="file"
              multiple
              webkitdirectory=""
              className="hidden"
              onChange={(e) => {
                void handleFolderSelect(e.target.files);
                e.target.value = "";
              }}
            />
          </label>
        </div>
      </div>

      {ignoredPolicyCases && (
        <div className="rounded-xl border border-[#087F83]/25 bg-[#EAF8F5] px-3 py-2 text-xs text-[#087F83] flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 shrink-0" />
          Skipped <strong>policy_cases.csv</strong> automatically (test fixture only — never imported).
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {slots.map((slot) => {
          const loaded = Boolean(files[slot.key]);
          return (
            <label
              key={slot.key}
              className={`flex items-center justify-between gap-3 rounded-xl border p-3 cursor-pointer transition-colors ${
                loaded
                  ? "border-[#119B78]/40 bg-[#EAF8F5]/60"
                  : "border-dashed border-slate-300 bg-slate-50/70 hover:bg-[#EAF3FF]/40"
              }`}
            >
              <div className="min-w-0">
                <div className="text-xs font-mono font-bold text-[#102B4E] truncate">
                  {slot.label}
                </div>
                <div className="text-[11px] text-slate-600 truncate">
                  {loaded ? `Loaded: ${fileNames[slot.key]}` : slot.hint}
                </div>
              </div>
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-slate-200 text-[11px] font-semibold text-[#102B4E] shrink-0">
                <Upload className="w-3 h-3" />
                {loaded ? "Swap" : "Choose"}
              </span>
              <input
                type="file"
                accept=".csv,text/csv"
                className="hidden"
                onChange={(e) => {
                  void handleSingleFile(slot.key, e.target.files?.[0] ?? null);
                  e.target.value = "";
                }}
              />
            </label>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center justify-end gap-2">
        <button
          type="button"
          onClick={() => void runImport(true)}
          disabled={!allLoaded || busy !== null}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-[#102B4E]/20 bg-white text-xs font-semibold text-[#102B4E] hover:bg-[#EAF3FF] disabled:opacity-50"
        >
          {busy === "preview" && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
          Validate & Preview
        </button>
        <button
          type="button"
          onClick={() => void runImport(false)}
          disabled={!allLoaded || busy !== null}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#119B78] text-white text-xs font-semibold hover:bg-[#119B78]/90 disabled:opacity-50"
        >
          {busy === "activate" && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
          Activate Policy Live
        </button>
      </div>

      {successMsg && (
        <div className="rounded-xl border border-[#119B78]/35 bg-[#EAF8F5] px-4 py-3 text-xs text-[#0a634c] flex items-start gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{successMsg}</span>
        </div>
      )}

      {errorSummary && (
        <div className="rounded-xl border border-[#F28A35]/40 bg-[#FFF4E8] px-4 py-3 space-y-2">
          <div className="flex items-start gap-2 text-xs font-bold text-[#9a4e10]">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{errorSummary}</span>
          </div>
          {errors.length > 0 && (
            <div className="max-h-56 overflow-y-auto rounded-lg bg-white border border-[#F28A35]/25 divide-y divide-slate-100">
              {errors.slice(0, 50).map((err, idx) => (
                <div key={idx} className="px-3 py-2 text-[11px] text-slate-800">
                  <span className="font-mono font-bold text-[#9a4e10]">
                    {err.file} · row {err.row} · {err.field}
                  </span>
                  : {err.message}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {preview && (
        <div className="rounded-xl border border-[#102B4E]/15 bg-[#EAF3FF]/60 p-4 space-y-3">
          <div className="text-xs font-bold text-[#102B4E]">
            Snapshot Preview: {preview.sourceBundleVersion} →{" "}
            <span className="font-mono">{preview.targetVersionTag}</span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs text-[#102B4E]">
            <div className="bg-white rounded-lg p-2.5">
              Depts: <strong>{preview.departmentsCount}</strong>{" "}
              <span className="text-[#119B78]">(+{preview.departmentsAdded})</span>
            </div>
            <div className="bg-white rounded-lg p-2.5">
              Categories: <strong>{preview.categoriesCount}</strong>{" "}
              <span className="text-[#119B78]">(+{preview.categoriesAdded})</span>
            </div>
            <div className="bg-white rounded-lg p-2.5">
              Local Rules: <strong>{preview.localRulesCount}</strong>
            </div>
            <div className="bg-white rounded-lg p-2.5">
              Schema Fields: <strong>{preview.schemaFieldsCount}</strong>
            </div>
            <div className="bg-white rounded-lg p-2.5">
              Open Checked: <strong>{preview.openEvaluated}</strong>
            </div>
            <div className="bg-white rounded-lg p-2.5">
              Reassignments: <strong>{preview.reassignments}</strong>
            </div>
            <div className="bg-white rounded-lg p-2.5">
              SLA Recalcs: <strong>{preview.slaRecalculations}</strong>
            </div>
            <div className="bg-white rounded-lg p-2.5">
              Field Prompts: <strong>{preview.missingOrInvalidFieldPrompts}</strong>
            </div>
          </div>
          <div className="flex flex-wrap gap-3 text-[11px] text-slate-600">
            <span>
              Local-rule matches on open cases: <strong>{preview.localRuleMatches}</strong>
            </span>
            <span>
              Newly overdue: <strong>{preview.newlyOverdue}</strong>
            </span>
            <span>
              evidence_mode: <strong>{preview.hasEvidenceMode ? "enabled" : "default"}</strong>
            </span>
            <span>
              escalation_hours:{" "}
              <strong>{preview.hasEscalationHours ? "enabled" : "default (24|12)"}</strong>
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
