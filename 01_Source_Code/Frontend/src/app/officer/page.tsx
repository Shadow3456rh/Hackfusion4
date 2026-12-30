"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  Bell,
  CheckCircle2,
  ClipboardList,
  Clock,
  ExternalLink,
  Loader2,
  LogOut,
  MapPin,
  MessageSquareMore,
  RefreshCw,
  Search,
  Send,
  Upload,
  User,
  X,
  AlertTriangle,
  GitBranch,
} from "lucide-react";
import { CivitasLogo } from "@/components/ui/CivitasLogo";
import { CategoryIcon } from "@/components/ui/CategoryIcon";
import { SignOutConfirmModal } from "@/components/ui/SignOutConfirmModal";
import { StatusNoteContent } from "@/components/ui/StatusNoteContent";
import {
  getClientAuthUser,
  signOutSupabase,
  type ClientAuthUser,
} from "@/lib/auth/client-auth";
import { isAdminRole, isOfficerRole } from "@/lib/auth/roles";

type OfficerTab = "assigned" | "notifications" | "profile";

interface WorkOrderDep {
  dependsOnWorkOrder: {
    id: string;
    title: string;
    status: string;
    departmentId: string;
  };
}

interface WorkOrderItem {
  id: string;
  title: string;
  description: string;
  departmentId: string;
  status: string;
  required: boolean;
  deadlineAt: string | null;
  progressNote: string | null;
  dependencies: WorkOrderDep[];
}

interface StatusUpdateItem {
  id: string;
  status: string;
  actor: string;
  note: string | null;
  createdAt: string;
}

interface AssignedReport {
  id: string;
  trackingRef: string;
  category: string;
  subcategory: string | null;
  structuredDescription: string;
  originalText: string;
  locationText: string | null;
  lat: number | null;
  lng: number | null;
  severity: number;
  status: string;
  departmentId: string | null;
  departmentName: string | null;
  evidenceMode?: string;
  escalationHours?: string;
  slaDueAt: string | null;
  assignmentDeadline: string | null;
  assignmentRemarks: string | null;
  photoUrls: string[];
  createdAt: string;
  workOrders: WorkOrderItem[];
  statusUpdates: StatusUpdateItem[];
}

interface NotificationItem {
  id: string;
  trackingRef: string;
  subject: string | null;
  body: string;
  status: string;
  createdAt: string;
}

interface OfficerMeta {
  id: string;
  fullName: string | null;
  email: string | null;
  departmentId: string | null;
  jurisdiction: string | null;
  escalationRank: number;
}

function toStringArray(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw.filter((v): v is string => typeof v === "string");
  }
  if (typeof raw === "string" && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed)
        ? parsed.filter((v): v is string => typeof v === "string")
        : [];
    } catch {
      return [];
    }
  }
  return [];
}

function getStatusBadge(status: string) {
  switch (status) {
    case "RESOLVED":
    case "CLOSED":
      return "bg-[#119B78]/10 text-[#119B78] border-[#119B78]/25";
    case "IN_PROGRESS":
      return "bg-[#087F83]/10 text-[#087F83] border-[#087F83]/25";
    case "UNDER_REVIEW":
      return "bg-[#F28A35]/15 text-[#9A4E10] border-[#F28A35]/30";
    case "REOPENED":
      return "bg-red-50 text-red-700 border-red-200";
    default:
      return "bg-[#EAF3FF] text-[#102B4E] border-[#102B4E]/15";
  }
}

function getPriorityLabel(severity: number) {
  if (severity >= 5) return { label: "Critical", cls: "bg-red-50 text-red-700 border-red-200" };
  if (severity === 4) return { label: "High", cls: "bg-[#F28A35]/15 text-[#9A4E10] border-[#F28A35]/30" };
  if (severity === 3) return { label: "Medium", cls: "bg-amber-50 text-amber-800 border-amber-200" };
  return { label: "Low", cls: "bg-emerald-50 text-emerald-700 border-emerald-200" };
}

