"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Search,
  MapPin,
  Calendar,
  ArrowRight,
  ExternalLink,
  Printer,
  Clock,
  CheckCircle2,
  Activity,
  X,
  Plus,
  Image as ImageIcon,
  ShieldAlert,
  Users,
  LayoutGrid,
  List,
  Layers,
  Mic,
  MessageSquareMore,
} from "lucide-react";
import Header from "@/components/layout/Header";
import { CategoryIcon } from "@/components/ui/CategoryIcon";
import {
  PrintableReportModal,
  type PrintableReportData,
} from "@/components/ui/PrintableReport";
import { ResolutionFeedbackBar } from "@/components/ui/ResolutionFeedbackBar";
import {
  OfficerInfoRequestCard,
  extractOfficerInfoRequest,
} from "@/components/ui/OfficerInfoRequestCard";
import { VoiceLoader } from "@/components/ui/VoiceLoader";
import { useCatalog } from "@/lib/hooks/useCatalog";
import { getClientAuthUser } from "@/lib/auth/client-auth";

interface StatusUpdateItem {
  id: string;
  status: string;
  actor?: string | null;
  note: string | null;
  createdAt: string;
}

interface AuditLogItem {
  id: string;
  actor: string;
  action: string;
  reasoning: string;
  timestamp: string;
}

interface ReportRecord {
  id: string;
  trackingRef: string;
  category: string;
  subcategory: string | null;
  structuredDescription: string;
  originalText: string;
  severity: number;
  status: string;
  disputeCount?: number;
  sensitive?: boolean;
  locationText: string | null;
  durationText: string | null;
  safetyRisk: boolean;
  escalationFlag: boolean;
  emotionTags: string[];
  emotionIntensity: string | null;
  urgencyReason: string | null;
  photoUrls: string[];
  policyReason?: string | null;
  needsManualReview?: boolean;
  createdAt: string;
  statusUpdates: StatusUpdateItem[];
  auditLogs?: AuditLogItem[];
  cluster: {
    id: string;
    reportCount: number;
    status: string;
  } | null;
}

type StatusGroupFilter = "ALL" | "PENDING" | "ONGOING" | "RESOLVED";
type DateFilter = "all" | "7d" | "30d";
type ViewMode = "grid" | "list";

const PROGRESS_STEPS = [
  { key: "RECEIVED", label: "Submitted" },
  { key: "ACKNOWLEDGED", label: "Acknowledged" },
  { key: "IN_PROGRESS", label: "In Progress" },
  { key: "RESOLVED", label: "Resolved" },
];

function getStepIndex(status: string): number {
  const idx = PROGRESS_STEPS.findIndex((s) => s.key === status);
  return idx === -1 ? 0 : idx;
}

function getStatusMeta(status: string) {
  switch (status) {
    case "CLOSED":
      return {
        label: "Closed",
        group: "RESOLVED" as const,
        badge: "bg-emerald-50 text-emerald-800 border-emerald-300",
        dot: "bg-emerald-600",
        bar: "bg-emerald-600",
      };
    case "RESOLVED":
      return {
        label: "Resolved",
        group: "RESOLVED" as const,
        badge: "bg-emerald-50 text-emerald-700 border-emerald-200",
        dot: "bg-emerald-500",
        bar: "bg-emerald-500",
      };
    case "REOPENED":
      return {
        label: "Reopened",
        group: "ONGOING" as const,
        badge: "bg-purple-50 text-purple-700 border-purple-200",
        dot: "bg-purple-500",
        bar: "bg-purple-500",
      };
    case "UNDER_REVIEW":
      return {
        label: "Under Review",
        group: "ONGOING" as const,
        badge: "bg-amber-50 text-amber-800 border-amber-200",
        dot: "bg-amber-500",
        bar: "bg-amber-500",
      };
    case "IN_PROGRESS":
      return {
        label: "In Progress",
        group: "ONGOING" as const,
        badge: "bg-amber-50 text-amber-800 border-amber-200",
        dot: "bg-amber-500",
        bar: "bg-amber-500",
      };
    case "ACKNOWLEDGED":
      return {
        label: "Acknowledged",
        group: "ONGOING" as const,
        badge: "bg-blue-50 text-blue-700 border-blue-200",
        dot: "bg-blue-500",
        bar: "bg-blue-500",
      };
    default:
      return {
        label: "Submitted",
        group: "PENDING" as const,
        badge: "bg-orange-50 text-[#F97316] border-orange-200",
        dot: "bg-[#F97316]",
        bar: "bg-[#F97316]",
      };
  }
}