export default function OfficerPortalPage() {
  const router = useRouter();
  const [authUser, setAuthUser] = useState<ClientAuthUser | null>(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [tab, setTab] = useState<OfficerTab>("assigned");

  const [reports, setReports] = useState<AssignedReport[]>([]);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [officerMeta, setOfficerMeta] = useState<OfficerMeta | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [priorityFilter, setPriorityFilter] = useState("ALL");

  const [selected, setSelected] = useState<AssignedReport | null>(null);
  const [actionType, setActionType] = useState<"UPDATE_PROGRESS" | "REQUEST_INFO" | "SUBMIT_COMPLETION">("UPDATE_PROGRESS");
  const [nextStatus, setNextStatus] = useState<"ACKNOWLEDGED" | "IN_PROGRESS" | "UNDER_REVIEW">("IN_PROGRESS");
  const [remarks, setRemarks] = useState("");
  const [evidenceUrl, setEvidenceUrl] = useState("");
  const [captureLat, setCaptureLat] = useState("");
  const [captureLng, setCaptureLng] = useState("");
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [modalFeedback, setModalFeedback] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [showSignOut, setShowSignOut] = useState(false);

  useEffect(() => {
    let active = true;
    (async () => {
      const user = await getClientAuthUser();
      if (!active) return;
      if (!user) {
        router.replace("/login");
        return;
      }
      if (isAdminRole(user.role)) {
        router.replace("/dashboard");
        return;
      }
      if (!isOfficerRole(user.role)) {
        router.replace("/");
        return;
      }
      setAuthUser(user);
      setAuthChecked(true);
    })();
    return () => {
      active = false;
    };
  }, [router]);

  const loadAssigned = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/officer/assigned", { cache: "no-store" });
      const json = await res.json();
      if (!res.ok || !json.success) {
        setError(json.error || "Unable to load assigned reports.");
        return;
      }
      const nextReports: AssignedReport[] = (json.data.reports || []).map(
        (r: AssignedReport) => ({
          ...r,
          photoUrls: toStringArray(r.photoUrls),
          workOrders: Array.isArray(r.workOrders) ? r.workOrders : [],
          statusUpdates: Array.isArray(r.statusUpdates) ? r.statusUpdates : [],
        })
      );
      setReports(nextReports);
      setNotifications(json.data.notifications || []);
      setOfficerMeta(json.data.officer || null);
      if (selected) {
        const refreshed = nextReports.find((r) => r.id === selected.id);
        if (refreshed) setSelected(refreshed);
        else setSelected(null); // Revoked assignment immediately closes detail view
      }
    } catch {
      setError("Network error while loading your assignments.");
    } finally {
      setLoading(false);
    }
  }, [selected]);

  useEffect(() => {
    if (authChecked) {
      void loadAssigned();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authChecked]);

  const filteredReports = useMemo(() => {
    const q = search.trim().toLowerCase();
    return reports.filter((r) => {
      if (statusFilter !== "ALL" && r.status !== statusFilter) return false;
      if (priorityFilter !== "ALL") {
        if (priorityFilter === "CRITICAL" && r.severity < 5) return false;
        if (priorityFilter === "HIGH" && r.severity !== 4) return false;
        if (priorityFilter === "MEDIUM" && r.severity !== 3) return false;
        if (priorityFilter === "LOW" && r.severity > 2) return false;
      }
      if (q) {
        const hay = `${r.trackingRef} ${r.category} ${r.structuredDescription} ${r.locationText || ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [reports, search, statusFilter, priorityFilter]);

  const handleUploadEvidence = async (file: File) => {
    setUploadingPhoto(true);
    setModalFeedback(null);
    try {
      let uploadedUrl: string | null = null;
      let lastError = "Upload failed.";

      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const form = new FormData();
          form.append("file", file);
          const res = await fetch("/api/upload", { method: "POST", body: form });
          const rawText = await res.text();
          let json: { success?: boolean; error?: string; url?: string; data?: { url?: string } } | null = null;
          try {
            json = JSON.parse(rawText);
          } catch {
            json = null;
          }
          const url = json?.data?.url || json?.url;
          if (res.ok && json?.success && url) {
            uploadedUrl = url;
            break;
          }
          lastError =
            json?.error ||
            (res.status === 504 ? "Photo upload timed out. Please try again." : "Upload failed.");
          const isTransient = res.status === 502 || res.status === 503 || res.status === 504 || !json;
          if (!isTransient || attempt === 1) break;
        } catch {
          lastError = "Could not upload evidence photo.";
          if (attempt === 1) break;
        }
        await new Promise((resolve) => setTimeout(resolve, 250));
      }

      if (!uploadedUrl) {
        setEvidenceUrl("");
        setModalFeedback({ type: "err", text: lastError });
        return;
      }
      setEvidenceUrl(uploadedUrl);
      setModalFeedback({ type: "ok", text: "Photo uploaded. Add remarks and submit update." });
    } catch {
      setModalFeedback({ type: "err", text: "Could not upload evidence photo." });
    } finally {
      setUploadingPhoto(false);
    }
  };

  const handleSubmitUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selected) return;
    setSubmitting(true);
    setModalFeedback(null);
    try {
      // For completion with photo evidence, also submit to RepairVerification pipeline when available
      if (actionType === "SUBMIT_COMPLETION" && evidenceUrl) {
        await fetch("/api/repair-verifications", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            reportId: selected.id,
            workOrderId: selected.workOrders[0]?.id ?? null,
            afterPhotoUrl: evidenceUrl,
            repairRemarks: remarks,
            captureLat: captureLat ? Number(captureLat) : null,
            captureLng: captureLng ? Number(captureLng) : null,
          }),
        }).catch(() => {});
      }

      const res = await fetch("/api/officer/assigned", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          reportId: selected.id,
          action: actionType,
          status: actionType === "UPDATE_PROGRESS" ? nextStatus : undefined,
          remarks,
          evidenceUrl: evidenceUrl || null,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        setModalFeedback({ type: "err", text: json.error || "Failed to update report." });
        return;
      }
      setModalFeedback({
        type: "ok",
        text:
          actionType === "SUBMIT_COMPLETION"
            ? "Submitted for verification. An Admin will review your repair evidence."
            : actionType === "REQUEST_INFO"
              ? "Clarification request sent to citizen."
              : "Progress update saved.",
      });
      setRemarks("");
      setEvidenceUrl("");
      await loadAssigned();
    } catch {
      setModalFeedback({ type: "err", text: "Network error while saving update." });
    } finally {
      setSubmitting(false);
    }
  };

  if (!authChecked) {
    return (
      <div className="min-h-screen bg-[#F5F8FC] flex items-center justify-center">
        <Loader2 className="w-6 h-6 animate-spin text-[#087F83]" />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#F5F8FC] text-[#102B4E]">
      {/* Simple citizen-styled top navigation (NO admin sidebar, NO KPIs, NO charts) */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur border-b border-gray-200">
        <div className="max-w-5xl mx-auto px-3 sm:px-6 h-16 flex items-center justify-between gap-2 sm:gap-4">
          <Link href="/officer" className="flex items-center gap-2 sm:gap-2.5 shrink-0 min-w-0">
            <CivitasLogo size="sm" />
            <div className="leading-tight min-w-0">
              <div className="font-heading font-bold text-sm sm:text-base text-[#102B4E] truncate">Civitas Lens</div>
              <div className="hidden min-[380px]:block text-[10px] sm:text-[11px] font-medium text-[#087F83]">Field Officer Portal</div>
            </div>
          </Link>

          <nav className="flex items-center gap-1 sm:gap-2">
            {(
              [
                { id: "assigned", label: "Assigned Reports", icon: ClipboardList },
                { id: "notifications", label: "Notifications", icon: Bell },
                { id: "profile", label: "Profile", icon: User },
              ] as const
            ).map((item) => {
              const Icon = item.icon;
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  className={`inline-flex items-center justify-center gap-1.5 min-w-[40px] min-h-[40px] sm:min-w-0 sm:min-h-0 px-2.5 sm:px-3 py-2 rounded-full text-xs sm:text-sm font-semibold transition-colors ${
                    active
                      ? "bg-[#102B4E] text-white"
                      : "text-gray-600 hover:bg-[#EAF3FF] hover:text-[#102B4E]"
                  }`}
                >
                  <Icon className="w-4 h-4" />
                  <span className="hidden sm:inline">{item.label}</span>
                  {item.id === "notifications" && notifications.length > 0 && (
                    <span className="ml-0.5 px-1.5 py-0.2 rounded-full bg-[#F28A35] text-white text-[10px]">
                      {notifications.length}
                    </span>
                  )}
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => setShowSignOut(true)}
              aria-label="Sign out"
              className="ml-1 p-2 rounded-full text-gray-500 hover:text-red-600 hover:bg-red-50"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </nav>
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
        {tab === "assigned" && (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h1 className="font-heading text-2xl sm:text-3xl font-bold text-[#102B4E]">
                  Assigned Reports
                </h1>
                <p className="text-sm text-gray-600 mt-0.5">
                  Showing only civic grievances and work orders actively assigned to your account.
                </p>
              </div>
              <button
                type="button"
                onClick={() => void loadAssigned()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-white border border-gray-200 text-sm font-medium text-[#102B4E] hover:bg-[#EAF3FF]"
              >
                <RefreshCw className="w-4 h-4" />
                Refresh
              </button>
            </div>

            {/* Clean search + filters */}
            <div className="bg-white rounded-2xl border border-gray-200/80 p-3 sm:p-4 flex flex-col sm:flex-row gap-3">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search tracking ID, category, location..."
                  className="w-full pl-9 pr-3 py-2 rounded-xl border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:ring-[#087F83]/30"
                />
              </div>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="rounded-xl border border-gray-200 px-3 py-2 text-sm bg-white"
              >
                <option value="ALL">All Statuses</option>
                <option value="ACKNOWLEDGED">Acknowledged</option>
                <option value="IN_PROGRESS">In Progress</option>
                <option value="UNDER_REVIEW">Awaiting Verification</option>
                <option value="REOPENED">Reopened</option>
                <option value="RESOLVED">Resolved</option>
              </select>
              <select
                value={priorityFilter}
                onChange={(e) => setPriorityFilter(e.target.value)}
                className="rounded-xl border border-gray-200 px-3 py-2 text-sm bg-white"
              >
                <option value="ALL">All Priorities</option>
                <option value="CRITICAL">Critical</option>
                <option value="HIGH">High</option>
                <option value="MEDIUM">Medium</option>
                <option value="LOW">Low</option>
              </select>
            </div>

            {error && (
              <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                {error}
              </div>
            )}

            {loading ? (
              <div className="bg-white rounded-2xl border border-gray-200 p-12 flex items-center justify-center gap-2 text-sm text-gray-500">
                <Loader2 className="w-5 h-5 animate-spin text-[#087F83]" />
                Loading assigned reports...
              </div>
            ) : filteredReports.length === 0 ? (
              <div className="bg-white rounded-2xl border border-gray-200 p-10 text-center space-y-2">
                <ClipboardList className="w-8 h-8 text-[#087F83]/60 mx-auto" />
                <p className="font-semibold text-[#102B4E]">No assigned reports found</p>
                <p className="text-xs text-gray-500">
                  Reports assigned to you by an Admin will appear here automatically.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {filteredReports.map((r) => {
                  const priority = getPriorityLabel(r.severity);
                  const deadline = r.assignmentDeadline || r.slaDueAt;
                  return (
                    <article
                      key={r.id}
                      onClick={() => {
                        setSelected(r);
                        setModalFeedback(null);
                      }}
                      className="bg-white rounded-2xl border border-gray-200/80 hover:border-[#087F83]/50 p-5 space-y-3 cursor-pointer transition-all shadow-sm hover:shadow-md"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2.5">
                          <div className="w-9 h-9 rounded-xl bg-[#EAF3FF] flex items-center justify-center">
                            <CategoryIcon category={r.category} className="w-4 h-4 text-[#102B4E]" />
                          </div>
                          <div>
                            <div className="font-mono text-xs font-bold text-[#102B4E]">
                              {r.trackingRef}
                            </div>
                            <div className="text-xs text-gray-500">{r.departmentName || r.departmentId || "Unassigned Dept"}</div>
                          </div>
                        </div>
                        <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${getStatusBadge(r.status)}`}>
                          {r.status.replace(/_/g, " ")}
                        </span>
                      </div>

                      <p className="text-sm font-medium text-gray-900 line-clamp-2">
                        {r.structuredDescription}
                      </p>

                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className={`px-2 py-0.5 rounded-full font-semibold border ${priority.cls}`}>
                          {priority.label}
                        </span>
                        {deadline && (
                          <span className="inline-flex items-center gap-1 text-gray-600 bg-[#F5F8FC] px-2 py-0.5 rounded-full">
                            <Clock className="w-3 h-3 text-[#F28A35]" />
                            Due {new Date(deadline).toLocaleDateString("en-IN")}
                          </span>
                        )}
                        {r.workOrders.length > 0 && (
                          <span className="inline-flex items-center gap-1 text-[#087F83] bg-[#087F83]/10 px-2 py-0.5 rounded-full font-medium">
                            <GitBranch className="w-3 h-3" />
                            {r.workOrders.length} work order(s)
                          </span>
                        )}
                      </div>

                      {r.locationText && (
                        <div className="flex items-center gap-1.5 text-xs text-gray-500 pt-1 border-t border-gray-100">
                          <MapPin className="w-3.5 h-3.5 shrink-0 text-[#087F83]" />
                          <span className="truncate">{r.locationText}</span>
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            )}
          </>
        )}

        {tab === "notifications" && (
          <div className="space-y-4">
            <h1 className="font-heading text-2xl font-bold text-[#102B4E]">Notifications</h1>
            {notifications.length === 0 ? (
              <div className="bg-white rounded-2xl border border-gray-200 p-10 text-center text-sm text-gray-500">
                No assignment or escalation notifications yet.
              </div>
            ) : (
              <div className="space-y-3">
                {notifications.map((n) => (
                  <div key={n.id} className="bg-white rounded-2xl border border-gray-200 p-4 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-[#102B4E]">
                        {n.subject || `Update for ${n.trackingRef}`}
                      </span>
                      <span className="text-[11px] text-gray-400">
                        {new Date(n.createdAt).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}
                      </span>
                    </div>
                    <p className="text-xs text-gray-600">{n.body}</p>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {tab === "profile" && (
          <div className="bg-white rounded-2xl border border-gray-200 p-6 max-w-xl space-y-4">
            <h1 className="font-heading text-2xl font-bold text-[#102B4E]">Officer Profile</h1>
            <dl className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
              <div>
                <dt className="text-xs text-gray-500">Name</dt>
                <dd className="font-semibold text-[#102B4E]">{officerMeta?.fullName || authUser?.name}</dd>
              </div>
              <div>
                <dt className="text-xs text-gray-500">Email</dt>
                <dd className="font-semibold text-[#102B4E]">{officerMeta?.email || authUser?.email}</dd>
              </div>
              <div>
                <dt className="text-xs text-gray-500">Department</dt>
                <dd className="font-semibold text-[#102B4E]">{officerMeta?.departmentId || "Assigned per case"}</dd>
              </div>
              <div>
                <dt className="text-xs text-gray-500">Jurisdiction</dt>
                <dd className="font-semibold text-[#102B4E]">{officerMeta?.jurisdiction || "Standard Zone"}</dd>
              </div>
            </dl>
            <div className="pt-3 border-t border-gray-100">
              <Link href="/profile" className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#087F83] hover:underline">
                Manage full account preferences <ExternalLink className="w-3.5 h-3.5" />
              </Link>
            </div>
          </div>
        )}
      </main>

      {/* Assigned Report Detail Drawer / Modal (bottom sheet on mobile, unchanged on sm:+) */}
      {selected && (
        <div
          className="fixed inset-0 z-50 bg-[#102B4E]/45 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-6"
          onClick={() => setSelected(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-2xl max-h-[92dvh] sm:max-h-[92vh] bg-white rounded-t-3xl sm:rounded-3xl border border-gray-200 shadow-2xl flex flex-col overflow-hidden pb-safe sm:pb-0"
          >
            <div className="p-4 sm:p-5 bg-[#EAF3FF]/60 border-b border-gray-200 flex items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-mono text-xs font-bold bg-white border border-gray-200 px-2.5 py-0.5 rounded-lg">
                    {selected.trackingRef}
                  </span>
                  <span className={`px-2.5 py-0.5 rounded-full text-xs font-semibold border ${getStatusBadge(selected.status)}`}>
                    {selected.status.replace(/_/g, " ")}
                  </span>
                </div>
                <h2 className="mt-2 font-heading text-lg font-bold text-[#102B4E]">
                  {selected.category} {selected.subcategory ? `· ${selected.subcategory}` : ""}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setSelected(null)}
                className="p-1.5 rounded-full hover:bg-white text-gray-500"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="overflow-y-auto p-5 space-y-5 flex-1">
              <div className="space-y-1.5">
                <div className="text-xs font-bold uppercase tracking-wider text-gray-500">Complaint Summary</div>
                <p className="text-sm text-gray-800">{selected.structuredDescription}</p>
                {selected.assignmentRemarks && (
                  <p className="text-xs text-[#102B4E] bg-[#EAF3FF] px-3 py-2 rounded-xl border border-[#102B4E]/10">
                    <strong>Admin Assignment Note:</strong> {selected.assignmentRemarks}
                  </p>
                )}
              </div>

              {selected.locationText && (
                <div className="flex items-center justify-between gap-2 rounded-xl bg-[#F5F8FC] border border-gray-200 p-3 text-xs">
                  <span className="flex items-center gap-1.5 text-gray-700">
                    <MapPin className="w-4 h-4 text-[#087F83]" />
                    {selected.locationText}
                  </span>
                  {selected.lat && selected.lng && (
                    <a
                      href={`https://www.openstreetmap.org/?mlat=${selected.lat}&mlon=${selected.lng}#map=16/${selected.lat}/${selected.lng}`}
                      target="_blank"
                      rel="noreferrer"
                      className="text-[#087F83] font-semibold inline-flex items-center gap-1 hover:underline"
                    >
                      Open Map <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                </div>
              )}

              {selected.workOrders.length > 0 && (
                <div className="space-y-2">
                  <div className="text-xs font-bold uppercase tracking-wider text-gray-500">
                    Assigned Work Orders &amp; Dependencies
                  </div>
                  {selected.workOrders.map((wo) => (
                    <div key={wo.id} className="rounded-xl border border-gray-200 p-3 space-y-1.5 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-[#102B4E]">{wo.title}</span>
                        <span className="px-2 py-0.5 rounded-full bg-[#EAF3FF] text-[#102B4E] font-semibold">
                          {wo.status}
                        </span>
                      </div>
                      <p className="text-gray-600">{wo.description}</p>
                      {wo.dependencies.length > 0 && (
                        <div className="text-[11px] text-amber-800 bg-amber-50 rounded-lg px-2 py-1">
                          Depends on:{" "}
                          {wo.dependencies
                            .map((d) => `${d.dependsOnWorkOrder.title} (${d.dependsOnWorkOrder.status})`)
                            .join(", ")}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {/* Existing Evidence */}
              {toStringArray(selected.photoUrls).length > 0 && (
                <div className="space-y-2">
                  <div className="text-xs font-bold uppercase tracking-wider text-gray-500">
                    Citizen Evidence ({toStringArray(selected.photoUrls).length})
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {toStringArray(selected.photoUrls).map((url, idx) => (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        key={idx}
                        src={url}
                        alt={`Evidence ${idx + 1}`}
                        className="w-24 h-20 object-cover rounded-xl border border-gray-200"
                      />
                    ))}
                  </div>
                </div>
              )}

              {/* Progress / Evidence / Clarification Form */}
              {(() => {
                const allWosBlocked =
                  selected.workOrders.length > 0 &&
                  selected.workOrders.every((w) => w.status === "BLOCKED");
                const submitBlocked = allWosBlocked && actionType !== "REQUEST_INFO";
                return (
              <form onSubmit={handleSubmitUpdate} className="rounded-2xl border border-[#087F83]/25 bg-[#F5F8FC] p-4 space-y-3">
                <div className="text-xs font-bold uppercase tracking-wider text-[#087F83]">
                  Submit Field Update
                </div>

                {allWosBlocked && (
                  <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800 flex items-center gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    Your assigned work order is currently BLOCKED waiting on prerequisite department tasks. You will be notified once it unlocks.
                  </div>
                )}

                {modalFeedback && (
                  <div
                    className={`rounded-xl px-3 py-2 text-xs flex items-center gap-1.5 ${
                      modalFeedback.type === "ok"
                        ? "bg-emerald-50 text-emerald-800 border border-emerald-200"
                        : "bg-red-50 text-red-700 border border-red-200"
                    }`}
                  >
                    {modalFeedback.type === "ok" ? (
                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                    ) : (
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    )}
                    {modalFeedback.text}
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <select
                    value={actionType}
                    onChange={(e) =>
                      setActionType(
                        e.target.value as "UPDATE_PROGRESS" | "REQUEST_INFO" | "SUBMIT_COMPLETION"
                      )
                    }
                    className="rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm"
                  >
                    <option value="UPDATE_PROGRESS">Update Progress</option>
                    <option value="REQUEST_INFO">Request Citizen Info</option>
                    <option value="SUBMIT_COMPLETION">Submit Completed Work for Verification</option>
                  </select>

                  {actionType === "UPDATE_PROGRESS" && (
                    <select
                      value={nextStatus}
                      onChange={(e) =>
                        setNextStatus(
                          e.target.value as "ACKNOWLEDGED" | "IN_PROGRESS" | "UNDER_REVIEW"
                        )
                      }
                      className="rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm"
                    >
                      <option value="ACKNOWLEDGED">Acknowledged</option>
                      <option value="IN_PROGRESS">In Progress</option>
                      <option value="UNDER_REVIEW">Awaiting Review</option>
                    </select>
                  )}
                </div>

                <textarea
                  required
                  rows={3}
                  value={remarks}
                  onChange={(e) => setRemarks(e.target.value)}
                  placeholder={
                    actionType === "REQUEST_INFO"
                      ? "Ask the citizen for missing details..."
                      : "Describe work performed or next steps..."
                  }
                  className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm"
                />

                {actionType !== "REQUEST_INFO" && (
                  <div className="space-y-2">
                    {actionType === "SUBMIT_COMPLETION" &&
                      selected.evidenceMode &&
                      selected.evidenceMode !== "default" && (
                        <div className="rounded-xl border border-[#087F83]/25 bg-[#EAF8F5] px-3 py-2 text-[11px] font-medium text-[#087F83]">
                          Policy evidence mode:{" "}
                          <span className="font-bold">
                            {selected.evidenceMode === "before_after"
                              ? "Before & After Photo Required"
                              : "Officer Work Note Required (photo optional)"}
                          </span>
                        </div>
                      )}
                    <div className="flex flex-wrap items-center gap-2">
                      <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-gray-300 bg-white text-xs font-medium cursor-pointer hover:bg-[#EAF3FF]">
                        <Upload className="w-3.5 h-3.5 text-[#087F83]" />
                        {uploadingPhoto ? "Uploading..." : "Upload After-Repair Photo"}
                        <input
                          type="file"
                          accept="image/*"
                          className="hidden"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            e.target.value = "";
                            if (f) void handleUploadEvidence(f);
                          }}
                        />
                      </label>
                      {evidenceUrl && (
                        <div className="flex items-center gap-2">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={evidenceUrl}
                            alt="Uploaded repair preview"
                            className="w-10 h-10 rounded-lg object-cover border border-[#119B78]/40"
                          />
                          <span className="text-[11px] text-[#119B78] font-semibold">
                            Photo attached
                          </span>
                        </div>
                      )}
                    </div>
                    {actionType === "SUBMIT_COMPLETION" && (
                      <div className="grid grid-cols-2 gap-2">
                        <input
                          value={captureLat}
                          onChange={(e) => setCaptureLat(e.target.value)}
                          placeholder="Capture Lat (optional)"
                          className="rounded-lg border border-gray-200 bg-white px-2.5 py-1.5 text-xs"
                        />
                        <input
                          value={captureLng}
                          onChange={(e) => setCaptureLng(e.target.value)}
                          placeholder="Capture Lng (optional)"
                          className="rounded-lg border border-gray-200 bg-white px-2.5 py-1.5 text-xs"
                        />
                      </div>
                    )}
                  </div>
                )}

                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={submitting || submitBlocked}
                    className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-[#102B4E] text-white text-sm font-semibold hover:bg-[#102B4E]/90 disabled:opacity-60"
                  >
                    {submitting ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : actionType === "REQUEST_INFO" ? (
                      <MessageSquareMore className="w-4 h-4" />
                    ) : (
                      <Send className="w-4 h-4" />
                    )}
                    {actionType === "SUBMIT_COMPLETION"
                      ? "Submit for Verification"
                      : actionType === "REQUEST_INFO"
                        ? "Send Question"
                        : "Save Progress"}
                  </button>
                </div>
              </form>
                );
              })()}

              {/* Activity Timeline */}
              {selected.statusUpdates.length > 0 && (
                <div className="space-y-2">
                  <div className="text-xs font-bold uppercase tracking-wider text-gray-500">
                    Activity Timeline
                  </div>
                  <div className="space-y-2 border-l-2 border-[#EAF3FF] pl-3">
                    {selected.statusUpdates.map((u) => (
                      <div key={u.id} className="text-xs">
                        <div className="font-semibold text-[#102B4E]">
                          {u.status.replace(/_/g, " ")} ·{" "}
                          <span className="font-normal text-gray-500">
                            {new Date(u.createdAt).toLocaleString("en-IN", { dateStyle: "short", timeStyle: "short" })}
                          </span>
                        </div>
                        {u.note && (
                          <StatusNoteContent
                            note={u.note}
                            textClassName="text-gray-600"
                          />
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      <SignOutConfirmModal
        open={showSignOut}
        onCancel={() => setShowSignOut(false)}
        onConfirm={async () => {
          await signOutSupabase();
          window.location.assign("/login");
        }}
      />
    </div>
  );
}