function getSeverityBadge(severity: number) {
  if (severity >= 5) {
    return { label: "Critical", cls: "text-red-700 bg-red-50 border-red-200" };
  }
  if (severity === 4) {
    return { label: "High", cls: "text-orange-700 bg-orange-50 border-orange-200" };
  }
  if (severity === 3) {
    return { label: "Medium", cls: "text-amber-700 bg-amber-50 border-amber-200" };
  }
  return { label: "Low", cls: "text-emerald-700 bg-emerald-50 border-emerald-200" };
}

function formatDate(dateStr: string) {
  return new Date(dateStr).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function formatDateTime(dateStr: string) {
  return new Date(dateStr).toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default function MyReportsPage() {
  const router = useRouter();
  const { getCategoryLabel, getDepartmentForCategory } = useCatalog();
  const [authChecked, setAuthChecked] = useState(false);
  const [reports, setReports] = useState<ReportRecord[]>([]);
  const [viewMode, setViewMode] = useState<ViewMode>("grid");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [trackRefInput, setTrackRefInput] = useState("");
  const [trackLookupLoading, setTrackLookupLoading] = useState(false);
  const [trackLookupError, setTrackLookupError] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusGroupFilter>("ALL");
  const [dateFilter, setDateFilter] = useState<DateFilter>("all");

  const [selectedReport, setSelectedReport] = useState<ReportRecord | null>(null);
  const [printableReport, setPrintableReport] = useState<PrintableReportData | null>(null);
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    (async () => {
      const supaUser = await getClientAuthUser();
      if (!active) return;
      if (!supaUser) {
        router.replace("/login");
        return;
      }
      if (supaUser.role === "admin") {
        router.replace("/dashboard");
        return;
      }
      setAuthChecked(true);
    })();
    return () => {
      active = false;
    };
  }, [router]);

  useEffect(() => {
    if (!authChecked) return;
    let active = true;

    async function fetchReports() {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch("/api/report");
        const data = await res.json();
        if (!active) return;
        if (!res.ok || !data.success) {
          setError(data.error || "Failed to load your reports.");
          return;
        }
        const loaded: ReportRecord[] = data.data || [];
        setReports(loaded);
        if (typeof window !== "undefined") {
          const targetId = new URLSearchParams(window.location.search).get("reportId");
          if (targetId) {
            const matched = loaded.find(
              (item) => item.id === targetId || item.trackingRef === targetId
            );
            if (matched) setSelectedReport(matched);
          }
        }
      } catch {
        if (active) setError("Unable to reach the server. Please try again.");
      } finally {
        if (active) setLoading(false);
      }
    }

    fetchReports();
    return () => {
      active = false;
    };
  }, [authChecked]);

  const lookupReportByRef = async (rawRef: string) => {
    const cleaned = rawRef.trim().toUpperCase();
    if (!cleaned) return;
    setTrackLookupError(null);

    const localMatch = reports.find(
      (r) => r.trackingRef.toUpperCase() === cleaned
    );
    if (localMatch) {
      setSelectedReport(localMatch);
      return;
    }

    setTrackLookupLoading(true);
    try {
      const res = await fetch(
        `/api/report?trackingRef=${encodeURIComponent(cleaned)}`
      );
      const json = await res.json();
      if (!res.ok || !json.success || !json.data) {
        setTrackLookupError(
          res.status === 403
            ? `Report "${cleaned}" belongs to another account.`
            : `No report found for tracking ID "${cleaned}".`
        );
        return;
      }
      setSelectedReport(json.data);
    } catch {
      setTrackLookupError("Unable to look up tracking ID right now.");
    } finally {
      setTrackLookupLoading(false);
    }
  };

  useEffect(() => {
    if (!authChecked || typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const refParam = params.get("ref");
    if (refParam && !loading) {
      setTrackRefInput(refParam);
      void lookupReportByRef(refParam);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authChecked, loading]);

  const scopedReports = reports;

  const summaryCounts = useMemo(() => {
    let pending = 0;
    let ongoing = 0;
    let resolved = 0;
    for (const r of scopedReports) {
      const grp = getStatusMeta(r.status).group;
      if (grp === "PENDING") pending += 1;
      else if (grp === "ONGOING") ongoing += 1;
      else resolved += 1;
    }
    return {
      total: scopedReports.length,
      pending,
      ongoing,
      resolved,
    };
  }, [scopedReports]);

  const filteredReports = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const now = Date.now();
    const dayMs = 24 * 60 * 60 * 1000;

    return scopedReports.filter((r) => {
      const grp = getStatusMeta(r.status).group;
      if (statusFilter !== "ALL" && grp !== statusFilter) return false;

      if (dateFilter !== "all") {
        const ageDays = (now - new Date(r.createdAt).getTime()) / dayMs;
        if (dateFilter === "7d" && ageDays > 7) return false;
        if (dateFilter === "30d" && ageDays > 30) return false;
      }

      if (q) {
        const catLabel = getCategoryLabel(r.category).toLowerCase();
        const hay = `${r.trackingRef} ${r.structuredDescription} ${r.originalText} ${r.locationText || ""} ${catLabel}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [scopedReports, searchQuery, statusFilter, dateFilter, getCategoryLabel]);

  const openPrint = (r: ReportRecord) => {
    setPrintableReport({
      trackingRef: r.trackingRef,
      category: r.category,
      subcategory: r.subcategory,
      status: r.status,
      severity: r.severity,
      locationText: r.locationText,
      durationText: r.durationText,
      structuredDescription: r.structuredDescription,
      originalText: r.originalText,
      emotionTags: r.emotionTags,
      emotionIntensity: r.emotionIntensity,
      urgencyReason: r.urgencyReason,
      safetyRisk: r.safetyRisk,
      escalationFlag: r.escalationFlag,
      createdAt: r.createdAt,
      photoUrls: r.photoUrls,
      statusUpdates: r.statusUpdates,
      clusterReportCount: r.cluster?.reportCount,
    });
  };

  if (!authChecked) {
    return (
      <div className="min-h-screen bg-[#FFFBF5] flex items-center justify-center">
        <VoiceLoader size="lg" label="Loading your reports..." />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#FFFBF5] text-[#111827] flex flex-col">
      <Header />

      <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 pt-6 sm:pt-8 pb-16 space-y-6">
        {/* Minimal Editorial Header */}
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-5 border-b border-gray-200/80">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-widest text-[#F97316] mb-1">
              Citizen Portal
            </p>
            <h1 className="font-serif text-3xl sm:text-4xl font-bold text-[#111827] tracking-tight">
              My Reports
            </h1>
            <p className="text-sm text-[#6B7280] mt-1">
              Track your submitted civic issues and municipal progress.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <Link
              href="/report"
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#F97316] hover:bg-[#EA580C] text-white text-xs font-semibold transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
              New Report
            </Link>
          </div>
        </div>

        {/* Minimal 4-Stat Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <button
            type="button"
            onClick={() => setStatusFilter("ALL")}
            className={`text-left rounded-2xl p-4 bg-white border transition-colors ${statusFilter === "ALL"
              ? "border-[#111827]"
              : "border-gray-200 hover:border-gray-300"
              }`}
          >
            <div className="flex items-center justify-between text-[#6B7280]">
              <span className="text-[11px] font-semibold uppercase tracking-wider">
                Total
              </span>
              <Layers className="w-4 h-4" />
            </div>
            <div className="text-2xl font-serif font-bold text-[#111827] mt-1 tabular-nums">
              {summaryCounts.total}
            </div>
          </button>

          <button
            type="button"
            onClick={() => setStatusFilter("PENDING")}
            className={`text-left rounded-2xl p-4 bg-white border transition-colors ${statusFilter === "PENDING"
              ? "border-[#F97316]"
              : "border-gray-200 hover:border-gray-300"
              }`}
          >
            <div className="flex items-center justify-between text-[#F97316]">
              <span className="text-[11px] font-semibold uppercase tracking-wider">
                Pending
              </span>
              <Clock className="w-4 h-4" />
            </div>
            <div className="text-2xl font-serif font-bold text-[#111827] mt-1 tabular-nums">
              {summaryCounts.pending}
            </div>
          </button>

          <button
            type="button"
            onClick={() => setStatusFilter("ONGOING")}
            className={`text-left rounded-2xl p-4 bg-white border transition-colors ${statusFilter === "ONGOING"
              ? "border-blue-600"
              : "border-gray-200 hover:border-gray-300"
              }`}
          >
            <div className="flex items-center justify-between text-blue-600">
              <span className="text-[11px] font-semibold uppercase tracking-wider">
                In Progress
              </span>
              <Activity className="w-4 h-4" />
            </div>
            <div className="text-2xl font-serif font-bold text-[#111827] mt-1 tabular-nums">
              {summaryCounts.ongoing}
            </div>
          </button>

          <button
            type="button"
            onClick={() => setStatusFilter("RESOLVED")}
            className={`text-left rounded-2xl p-4 bg-white border transition-colors ${statusFilter === "RESOLVED"
              ? "border-emerald-600"
              : "border-gray-200 hover:border-gray-300"
              }`}
          >
            <div className="flex items-center justify-between text-emerald-600">
              <span className="text-[11px] font-semibold uppercase tracking-wider">
                Resolved
              </span>
              <CheckCircle2 className="w-4 h-4" />
            </div>
            <div className="text-2xl font-serif font-bold text-[#111827] mt-1 tabular-nums">
              {summaryCounts.resolved}
            </div>
          </button>
        </div>

        {/* Minimal Search & Filter Bar */}
        <div className="bg-white rounded-2xl border border-gray-200 p-3 flex flex-col lg:flex-row gap-3 items-stretch lg:items-center justify-between">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-[#9CA3AF] absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search tracking ID, issue, or location..."
              className="w-full pl-10 pr-4 py-2 rounded-xl bg-[#FFFBF5] border border-gray-200 text-sm text-[#111827] placeholder:text-[#9CA3AF] focus:outline-none focus:border-[#F97316]"
            />
          </div>

          <div className="flex items-center gap-2 flex-wrap justify-between lg:justify-end">
            <div className="inline-flex items-center gap-1 bg-[#FFFBF5] border border-gray-200 rounded-xl p-1">
              {(
                [
                  { id: "ALL", label: "All" },
                  { id: "PENDING", label: "Pending" },
                  { id: "ONGOING", label: "Ongoing" },
                  { id: "RESOLVED", label: "Resolved" },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setStatusFilter(tab.id)}
                  className={`px-3 py-1 rounded-lg text-xs font-semibold transition-colors ${statusFilter === tab.id
                    ? "bg-[#111827] text-white"
                    : "text-[#6B7280] hover:text-[#111827]"
                    }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <select
              value={dateFilter}
              onChange={(e) => setDateFilter(e.target.value as DateFilter)}
              aria-label="Filter by date"
              className="px-3 py-2 rounded-xl bg-[#FFFBF5] border border-gray-200 text-xs font-semibold text-[#111827] focus:outline-none focus:border-[#F97316]"
            >
              <option value="all">All Dates</option>
              <option value="7d">Last 7 Days</option>
              <option value="30d">Last 30 Days</option>
            </select>

            <div className="inline-flex items-center bg-[#FFFBF5] border border-gray-200 rounded-xl p-1">
              <button
                type="button"
                onClick={() => setViewMode("grid")}
                aria-label="Grid view"
                className={`p-1.5 rounded-lg transition-colors ${viewMode === "grid"
                  ? "bg-white text-[#111827] border border-gray-200"
                  : "text-[#9CA3AF] hover:text-[#111827]"
                  }`}
              >
                <LayoutGrid className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setViewMode("list")}
                aria-label="List view"
                className={`p-1.5 rounded-lg transition-colors ${viewMode === "list"
                  ? "bg-white text-[#111827] border border-gray-200"
                  : "text-[#9CA3AF] hover:text-[#111827]"
                  }`}
              >
                <List className="w-4 h-4" />
              </button>
            </div>

            {(searchQuery || statusFilter !== "ALL" || dateFilter !== "all") && (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery("");
                  setStatusFilter("ALL");
                  setDateFilter("all");
                }}
                className="px-2.5 py-2 text-xs font-semibold text-[#F97316] hover:underline"
              >
                Reset
              </button>
            )}
          </div>
        </div>

        {/* Reports Grid / List / States */}
        {loading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {[1, 2, 3, 4].map((i) => (
              <div
                key={i}
                className="bg-white rounded-2xl border border-gray-200 p-5 space-y-3 animate-pulse"
              >
                <div className="flex justify-between">
                  <div className="h-5 w-24 bg-gray-100 rounded" />
                  <div className="h-5 w-20 bg-gray-100 rounded-full" />
                </div>
                <div className="h-4 w-3/4 bg-gray-100 rounded" />
                <div className="h-1.5 w-full bg-gray-100 rounded-full" />
              </div>
            ))}
          </div>
        ) : error ? (
          <div className="bg-white rounded-2xl border border-red-200 p-8 text-center">
            <p className="text-sm font-semibold text-red-700">{error}</p>
          </div>
        ) : scopedReports.length === 0 ? (
          <div className="bg-white rounded-2xl border border-gray-200 p-10 sm:p-14 text-center space-y-4">
            <div className="w-12 h-12 rounded-xl bg-orange-50 border border-orange-100 text-[#F97316] flex items-center justify-center mx-auto">
              <Mic className="w-5 h-5" />
            </div>
            <div className="space-y-1.5 max-w-md mx-auto">
              <h2 className="font-serif text-2xl font-bold text-[#111827]">
                No reports submitted yet
              </h2>
              <p className="text-sm text-[#6B7280] leading-relaxed">
                Speak or type an issue in your preferred language. Submitted reports and status updates will appear here.
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
              <Link
                href="/report"
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-[#111827] hover:bg-black text-white text-xs font-semibold transition-colors"
              >
                Start Voice Report
                <ArrowRight className="w-3.5 h-3.5 text-[#F97316]" />
              </Link>
            </div>
          </div>
        ) : filteredReports.length === 0 ? (
          <div className="bg-white rounded-2xl border border-gray-200 p-10 text-center space-y-3">
            <p className="text-sm font-semibold text-[#111827]">
              No reports match your current filters.
            </p>
            <button
              type="button"
              onClick={() => {
                setSearchQuery("");
                setStatusFilter("ALL");
                setDateFilter("all");
              }}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-orange-50 text-[#F97316] text-xs font-semibold hover:bg-orange-100 transition-colors"
            >
              Reset Filters
            </button>
          </div>
        ) : (
          <div
            className={
              viewMode === "grid"
                ? "grid grid-cols-1 md:grid-cols-2 gap-4"
                : "space-y-3"
            }
          >
            {filteredReports.map((r) => {
              const statusMeta = getStatusMeta(r.status);
              const sevBadge = getSeverityBadge(r.severity);
              const stepIdx = getStepIndex(r.status);
              const title = r.structuredDescription || r.originalText;
              const dept = getDepartmentForCategory(r.category);
              const infoRequest = extractOfficerInfoRequest(r);

              return (
                <article
                  key={r.id}
                  onClick={() => setSelectedReport(r)}
                  className="group bg-white rounded-2xl border border-gray-200 hover:border-[#F97316] p-5 transition-colors cursor-pointer flex flex-col justify-between"
                >
                  <div className="space-y-3">
                    {/* Top Row */}
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-9 h-9 rounded-xl bg-orange-50 border border-orange-100 flex items-center justify-center shrink-0">
                          <CategoryIcon
                            category={r.category}
                            className="w-4 h-4 text-[#F97316]"
                          />
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-mono text-[11px] font-bold text-[#111827] bg-[#FFFBF5] border border-gray-200 px-2 py-0.5 rounded">
                              {r.trackingRef}
                            </span>
                            <span
                              className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${sevBadge.cls}`}
                            >
                              {sevBadge.label}
                            </span>
                          </div>
                          <div className="text-xs text-[#6B7280] mt-0.5 truncate">
                            {getCategoryLabel(r.category)} • {dept}
                          </div>
                        </div>
                      </div>

                      <div className="shrink-0 flex flex-col items-end gap-1">
                        <span
                          className={`inline-flex items-center gap-1.5 text-xs font-semibold px-2.5 py-1 rounded-full border ${statusMeta.badge}`}
                        >
                          <span
                            className={`w-1.5 h-1.5 rounded-full ${statusMeta.dot}`}
                          />
                          {statusMeta.label}
                        </span>
                        {infoRequest?.awaitingReply && (
                          <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 border border-amber-300">
                            <MessageSquareMore className="w-3 h-3" />
                            Info Requested
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Issue Title */}
                    <h3 className="text-sm font-semibold text-[#111827] line-clamp-2 leading-snug group-hover:text-[#F97316] transition-colors">
                      {title}
                    </h3>

                    {infoRequest?.awaitingReply && (
                      <div className="rounded-xl bg-amber-50/90 border border-amber-200 px-3 py-2 space-y-0.5">
                        <div className="flex items-center justify-between gap-2 text-[10px] font-bold uppercase tracking-wider text-amber-900">
                          <span className="inline-flex items-center gap-1">
                            <MessageSquareMore className="w-3 h-3" />
                            Officer Question
                          </span>
                          <span className="text-amber-700 normal-case font-semibold">
                            Tap to reply
                          </span>
                        </div>
                        <p className="text-xs text-amber-950 line-clamp-2 leading-snug">
                          {infoRequest.question}
                        </p>
                      </div>
                    )}

                    {/* Thin 4-Step Progress Bar */}
                    <div className="space-y-1">
                      <div className="grid grid-cols-4 gap-1">
                        {PROGRESS_STEPS.map((st, idx) => (
                          <div
                            key={st.key}
                            className={`h-1 rounded-full ${idx <= stepIdx ? statusMeta.bar : "bg-gray-100"
                              }`}
                          />
                        ))}
                      </div>
                      <div className="flex items-center justify-between text-[10px] text-[#9CA3AF]">
                        <span>{PROGRESS_STEPS[stepIdx]?.label}</span>
                        <span>
                          {stepIdx + 1}/{PROGRESS_STEPS.length}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Footer */}
                  <div className="mt-4 pt-3 border-t border-gray-100 flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-3 flex-wrap text-xs text-[#6B7280]">
                      <span className="inline-flex items-center gap-1">
                        <Calendar className="w-3.5 h-3.5 text-[#9CA3AF]" />
                        {formatDate(r.createdAt)}
                      </span>
                      {r.locationText && (
                        <span className="inline-flex items-center gap-1 truncate max-w-[170px]">
                          <MapPin className="w-3.5 h-3.5 text-[#F97316] shrink-0" />
                          {r.locationText}
                        </span>
                      )}
                      {r.photoUrls.length > 0 && (
                        <span className="inline-flex items-center gap-1">
                          <ImageIcon className="w-3.5 h-3.5 text-[#9CA3AF]" />
                          {r.photoUrls.length}
                        </span>
                      )}
                      {r.cluster && r.cluster.reportCount > 1 && (
                        <span className="inline-flex items-center gap-1 text-[#F97316] font-medium">
                          <Users className="w-3.5 h-3.5" />
                          {r.cluster.reportCount}
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-2 ml-auto">
                      {r.status === "RESOLVED" && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedReport(r);
                          }}
                          className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 px-2.5 py-1 rounded-full border border-emerald-200 transition-colors"
                        >
                          Confirm / Dispute
                        </button>
                      )}
                      {r.safetyRisk && (
                        <span
                          title="Public Safety Risk (AI-generated, unverified)"
                          className="p-1 rounded-full bg-red-50 text-red-600"
                        >
                          <ShieldAlert className="w-3.5 h-3.5" />
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedReport(r);
                        }}
                        className="inline-flex items-center gap-1 text-xs font-semibold text-[#111827] hover:text-[#F97316] px-2.5 py-1 rounded-full border border-gray-200 hover:border-orange-200 transition-colors"
                      >
                        Track
                        <ArrowRight className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </main>

      {/* Centered Report Detail Card Popup */}
      {selectedReport && (
        <div
          className="fixed inset-0 z-50 bg-black/40 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-6"
          onClick={() => setSelectedReport(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            className="w-full max-w-2xl max-h-[90vh] bg-white rounded-3xl shadow-2xl border border-orange-100 border-t-4 border-t-[#F97316] flex flex-col overflow-hidden animate-fade-slide"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Subtle Editorial Header */}
            <div className="relative p-6 border-b border-orange-100/80 bg-gradient-to-br from-[#FFFBF5] via-white to-orange-50/40 space-y-4 shrink-0 overflow-hidden">
              <div className="relative z-10 flex items-start justify-between gap-3">
                <div className="flex items-start gap-3.5">
                  <div className="w-10 h-10 rounded-2xl bg-white border border-orange-100 shadow-2xs flex items-center justify-center shrink-0 mt-0.5">
                    <CategoryIcon category={selectedReport.category} className="w-5 h-5 text-[#F97316]" />
                  </div>
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-mono text-xs font-bold bg-white text-[#111827] border border-orange-200/70 px-2.5 py-0.5 rounded-lg">
                        {selectedReport.trackingRef}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1.5 text-xs font-semibold px-2.5 py-0.5 rounded-full border ${getStatusMeta(selectedReport.status).badge
                          }`}
                      >
                        {getStatusMeta(selectedReport.status).label}
                      </span>
                    </div>
                    <h2 className="font-serif text-xl font-bold text-[#111827] pt-0.5">
                      {getCategoryLabel(selectedReport.category)}
                    </h2>
                    <p className="text-xs text-[#6B7280]">
                      {getDepartmentForCategory(selectedReport.category)}{" "}
                      • Submitted {formatDateTime(selectedReport.createdAt)}
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setSelectedReport(null)}
                  className="p-2 rounded-full hover:bg-gray-100 text-[#6B7280] transition-colors"
                  aria-label="Close report details"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* 4-Stage Stepper */}
              <div className="grid grid-cols-4 gap-2 pt-1">
                {PROGRESS_STEPS.map((st, idx) => {
                  const active = idx <= getStepIndex(selectedReport.status);
                  return (
                    <div key={st.key} className="space-y-1">
                      <div
                        className={`h-1 rounded-full ${active ? "bg-[#F97316]" : "bg-gray-100"
                          }`}
                      />
                      <span
                        className={`block text-[10px] font-medium ${active ? "text-[#111827]" : "text-[#9CA3AF]"
                          }`}
                      >
                        {st.label}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Drawer Body */}
            <div className="flex-1 p-6 space-y-5 overflow-y-auto">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                <div className="rounded-2xl bg-[#FFFBF5] border border-orange-100 p-4 space-y-1.5">
                  <span className="text-[10px] font-mono font-bold uppercase tracking-wider text-[#F97316]">
                    Official Summary
                  </span>
                  <p className="text-sm text-[#111827] leading-relaxed">
                    {selectedReport.structuredDescription}
                  </p>
                </div>

                <div className="rounded-2xl bg-gray-50/80 border border-gray-200/80 p-4 space-y-1.5">
                  <span className="text-[10px] font-mono font-bold uppercase tracking-wider text-[#6B7280]">
                    Your Original Voice
                  </span>
                  <p className="text-sm text-[#374151] italic leading-relaxed">
                    &ldquo;{selectedReport.originalText}&rdquo;
                  </p>
                </div>
              </div>

              <div className="rounded-xl border border-gray-200 p-4 flex items-start gap-3">
                <MapPin className="w-4 h-4 text-[#F97316] shrink-0 mt-0.5" />
                <div className="text-sm">
                  <div className="font-semibold text-[#111827]">Location</div>
                  <div className="text-[#4B5563]">
                    {selectedReport.locationText || "Location not specified"}
                  </div>
                </div>
              </div>

              {selectedReport.photoUrls.length > 0 && (
                <div className="space-y-2">
                  <div className="text-xs font-bold uppercase tracking-wider text-[#6B7280]">
                    Evidence ({selectedReport.photoUrls.length})
                  </div>
                  <div className="grid grid-cols-2 gap-2.5">
                    {selectedReport.photoUrls.map((url, idx) => (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => setLightboxUrl(url)}
                        className="group relative rounded-xl overflow-hidden border border-gray-200 bg-gray-50 cursor-zoom-in"
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={url}
                          alt={`Evidence ${idx + 1}`}
                          className="w-full h-32 object-cover group-hover:scale-105 transition-transform duration-200"
                        />
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <OfficerInfoRequestCard
                key={selectedReport.id}
                report={selectedReport}
                onReplied={({ statusUpdate, auditLog, policyReason }) => {
                  setSelectedReport((prev) =>
                    prev
                      ? {
                          ...prev,
                          policyReason,
                          statusUpdates: [statusUpdate, ...prev.statusUpdates],
                          auditLogs: [auditLog, ...(prev.auditLogs ?? [])],
                        }
                      : null
                  );
                  setReports((prev) =>
                    prev.map((item) =>
                      item.id === selectedReport.id
                        ? {
                            ...item,
                            policyReason,
                            statusUpdates: [statusUpdate, ...item.statusUpdates],
                            auditLogs: [auditLog, ...(item.auditLogs ?? [])],
                          }
                        : item
                    )
                  );
                  if (typeof window !== "undefined") {
                    window.dispatchEvent(new Event("civitas:reports-updated"));
                  }
                }}
              />

              <ResolutionFeedbackBar
                reportIdOrRef={selectedReport.id}
                status={selectedReport.status}
                disputeCount={selectedReport.disputeCount ?? 0}
                sensitive={Boolean(selectedReport.sensitive)}
                compact
                onUpdated={(res) => {
                  const nextUpdate = {
                    id: `local-${Date.now()}`,
                    status: res.status,
                    note: res.note ?? null,
                    createdAt: new Date().toISOString(),
                  };
                  setSelectedReport((prev) =>
                    prev
                      ? {
                          ...prev,
                          status: res.status,
                          disputeCount: res.disputeCount ?? prev.disputeCount,
                          statusUpdates: [nextUpdate, ...prev.statusUpdates],
                        }
                      : null
                  );
                  setReports((prev) =>
                    prev.map((item) =>
                      item.id === selectedReport.id
                        ? {
                            ...item,
                            status: res.status,
                            disputeCount: res.disputeCount ?? item.disputeCount,
                            statusUpdates: [nextUpdate, ...item.statusUpdates],
                          }
                        : item
                    )
                  );
                }}
              />

              <div className="space-y-3">
                <div className="text-xs font-bold uppercase tracking-wider text-[#6B7280]">
                  Activity Timeline
                </div>
                {selectedReport.statusUpdates.length === 0 ? (
                  <p className="text-xs text-[#6B7280]">
                    Report received and queued for municipal review.
                  </p>
                ) : (
                  <div className="space-y-3 border-l-2 border-gray-200 pl-4 ml-1">
                    {selectedReport.statusUpdates.map((upd) => (
                      <div key={upd.id} className="relative">
                        <span className="w-2 h-2 rounded-full bg-[#F97316] absolute -left-[21px] top-1.5 ring-4 ring-white" />
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="text-xs font-bold text-[#111827]">
                              {getStatusMeta(upd.status).label}
                            </span>
                            {upd.actor === "HUMAN_OFFICER" && (
                              <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200">
                                Officer
                              </span>
                            )}
                            {upd.actor === "CITIZEN" && (
                              <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200">
                                You
                              </span>
                            )}
                          </div>
                          <span className="text-[11px] text-[#6B7280]">
                            {formatDateTime(upd.createdAt)}
                          </span>
                        </div>
                        {upd.note && (
                          <p className="text-xs text-[#4B5563] mt-0.5">
                            {upd.note}
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Bottom Action Bar */}
            <div className="p-4 border-t border-gray-200 bg-[#FFFBF5] flex flex-wrap justify-end gap-2.5 shrink-0">
              <button
                type="button"
                onClick={() => openPrint(selectedReport)}
                className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-full bg-white border border-gray-200 hover:border-gray-300 text-[#111827] text-xs font-semibold transition-colors"
              >
                <Printer className="w-3.5 h-3.5" />
                Print Report
              </button>
            </div>
          </div>
        </div>
      )}

      {printableReport && (
        <PrintableReportModal
          report={printableReport}
          onClose={() => setPrintableReport(null)}
        />
      )}

      {lightboxUrl && (
        <div
          className="fixed inset-0 z-[60] bg-black/80 flex items-center justify-center p-4"
          onClick={() => setLightboxUrl(null)}
        >
          <div className="relative max-w-3xl max-h-[85vh]" onClick={(e) => e.stopPropagation()}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={lightboxUrl}
              alt="Enlarged evidence"
              className="max-w-full max-h-[85vh] rounded-2xl shadow-2xl object-contain"
            />
            <button
              type="button"
              onClick={() => setLightboxUrl(null)}
              className="absolute -top-3 -right-3 w-8 h-8 rounded-full bg-white text-gray-900 font-bold shadow-lg flex items-center justify-center"
              aria-label="Close photo preview"
            >
              ✕
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
