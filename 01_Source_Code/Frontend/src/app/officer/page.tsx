"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  AlertTriangle,
  Bell,
  CheckCircle2,
  ChevronRight,
  ClipboardList,
  Clock,
  Crosshair,
  ExternalLink,
  GitBranch,
  Image as ImageIcon,
  LayoutGrid,
  List,
  Loader2,
  LogOut,
  MapPin,
  Menu,
  MessageSquareMore,
  PanelLeftClose,
  PanelLeftOpen,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  Upload,
  User,
  X,
} from "lucide-react";
import { CivitasLogo } from "@/components/ui/CivitasLogo";
import { CategoryIcon } from "@/components/ui/CategoryIcon";
import { SignOutConfirmModal } from "@/components/ui/SignOutConfirmModal";
import { StatusNoteContent } from "@/components/ui/StatusNoteContent";
import { UserAvatar } from "@/components/ui/UserAvatar";
import { VoiceLoader } from "@/components/ui/VoiceLoader";
import {
  getClientAuthUser,
  signOutSupabase,
  type ClientAuthUser,
} from "@/lib/auth/client-auth";
import { isAdminRole, isOfficerRole } from "@/lib/auth/roles";

type OfficerTab = "assigned" | "notifications" | "profile";
type QueueFilter = "ALL" | "ACTIVE" | "UNDER_REVIEW" | "RESOLVED";
type SortOption = "DUE_SOON" | "HIGHEST_PRIORITY" | "NEWEST";
type ViewMode = "table" | "cards";
type ActionType = "UPDATE_PROGRESS" | "REQUEST_INFO" | "SUBMIT_COMPLETION";
type ProgressStatus = "ACKNOWLEDGED" | "IN_PROGRESS" | "UNDER_REVIEW";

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

function isResolvedStatus(status: string): boolean {
  return status === "RESOLVED" || status === "CLOSED";
}

function isActiveStatus(status: string): boolean {
  return (
    status === "RECEIVED" ||
    status === "ACKNOWLEDGED" ||
    status === "IN_PROGRESS" ||
    status === "REOPENED"
  );
}

function getStatusMeta(status: string): {
  label: string;
  badgeClass: string;
  dotClass: string;
} {
  switch (status) {
    case "RESOLVED":
      return {
        label: "Resolved",
        badgeClass: "bg-[#ECFDF5] text-[#059669] border-[#A7F3D0]",
        dotClass: "bg-[#059669]",
      };
    case "CLOSED":
      return {
        label: "Closed",
        badgeClass: "bg-[#ECFDF5] text-[#059669] border-[#A7F3D0]",
        dotClass: "bg-[#059669]",
      };
    case "IN_PROGRESS":
      return {
        label: "In Progress",
        badgeClass: "bg-[#FFF7ED] text-[#C2410C] border-[#FED7AA]",
        dotClass: "bg-[#F97316]",
      };
    case "UNDER_REVIEW":
      return {
        label: "Awaiting Review",
        badgeClass: "bg-[#F1F5F9] text-[#334155] border-[#CBD5E1]",
        dotClass: "bg-[#475569]",
      };
    case "REOPENED":
      return {
        label: "Reopened",
        badgeClass: "bg-[#FEE2E2] text-[#DC5252] border-[#FECACA]",
        dotClass: "bg-[#DC5252]",
      };
    case "ACKNOWLEDGED":
      return {
        label: "Acknowledged",
        badgeClass: "bg-[#F8FAFC] text-[#334155] border-[#DCE3E1]",
        dotClass: "bg-[#64748B]",
      };
    default:
      return {
        label: status.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()),
        badgeClass: "bg-[#F8FAFC] text-[#334155] border-[#DCE3E1]",
        dotClass: "bg-[#64748B]",
      };
  }
}

function getWorkOrderStatusClass(status: string): string {
  switch (status) {
    case "COMPLETED":
    case "VERIFIED":
    case "RESOLVED":
      return "bg-[#ECFDF5] text-[#059669] border-[#A7F3D0]";
    case "BLOCKED":
      return "bg-amber-50 text-amber-800 border-amber-200";
    case "IN_PROGRESS":
      return "bg-[#FFF7ED] text-[#C2410C] border-[#FED7AA]";
    case "AWAITING_VERIFICATION":
      return "bg-[#F1F5F9] text-[#334155] border-[#CBD5E1]";
    default:
      return "bg-[#F8FAFC] text-[#475569] border-[#DCE3E1]";
  }
}

function getPriorityMeta(severity: number): { label: string; cls: string } {
  if (severity >= 5) {
    return {
      label: "Critical",
      cls: "bg-[#FEE2E2] text-[#DC5252] border-[#FECACA]",
    };
  }
  if (severity === 4) {
    return {
      label: "High",
      cls: "bg-[#FFF7ED] text-[#C2410C] border-[#FED7AA]",
    };
  }
  if (severity === 3) {
    return {
      label: "Medium",
      cls: "bg-amber-50 text-amber-800 border-amber-200",
    };
  }
  return {
    label: "Low",
    cls: "bg-[#ECFDF5] text-[#059669] border-[#A7F3D0]",
  };
}

function formatDeadline(
  deadline: string | null,
  status: string
): { label: string; subLabel: string | null; cls: string } {
  if (isResolvedStatus(status)) {
    return {
      label: "Completed",
      subLabel: deadline
        ? new Date(deadline).toLocaleDateString("en-IN", {
            day: "numeric",
            month: "short",
          })
        : null,
      cls: "text-[#059669]",
    };
  }
  if (!deadline) {
    return { label: "No deadline", subLabel: null, cls: "text-[#64748B]" };
  }
  const targetMs = new Date(deadline).getTime();
  if (!Number.isFinite(targetMs)) {
    return { label: "No deadline", subLabel: null, cls: "text-[#64748B]" };
  }
  const dateText = new Date(targetMs).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
  });
  const diffMs = targetMs - Date.now();
  const absHours = Math.max(1, Math.round(Math.abs(diffMs) / 3_600_000));

  if (diffMs < 0) {
    const overdueLabel =
      absHours >= 48
        ? `Overdue by ${Math.floor(absHours / 24)}d`
        : `Overdue by ${absHours}h`;
    return {
      label: overdueLabel,
      subLabel: `Due ${dateText}`,
      cls: "text-[#DC5252] font-semibold",
    };
  }
  if (diffMs <= 24 * 3_600_000) {
    return {
      label: `Due in ${absHours}h`,
      subLabel: dateText,
      cls: "text-amber-700 font-semibold",
    };
  }
  return {
    label: `Due ${dateText}`,
    subLabel: `${Math.ceil(diffMs / 86_400_000)}d remaining`,
    cls: "text-[#475569]",
  };
}

function formatDateTime(value: string): string {
  return new Date(value).toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatTitleLabel(raw: string): string {
  return raw.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

export default function OfficerPortalPage() {
  const router = useRouter();
  const [authUser, setAuthUser] = useState<ClientAuthUser | null>(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [tab, setTab] = useState<OfficerTab>("assigned");
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [reports, setReports] = useState<AssignedReport[]>([]);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [officerMeta, setOfficerMeta] = useState<OfficerMeta | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [search, setSearch] = useState("");
  const [queueFilter, setQueueFilter] = useState<QueueFilter>("ALL");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [priorityFilter, setPriorityFilter] = useState("ALL");
  const [sortBy, setSortBy] = useState<SortOption>("DUE_SOON");
  const [viewMode, setViewMode] = useState<ViewMode>("table");

  const [selected, setSelected] = useState<AssignedReport | null>(null);
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);
  const [actionType, setActionType] = useState<ActionType>("UPDATE_PROGRESS");
  const [nextStatus, setNextStatus] = useState<ProgressStatus>("IN_PROGRESS");
  const [remarks, setRemarks] = useState("");
  const [evidenceUrl, setEvidenceUrl] = useState("");
  const [captureLat, setCaptureLat] = useState("");
  const [captureLng, setCaptureLng] = useState("");
  const [locatingGps, setLocatingGps] = useState(false);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [modalFeedback, setModalFeedback] = useState<{
    type: "ok" | "err";
    text: string;
  } | null>(null);
  const [showSignOut, setShowSignOut] = useState(false);

  const deepLinkAppliedRef = useRef(false);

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

  const openReport = useCallback((report: AssignedReport) => {
    setSelected(report);
    setModalFeedback(null);
    setActionType("UPDATE_PROGRESS");
    if (
      report.status === "ACKNOWLEDGED" ||
      report.status === "IN_PROGRESS" ||
      report.status === "UNDER_REVIEW"
    ) {
      setNextStatus(report.status);
    } else {
      setNextStatus("IN_PROGRESS");
    }
    setRemarks("");
    setEvidenceUrl("");
    setCaptureLat("");
    setCaptureLng("");
  }, []);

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

      if (!deepLinkAppliedRef.current && typeof window !== "undefined") {
        deepLinkAppliedRef.current = true;
        const refParam = new URLSearchParams(window.location.search).get("ref");
        if (refParam) {
          const matched = nextReports.find(
            (r) =>
              r.trackingRef.toLowerCase() === refParam.trim().toLowerCase() ||
              r.id === refParam.trim()
          );
          if (matched) {
            setTab("assigned");
            openReport(matched);
          }
        }
      }

      setSelected((prev) => {
        if (!prev) return null;
        return nextReports.find((r) => r.id === prev.id) ?? null;
      });
    } catch {
      setError("Network error while loading your assignments.");
    } finally {
      setLoading(false);
    }
  }, [openReport]);

  useEffect(() => {
    if (authChecked) {
      void loadAssigned();
    }
  }, [authChecked, loadAssigned]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (lightboxUrl) {
        setLightboxUrl(null);
      } else if (selected) {
        setSelected(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [lightboxUrl, selected]);

  const queueCounts = useMemo(() => {
    let active = 0;
    let awaitingReview = 0;
    let resolved = 0;
    for (const r of reports) {
      if (isResolvedStatus(r.status)) resolved += 1;
      else if (r.status === "UNDER_REVIEW") awaitingReview += 1;
      else active += 1;
    }
    return {
      all: reports.length,
      active,
      awaitingReview,
      resolved,
    };
  }, [reports]);

  const hasActiveFilters =
    search.trim().length > 0 ||
    queueFilter !== "ALL" ||
    statusFilter !== "ALL" ||
    priorityFilter !== "ALL";

  const resetFilters = () => {
    setSearch("");
    setQueueFilter("ALL");
    setStatusFilter("ALL");
    setPriorityFilter("ALL");
  };

  const handleQueueSegment = (segment: QueueFilter) => {
    setQueueFilter(segment);
    setStatusFilter("ALL");
  };

  const filteredReports = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = reports.filter((r) => {
      if (statusFilter !== "ALL") {
        if (statusFilter === "ACTIVE") {
          if (!isActiveStatus(r.status)) return false;
        } else if (statusFilter === "RESOLVED") {
          if (!isResolvedStatus(r.status)) return false;
        } else if (r.status !== statusFilter) {
          return false;
        }
      } else if (queueFilter === "ACTIVE") {
        if (!isActiveStatus(r.status)) return false;
      } else if (queueFilter === "UNDER_REVIEW") {
        if (r.status !== "UNDER_REVIEW") return false;
      } else if (queueFilter === "RESOLVED") {
        if (!isResolvedStatus(r.status)) return false;
      }

      if (priorityFilter !== "ALL") {
        if (priorityFilter === "CRITICAL" && r.severity < 5) return false;
        if (priorityFilter === "HIGH" && r.severity !== 4) return false;
        if (priorityFilter === "MEDIUM" && r.severity !== 3) return false;
        if (priorityFilter === "LOW" && r.severity > 2) return false;
      }

      if (q) {
        const hay = `${r.trackingRef} ${r.category} ${r.subcategory || ""} ${r.structuredDescription} ${r.locationText || ""} ${r.departmentName || ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    return [...list].sort((a, b) => {
      if (sortBy === "HIGHEST_PRIORITY") {
        if (b.severity !== a.severity) return b.severity - a.severity;
      } else if (sortBy === "DUE_SOON") {
        const aResolved = isResolvedStatus(a.status);
        const bResolved = isResolvedStatus(b.status);
        if (aResolved !== bResolved) return aResolved ? 1 : -1;
        const aDue = a.assignmentDeadline || a.slaDueAt;
        const bDue = b.assignmentDeadline || b.slaDueAt;
        if (aDue && bDue) {
          return new Date(aDue).getTime() - new Date(bDue).getTime();
        }
        if (aDue) return -1;
        if (bDue) return 1;
      }
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    });
  }, [reports, search, queueFilter, statusFilter, priorityFilter, sortBy]);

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
          let json: {
            success?: boolean;
            error?: string;
            url?: string;
            data?: { url?: string };
          } | null = null;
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
            (res.status === 504
              ? "Photo upload timed out. Please try again."
              : "Upload failed.");
          const isTransient =
            res.status === 502 || res.status === 503 || res.status === 504 || !json;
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
      setModalFeedback({
        type: "ok",
        text: "Photo uploaded. Add remarks and submit your update.",
      });
    } catch {
      setModalFeedback({
        type: "err",
        text: "Could not upload evidence photo.",
      });
    } finally {
      setUploadingPhoto(false);
    }
  };

  const handleUseGps = () => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setModalFeedback({
        type: "err",
        text: "Geolocation is not supported by this browser.",
      });
      return;
    }
    setLocatingGps(true);
    setModalFeedback(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setCaptureLat(pos.coords.latitude.toFixed(6));
        setCaptureLng(pos.coords.longitude.toFixed(6));
        setLocatingGps(false);
      },
      () => {
        setLocatingGps(false);
        setModalFeedback({
          type: "err",
          text: "Could not read GPS location. Enter coordinates manually or submit without them.",
        });
      },
      { enableHighAccuracy: true, timeout: 8000 }
    );
  };

  const handleSubmitUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selected) return;
    setSubmitting(true);
    setModalFeedback(null);
    try {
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
        setModalFeedback({
          type: "err",
          text: json.error || "Failed to update report.",
        });
        return;
      }
      setModalFeedback({
        type: "ok",
        text:
          actionType === "SUBMIT_COMPLETION"
            ? "Submitted for verification. An admin will review your repair evidence."
            : actionType === "REQUEST_INFO"
              ? "Clarification request sent to the citizen."
              : "Progress update saved.",
      });
      setRemarks("");
      setEvidenceUrl("");
      setCaptureLat("");
      setCaptureLng("");
      await loadAssigned();
    } catch {
      setModalFeedback({
        type: "err",
        text: "Network error while saving update.",
      });
    } finally {
      setSubmitting(false);
    }
  };

  if (!authChecked) {
    return (
      <div className="min-h-screen bg-[#F1F5F4] flex items-center justify-center">
        <VoiceLoader size="lg" label="Loading Field Officer Portal..." />
      </div>
    );
  }

  const displayName = officerMeta?.fullName || authUser?.name || "Field Officer";
  const displayEmail = officerMeta?.email || authUser?.email || "";
  const displayInitial = (displayName.trim()[0] || "O").toUpperCase();

  const navItems: Array<{
    id: OfficerTab;
    label: string;
    badge?: number;
    icon: React.ReactNode;
  }> = [
    {
      id: "assigned",
      label: "Assigned Reports",
      badge: queueCounts.active > 0 ? queueCounts.active : undefined,
      icon: <ClipboardList className="w-4 h-4 shrink-0" />,
    },
    {
      id: "notifications",
      label: "Notifications",
      badge: notifications.length > 0 ? notifications.length : undefined,
      icon: <Bell className="w-4 h-4 shrink-0" />,
    },
    {
      id: "profile",
      label: "Profile",
      icon: <User className="w-4 h-4 shrink-0" />,
    },
  ];

  const queueSegments: Array<{
    id: QueueFilter;
    label: string;
    count: number;
    activeClass: string;
  }> = [
    {
      id: "ALL",
      label: "All",
      count: queueCounts.all,
      activeClass: "bg-[#0F172A] text-white",
    },
    {
      id: "ACTIVE",
      label: "Active",
      count: queueCounts.active,
      activeClass: "bg-[#FFF7ED] text-[#C2410C]",
    },
    {
      id: "UNDER_REVIEW",
      label: "Awaiting Review",
      count: queueCounts.awaitingReview,
      activeClass: "bg-[#F1F5F9] text-[#0F172A]",
    },
    {
      id: "RESOLVED",
      label: "Resolved",
      count: queueCounts.resolved,
      activeClass: "bg-[#ECFDF5] text-[#059669]",
    },
  ];

  const renderCards = (items: AssignedReport[], mobileOnly = false) => (
    <div
      className={
        mobileOnly
          ? "md:hidden grid grid-cols-1 gap-3 p-4"
          : "grid grid-cols-1 md:grid-cols-2 gap-4"
      }
    >
      {items.map((r) => {
        const statusMeta = getStatusMeta(r.status);
        const priority = getPriorityMeta(r.severity);
        const deadline = formatDeadline(
          r.assignmentDeadline || r.slaDueAt,
          r.status
        );
        const allBlocked =
          r.workOrders.length > 0 &&
          r.workOrders.every((w) => w.status === "BLOCKED");
        const firstPhoto = r.photoUrls[0];

        return (
          <article
            key={r.id}
            role="button"
            tabIndex={0}
            onClick={() => openReport(r)}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                openReport(r);
              }
            }}
            className="group bg-white rounded-2xl border border-[#DCE3E1] hover:border-[#0F172A]/35 p-4 space-y-3 cursor-pointer transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0F172A]"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                {firstPhoto ? (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setLightboxUrl(firstPhoto);
                    }}
                    className="relative w-12 h-10 rounded-lg overflow-hidden border border-[#DCE3E1] bg-[#F8FAFC] shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0F172A]"
                    aria-label={`Preview photo for ${r.trackingRef}`}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={firstPhoto}
                      alt={`Evidence for ${r.trackingRef}`}
                      className="w-full h-full object-cover"
                    />
                    {r.photoUrls.length > 1 && (
                      <span className="absolute bottom-0.5 right-0.5 px-1 rounded bg-[#0F172A]/85 text-white text-[9px] font-bold leading-tight tabular-nums">
                        +{r.photoUrls.length - 1}
                      </span>
                    )}
                  </button>
                ) : (
                  <div className="w-10 h-10 rounded-xl bg-[#F1F5F4] border border-[#DCE3E1] flex items-center justify-center shrink-0">
                    <CategoryIcon
                      category={r.category}
                      className="w-4 h-4 text-[#0F172A]"
                    />
                  </div>
                )}
                <div className="min-w-0">
                  <div className="font-mono text-xs font-semibold text-[#0F172A] truncate">
                    {r.trackingRef}
                  </div>
                  <div className="text-xs text-[#64748B] truncate">
                    {r.departmentName || r.departmentId || "Unassigned Dept"}
                  </div>
                </div>
              </div>
              <span
                className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold border shrink-0 ${statusMeta.badgeClass}`}
              >
                <span className={`w-1.5 h-1.5 rounded-full ${statusMeta.dotClass}`} />
                {statusMeta.label}
              </span>
            </div>

            <div>
              <p className="text-sm font-semibold text-[#0F172A]">
                {r.category}
                {r.subcategory ? ` · ${r.subcategory}` : ""}
              </p>
              <p className="text-xs text-[#475569] line-clamp-2 mt-0.5">
                {r.structuredDescription}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <span
                className={`px-2 py-0.5 rounded-full text-[11px] font-semibold border ${priority.cls}`}
              >
                {priority.label}
              </span>
              <span
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#F1F5F4] text-[11px] tabular-nums ${deadline.cls}`}
              >
                <Clock className="w-3 h-3 shrink-0" />
                {deadline.label}
              </span>
              {r.workOrders.length > 0 && (
                <span
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium border tabular-nums ${
                    allBlocked
                      ? "bg-amber-50 text-amber-800 border-amber-200"
                      : "bg-[#F8FAFC] text-[#334155] border-[#DCE3E1]"
                  }`}
                >
                  <GitBranch className="w-3 h-3 shrink-0" />
                  {allBlocked
                    ? `${r.workOrders.length} blocked`
                    : `${r.workOrders.length} work order${r.workOrders.length === 1 ? "" : "s"}`}
                </span>
              )}
            </div>

            <div className="flex items-center justify-between gap-2 pt-2.5 border-t border-[#DCE3E1]/80 text-xs text-[#64748B]">
              <span className="inline-flex items-center gap-1.5 min-w-0">
                <MapPin className="w-3.5 h-3.5 shrink-0 text-[#F97316]" />
                <span className="truncate">
                  {r.locationText || "Location not specified"}
                </span>
              </span>
              <ChevronRight className="w-4 h-4 shrink-0 text-[#94A3B8] group-hover:text-[#0F172A] transition-colors" />
            </div>
          </article>
        );
      })}
    </div>
  );

  return (
    <div className="min-h-screen bg-[#F1F5F4] text-[#0F172A] font-body flex">
      {/* Mobile Sidebar Backdrop */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-40 bg-[#0F172A]/40 backdrop-blur-[1px] md:hidden"
          onClick={() => setMobileMenuOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Left Sidebar (matching Admin Dashboard) */}
      <aside
        className={`fixed md:sticky top-0 left-0 self-start z-50 h-dvh md:h-screen overflow-y-auto shrink-0 bg-[#0F172A] text-white border-r border-white/10 flex flex-col justify-between transition-all duration-200 ease-out max-w-[82vw] md:max-w-none ${
          sidebarCollapsed ? "w-[224px] md:w-[76px]" : "w-[224px]"
        } ${
          mobileMenuOpen ? "translate-x-0" : "-translate-x-full md:translate-x-0"
        }`}
      >
        <div>
          <div
            className={`h-16 flex items-center border-b border-white/10 ${
              sidebarCollapsed
                ? "px-5 md:px-3 justify-between md:justify-center"
                : "px-5 justify-between"
            }`}
          >
            <div className={sidebarCollapsed ? "md:hidden" : ""}>
              <CivitasLogo size="sm" textColorClassName="text-white" />
            </div>

            {sidebarCollapsed ? (
              <button
                type="button"
                onClick={() => setSidebarCollapsed(false)}
                className="group hidden md:inline-flex items-center justify-center w-9 h-9 rounded-lg text-white/80 hover:bg-white/10 hover:text-white transition-colors"
                aria-label="Expand sidebar"
                title="Expand sidebar"
              >
                <span className="inline-flex items-center justify-center group-hover:hidden group-focus-visible:hidden">
                  <CivitasLogo size="sm" showText={false} />
                </span>
                <PanelLeftOpen className="w-4 h-4 hidden group-hover:block group-focus-visible:block" />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setSidebarCollapsed(true)}
                className="hidden md:inline-flex items-center justify-center p-1.5 rounded-lg text-white/75 hover:bg-white/10 hover:text-white transition-colors"
                aria-label="Collapse sidebar"
                title="Collapse sidebar"
              >
                <PanelLeftClose className="w-4 h-4" />
              </button>
            )}

            <button
              type="button"
              onClick={() => setMobileMenuOpen(false)}
              className="md:hidden p-1 rounded-lg text-white/80 hover:bg-white/10"
              aria-label="Close navigation"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <nav className="p-3.5 space-y-1.5" aria-label="Officer portal navigation">
            {navItems.map((item) => {
              const isActive = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setTab(item.id);
                    setMobileMenuOpen(false);
                  }}
                  title={sidebarCollapsed ? item.label : undefined}
                  aria-current={isActive ? "page" : undefined}
                  className={`relative w-full flex items-center rounded-xl text-sm transition-colors duration-150 ${
                    sidebarCollapsed
                      ? "justify-between md:justify-center px-3.5 md:px-2.5 py-2.5"
                      : "justify-between px-3.5 py-2.5"
                  } ${
                    isActive
                      ? "bg-[#1E293B] border border-white/10 text-white font-semibold"
                      : "border border-transparent text-[#CBD5E1] font-medium hover:bg-white/5 hover:text-white"
                  }`}
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    {item.icon}
                    <span
                      className={`truncate ${sidebarCollapsed ? "md:hidden" : ""}`}
                    >
                      {item.label}
                    </span>
                  </span>
                  {item.badge !== undefined && (
                    <span
                      className={`text-[11px] font-semibold px-2 py-0.5 rounded-full tabular-nums ${
                        sidebarCollapsed
                          ? "md:absolute md:top-1 md:right-1 md:px-1 md:py-0 md:text-[9px] md:leading-tight"
                          : ""
                      } ${
                        isActive
                          ? "bg-white/20 text-white"
                          : "bg-[#F97316] text-white"
                      }`}
                    >
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        <div
          className={`m-3 rounded-2xl bg-[#1E293B]/90 border border-white/10 pt-4 text-center overflow-hidden ${
            sidebarCollapsed ? "md:hidden" : ""
          }`}
        >
          <p className="mb-3 px-3 font-heading italic text-xs font-semibold text-white leading-snug">
            Where every voice
            <br />
            shapes the city.
          </p>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/images/sidebar-civic-city.webp"
            alt="Civitas Lens city illustration"
            className="w-full h-auto block object-cover scale-[1.35] translate-y-4 origin-bottom select-none"
          />
        </div>
      </aside>

      {/* Main Shell */}
      <div className="flex-1 min-w-0 flex flex-col bg-[#F1F5F4]">
        {/* Sticky Top Bar */}
        <header className="sticky top-0 z-30 h-16 bg-white/95 backdrop-blur-md border-b border-[#DCE3E1] px-3 sm:px-8 flex items-center justify-between gap-2 sm:gap-4">
          <div className="flex items-center gap-2 sm:gap-3 flex-1 min-w-0 max-w-md">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="md:hidden p-2 rounded-xl text-[#334155] hover:bg-[#F1F5F4] transition-colors"
              aria-label="Open navigation menu"
            >
              <Menu className="w-5 h-5" />
            </button>

            <div className="relative flex-1">
              <Search className="w-4 h-4 text-[#64748B] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => {
                  const val = e.target.value;
                  setSearch(val);
                  if (tab !== "assigned" && val.trim().length > 0) {
                    setTab("assigned");
                  }
                }}
                placeholder="Search tracking ID, category, location..."
                aria-label="Search assigned reports"
                className="w-full pl-10 pr-8 py-2 bg-[#F8FAFC] border border-[#DCE3E1] rounded-xl text-sm text-[#0F172A] placeholder:text-[#64748B] focus:outline-none focus:ring-2 focus:ring-[#0F172A]/15 focus:border-[#0F172A] transition-colors"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch("")}
                  aria-label="Clear search"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#64748B] hover:text-[#0F172A] p-0.5 rounded"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-3 shrink-0">
            <button
              type="button"
              onClick={() => void loadAssigned()}
              disabled={loading}
              title="Refresh assigned reports"
              aria-label="Refresh assigned reports"
              className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-xl text-xs font-medium text-[#475569] hover:text-[#0F172A] hover:bg-[#F1F5F4] transition-colors disabled:opacity-60"
            >
              <RefreshCw
                className={`w-4 h-4 sm:w-3.5 sm:h-3.5 ${loading ? "animate-spin text-[#F97316]" : ""}`}
              />
              <span className="hidden sm:inline">Sync</span>
            </button>

            <button
              type="button"
              onClick={() => setTab("notifications")}
              aria-label="Open notifications"
              className={`relative p-2 rounded-xl border transition-colors ${
                tab === "notifications"
                  ? "bg-[#0F172A] text-white border-[#0F172A]"
                  : "bg-[#F8FAFC] text-[#334155] border-[#DCE3E1] hover:bg-[#F1F5F4]"
              }`}
            >
              <Bell className="w-4 h-4" />
              {notifications.length > 0 && (
                <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-[#F97316] text-white text-[10px] font-bold flex items-center justify-center ring-2 ring-white tabular-nums">
                  {notifications.length > 9 ? "9+" : notifications.length}
                </span>
              )}
            </button>

            <div className="h-6 w-px bg-[#DCE3E1] hidden sm:block" />

            <button
              type="button"
              onClick={() => setTab("profile")}
              className="flex items-center gap-2.5 rounded-xl px-1.5 py-1 hover:bg-[#F1F5F4] transition-colors text-left"
              aria-label="View officer profile"
            >
              <UserAvatar
                name={displayName}
                initial={displayInitial}
                avatarUrl={authUser?.avatarUrl}
                size="sm"
              />
              <div className="hidden lg:block leading-tight">
                <div className="text-xs font-semibold text-[#0F172A] max-w-[140px] truncate">
                  {displayName}
                </div>
                <div className="text-[11px] text-[#64748B]">Field Officer</div>
              </div>
            </button>

            <button
              type="button"
              onClick={() => setShowSignOut(true)}
              aria-label="Sign out"
              title="Sign out"
              className="p-2 rounded-xl text-[#64748B] hover:text-[#DC5252] hover:bg-[#FEE2E2]/60 transition-colors"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </header>

        {/* Main Content */}
        <main className="flex-1 w-full max-w-6xl mx-auto px-4 sm:px-8 py-6 sm:py-8 space-y-6">
          {tab === "assigned" && (
            <>
              {/* Header + Segmented Summary Strip */}
              <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
                <div>
                  <h1 className="font-heading text-2xl sm:text-[26px] font-bold text-[#0F172A]">
                    Assigned Reports
                  </h1>
                  <p className="text-sm text-[#475569] mt-1">
                    Civic grievances and work orders actively assigned to your account.
                  </p>
                </div>

                <div
                  className="grid grid-cols-2 w-full sm:w-auto sm:inline-grid sm:grid-cols-4 bg-white rounded-2xl border border-[#DCE3E1] p-1.5 gap-1"
                  role="tablist"
                  aria-label="Filter queue by status group"
                >
                  {queueSegments.map((seg) => {
                    const active = statusFilter === "ALL" && queueFilter === seg.id;
                    return (
                      <button
                        key={seg.id}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        onClick={() => handleQueueSegment(seg.id)}
                        className={`px-3 sm:px-3.5 py-2 rounded-xl text-left transition-colors whitespace-nowrap ${
                          active
                            ? seg.activeClass
                            : "text-[#475569] hover:bg-[#F1F5F4]"
                        }`}
                      >
                        <div className="text-[11px] font-medium opacity-85">
                          {seg.label}
                        </div>
                        <div className="text-lg font-bold tabular-nums leading-tight mt-0.5">
                          {seg.count}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {error && (
                <div className="rounded-2xl border border-[#FECACA] bg-[#FEE2E2]/60 px-4 py-3 text-sm text-[#DC5252] flex items-center justify-between gap-3">
                  <span className="flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    {error}
                  </span>
                  <button
                    type="button"
                    onClick={() => void loadAssigned()}
                    className="text-xs font-semibold underline underline-offset-2 shrink-0 hover:opacity-80"
                  >
                    Retry
                  </button>
                </div>
              )}

              {/* Unified Queue Container (Toolbar + Table / Cards) */}
              <section className="bg-white rounded-2xl border border-[#DCE3E1] overflow-hidden">
                <div className="px-4 sm:px-6 py-3.5 border-b border-[#DCE3E1] flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
                  <div className="text-sm text-[#475569] tabular-nums">
                    <span className="font-semibold text-[#0F172A]">
                      {filteredReports.length}
                    </span>{" "}
                    assigned report{filteredReports.length === 1 ? "" : "s"}
                    {hasActiveFilters ? " matching current filters" : ""}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      value={statusFilter}
                      onChange={(e) => {
                        setStatusFilter(e.target.value);
                        if (e.target.value !== "ALL") setQueueFilter("ALL");
                      }}
                      aria-label="Filter by status"
                      className="rounded-xl border border-[#DCE3E1] bg-[#F8FAFC] px-3 py-1.5 text-xs font-medium text-[#0F172A] focus:outline-none focus:ring-2 focus:ring-[#0F172A]/15 focus:border-[#0F172A]"
                    >
                      <option value="ALL">All statuses</option>
                      <option value="ACTIVE">Active (Open)</option>
                      <option value="ACKNOWLEDGED">Acknowledged</option>
                      <option value="IN_PROGRESS">In Progress</option>
                      <option value="UNDER_REVIEW">Awaiting Review</option>
                      <option value="REOPENED">Reopened</option>
                      <option value="RESOLVED">Resolved</option>
                    </select>

                    <select
                      value={priorityFilter}
                      onChange={(e) => setPriorityFilter(e.target.value)}
                      aria-label="Filter by priority"
                      className="rounded-xl border border-[#DCE3E1] bg-[#F8FAFC] px-3 py-1.5 text-xs font-medium text-[#0F172A] focus:outline-none focus:ring-2 focus:ring-[#0F172A]/15 focus:border-[#0F172A]"
                    >
                      <option value="ALL">All priorities</option>
                      <option value="CRITICAL">Critical</option>
                      <option value="HIGH">High</option>
                      <option value="MEDIUM">Medium</option>
                      <option value="LOW">Low</option>
                    </select>

                    <select
                      value={sortBy}
                      onChange={(e) => setSortBy(e.target.value as SortOption)}
                      aria-label="Sort reports"
                      className="rounded-xl border border-[#DCE3E1] bg-[#F8FAFC] px-3 py-1.5 text-xs font-medium text-[#0F172A] focus:outline-none focus:ring-2 focus:ring-[#0F172A]/15 focus:border-[#0F172A]"
                    >
                      <option value="DUE_SOON">Due soonest</option>
                      <option value="HIGHEST_PRIORITY">Highest priority</option>
                      <option value="NEWEST">Newest first</option>
                    </select>

                    {hasActiveFilters && (
                      <button
                        type="button"
                        onClick={resetFilters}
                        className="px-2.5 py-1.5 rounded-xl text-xs font-semibold text-[#C2410C] bg-[#FFF7ED] border border-[#FED7AA] hover:bg-[#FFEDD5] transition-colors"
                      >
                        Clear
                      </button>
                    )}

                    <div className="hidden md:inline-flex items-center bg-[#F8FAFC] border border-[#DCE3E1] rounded-xl p-0.5 ml-1">
                      <button
                        type="button"
                        onClick={() => setViewMode("table")}
                        aria-label="Table view"
                        title="Table view"
                        className={`p-1.5 rounded-lg transition-colors ${
                          viewMode === "table"
                            ? "bg-white text-[#0F172A] border border-[#DCE3E1]"
                            : "text-[#64748B] hover:text-[#0F172A]"
                        }`}
                      >
                        <List className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setViewMode("cards")}
                        aria-label="Card view"
                        title="Card view"
                        className={`p-1.5 rounded-lg transition-colors ${
                          viewMode === "cards"
                            ? "bg-white text-[#0F172A] border border-[#DCE3E1]"
                            : "text-[#64748B] hover:text-[#0F172A]"
                        }`}
                      >
                        <LayoutGrid className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>

                {loading ? (
                  <div className="p-6 space-y-3" aria-busy="true" aria-label="Loading reports">
                    {[1, 2, 3, 4, 5].map((idx) => (
                      <div
                        key={idx}
                        className="flex items-center gap-4 py-2"
                      >
                        <div className="w-16 h-11 rounded-lg bg-[#E2E8F0]/75 animate-pulse shrink-0" />
                        <div className="flex-1 space-y-2">
                          <div className="h-3.5 w-1/3 rounded bg-[#E2E8F0]/75 animate-pulse" />
                          <div className="h-3 w-2/3 rounded bg-[#E2E8F0]/60 animate-pulse" />
                        </div>
                        <div className="hidden sm:block h-6 w-24 rounded-full bg-[#E2E8F0]/75 animate-pulse" />
                      </div>
                    ))}
                  </div>
                ) : filteredReports.length === 0 ? (
                  <div className="px-6 py-14 text-center space-y-3">
                    <div className="w-11 h-11 rounded-2xl bg-[#F1F5F4] border border-[#DCE3E1] text-[#475569] flex items-center justify-center mx-auto">
                      <ClipboardList className="w-5 h-5" />
                    </div>
                    <div className="space-y-1">
                      <p className="text-sm font-semibold text-[#0F172A]">
                        {reports.length === 0
                          ? "No reports assigned yet"
                          : "No reports match your filters"}
                      </p>
                      <p className="text-xs text-[#64748B] max-w-sm mx-auto">
                        {reports.length === 0
                          ? "When an administrator assigns a civic grievance or work order to your account, it will appear here automatically."
                          : "Try adjusting your search query, status group, or priority filter."}
                      </p>
                    </div>
                    {hasActiveFilters && (
                      <button
                        type="button"
                        onClick={resetFilters}
                        className="inline-flex items-center px-3.5 py-2 rounded-xl bg-[#0F172A] text-white text-xs font-semibold hover:bg-[#1E293B] transition-colors"
                      >
                        Reset filters
                      </button>
                    )}
                  </div>
                ) : viewMode === "cards" ? (
                  <div className="p-4 sm:p-6 bg-[#F8FAFC]/60">
                    {renderCards(filteredReports)}
                  </div>
                ) : (
                  <>
                    {/* Mobile Cards */}
                    {renderCards(filteredReports, true)}

                    {/* Desktop Table */}
                    <div className="hidden md:block overflow-x-auto">
                      <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="bg-[#F8FAFC] border-b border-[#DCE3E1] text-[11px] uppercase tracking-wider text-[#64748B] font-semibold">
                            <th className="py-3 pl-6 pr-3 w-[88px]">Evidence</th>
                            <th className="py-3 px-4">Tracking ID</th>
                            <th className="py-3 px-4">Issue &amp; Location</th>
                            <th className="py-3 px-4 whitespace-nowrap">Due / SLA</th>
                            <th className="py-3 pl-4 pr-6 whitespace-nowrap">
                              Status &amp; Priority
                            </th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#DCE3E1]/70 text-sm">
                          {filteredReports.map((r) => {
                            const statusMeta = getStatusMeta(r.status);
                            const priority = getPriorityMeta(r.severity);
                            const deadline = formatDeadline(
                              r.assignmentDeadline || r.slaDueAt,
                              r.status
                            );
                            const allBlocked =
                              r.workOrders.length > 0 &&
                              r.workOrders.every((w) => w.status === "BLOCKED");
                            const firstPhoto = r.photoUrls[0];

                            return (
                              <tr
                                key={r.id}
                                onClick={() => openReport(r)}
                                className="hover:bg-[#F8FAFC] transition-colors cursor-pointer group"
                              >
                                <td className="py-3.5 pl-6 pr-3 whitespace-nowrap">
                                  {firstPhoto ? (
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setLightboxUrl(firstPhoto);
                                      }}
                                      className="relative w-16 h-11 rounded-lg overflow-hidden border border-[#DCE3E1] bg-[#F8FAFC] hover:border-[#0F172A] transition-colors block focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0F172A]"
                                      aria-label={`Preview evidence for ${r.trackingRef}`}
                                    >
                                      {/* eslint-disable-next-line @next/next/no-img-element */}
                                      <img
                                        src={firstPhoto}
                                        alt={`Evidence for ${r.trackingRef}`}
                                        className="w-full h-full object-cover"
                                      />
                                      {r.photoUrls.length > 1 && (
                                        <span className="absolute bottom-0.5 right-0.5 px-1 rounded bg-[#0F172A]/85 text-white text-[9px] font-bold leading-tight tabular-nums">
                                          +{r.photoUrls.length - 1}
                                        </span>
                                      )}
                                    </button>
                                  ) : (
                                    <span
                                      className="inline-flex w-16 h-11 rounded-lg bg-[#F8FAFC] border border-[#DCE3E1] items-center justify-center text-[#94A3B8]"
                                      title="No photo attached"
                                    >
                                      <ImageIcon className="w-4 h-4" />
                                    </span>
                                  )}
                                </td>

                                <td className="py-3.5 px-4 whitespace-nowrap align-middle">
                                  <div className="font-mono text-xs font-semibold text-[#0F172A] bg-[#F1F5F4] border border-[#DCE3E1] px-2.5 py-1 rounded-lg inline-block">
                                    {r.trackingRef}
                                  </div>
                                  <div className="text-[11px] text-[#64748B] mt-1 max-w-[160px] truncate">
                                    {r.departmentName ||
                                      r.departmentId ||
                                      "Unassigned Dept"}
                                  </div>
                                </td>

                                <td className="py-3.5 px-4 max-w-md">
                                  <div className="flex items-center gap-2">
                                    <CategoryIcon
                                      category={r.category}
                                      className="w-4 h-4 text-[#F97316] shrink-0"
                                    />
                                    <span className="font-semibold text-[#0F172A] truncate">
                                      {r.category}
                                      {r.subcategory ? ` · ${r.subcategory}` : ""}
                                    </span>
                                    {r.workOrders.length > 0 && (
                                      <span
                                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold border shrink-0 tabular-nums ${
                                          allBlocked
                                            ? "bg-amber-50 text-amber-800 border-amber-200"
                                            : "bg-[#F8FAFC] text-[#475569] border-[#DCE3E1]"
                                        }`}
                                      >
                                        <GitBranch className="w-3 h-3" />
                                        {allBlocked
                                          ? "Blocked"
                                          : `${r.workOrders.length} WO`}
                                      </span>
                                    )}
                                  </div>
                                  <p className="text-xs text-[#475569] line-clamp-1 mt-0.5">
                                    {r.structuredDescription}
                                  </p>
                                  <div className="flex items-center gap-1 text-[11px] text-[#64748B] mt-1">
                                    <MapPin className="w-3 h-3 shrink-0 text-[#94A3B8]" />
                                    <span className="truncate">
                                      {r.locationText || "Location not specified"}
                                    </span>
                                  </div>
                                </td>

                                <td className="py-3.5 px-4 whitespace-nowrap align-middle tabular-nums">
                                  <div className={`text-xs ${deadline.cls}`}>
                                    {deadline.label}
                                  </div>
                                  {deadline.subLabel && (
                                    <div className="text-[11px] text-[#64748B] mt-0.5">
                                      {deadline.subLabel}
                                    </div>
                                  )}
                                </td>

                                <td className="py-3.5 pl-4 pr-6 whitespace-nowrap align-middle">
                                  <div className="flex items-center justify-between gap-3">
                                    <div className="flex flex-col items-start gap-1.5">
                                      <span
                                        className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium border ${statusMeta.badgeClass}`}
                                      >
                                        <span
                                          className={`w-1.5 h-1.5 rounded-full ${statusMeta.dotClass}`}
                                        />
                                        {statusMeta.label}
                                      </span>
                                      <span
                                        className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${priority.cls}`}
                                      >
                                        {priority.label}
                                      </span>
                                    </div>
                                    <ChevronRight className="w-4 h-4 text-[#94A3B8] group-hover:text-[#0F172A] transition-colors shrink-0" />
                                  </div>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </>
                )}
              </section>
            </>
          )}

          {tab === "notifications" && (
            <div className="space-y-5">
              <div>
                <h1 className="font-heading text-2xl sm:text-[26px] font-bold text-[#0F172A]">
                  Notifications
                </h1>
                <p className="text-sm text-[#475569] mt-1">
                  Assignment updates, escalations, and verification alerts for your account.
                </p>
              </div>

              {notifications.length === 0 ? (
                <div className="bg-white rounded-2xl border border-[#DCE3E1] px-6 py-14 text-center space-y-2">
                  <div className="w-11 h-11 rounded-2xl bg-[#F1F5F4] border border-[#DCE3E1] text-[#475569] flex items-center justify-center mx-auto">
                    <Bell className="w-5 h-5" />
                  </div>
                  <p className="text-sm font-semibold text-[#0F172A]">
                    You&apos;re all caught up
                  </p>
                  <p className="text-xs text-[#64748B]">
                    No assignment or escalation notifications yet.
                  </p>
                </div>
              ) : (
                <div className="bg-white rounded-2xl border border-[#DCE3E1] divide-y divide-[#DCE3E1]">
                  {notifications.map((n) => {
                    const matchedReport = reports.find(
                      (r) =>
                        r.trackingRef === n.trackingRef || r.id === n.trackingRef
                    );
                    return (
                      <div
                        key={n.id}
                        className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-start justify-between gap-3 hover:bg-[#F8FAFC] transition-colors"
                      >
                        <div className="space-y-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-semibold text-[#0F172A]">
                              {n.subject || `Update for ${n.trackingRef}`}
                            </span>
                            {n.trackingRef && (
                              <span className="font-mono text-[11px] font-medium px-2 py-0.5 rounded-md bg-[#F1F5F4] border border-[#DCE3E1] text-[#334155]">
                                {n.trackingRef}
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-[#475569] max-w-[70ch]">
                            {n.body}
                          </p>
                        </div>
                        <div className="flex sm:flex-col items-center sm:items-end justify-between gap-2 shrink-0">
                          <span className="text-[11px] text-[#64748B] tabular-nums whitespace-nowrap">
                            {formatDateTime(n.createdAt)}
                          </span>
                          {matchedReport && (
                            <button
                              type="button"
                              onClick={() => {
                                setTab("assigned");
                                openReport(matchedReport);
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#0F172A] text-white text-[11px] font-semibold hover:bg-[#1E293B] transition-colors whitespace-nowrap"
                            >
                              View Report
                              <ChevronRight className="w-3 h-3" />
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {tab === "profile" && (
            <div className="space-y-5 max-w-2xl">
              <div>
                <h1 className="font-heading text-2xl sm:text-[26px] font-bold text-[#0F172A]">
                  Officer Profile
                </h1>
                <p className="text-sm text-[#475569] mt-1">
                  Account identity and field assignment details.
                </p>
              </div>

              <div className="bg-white rounded-2xl border border-[#DCE3E1] divide-y divide-[#DCE3E1]">
                <div className="p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="flex items-center gap-4 min-w-0">
                    <UserAvatar
                      name={displayName}
                      initial={displayInitial}
                      avatarUrl={authUser?.avatarUrl}
                      size="lg"
                    />
                    <div className="min-w-0">
                      <h2 className="text-lg font-bold text-[#0F172A] truncate">
                        {displayName}
                      </h2>
                      <p className="text-sm text-[#475569] truncate">
                        {displayEmail}
                      </p>
                      <span className="mt-2 inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-[#F1F5F4] border border-[#DCE3E1] text-[#0F172A]">
                        <ShieldCheck className="w-3.5 h-3.5 text-[#F97316]" />
                        Escalation Level {officerMeta?.escalationRank ?? 1}
                      </span>
                    </div>
                  </div>
                </div>

                <dl className="p-6 grid grid-cols-1 sm:grid-cols-2 gap-5 text-sm">
                  <div>
                    <dt className="text-xs font-medium text-[#64748B]">
                      Department
                    </dt>
                    <dd className="font-semibold text-[#0F172A] mt-1">
                      {officerMeta?.departmentId || "Assigned per case"}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs font-medium text-[#64748B]">
                      Jurisdiction
                    </dt>
                    <dd className="font-semibold text-[#0F172A] mt-1">
                      {officerMeta?.jurisdiction || "Standard Zone"}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs font-medium text-[#64748B]">
                      Active Assignments
                    </dt>
                    <dd className="font-semibold text-[#0F172A] mt-1 tabular-nums">
                      {queueCounts.active} open · {queueCounts.awaitingReview}{" "}
                      awaiting review
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs font-medium text-[#64748B]">
                      Resolved Cases
                    </dt>
                    <dd className="font-semibold text-[#059669] mt-1 tabular-nums">
                      {queueCounts.resolved}
                    </dd>
                  </div>
                </dl>

                <div className="px-6 py-4 flex flex-wrap items-center justify-between gap-3 bg-[#F8FAFC]/70 rounded-b-2xl">
                  <Link
                    href="/profile"
                    className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#0F172A] hover:text-[#C2410C] transition-colors"
                  >
                    Manage account preferences
                    <ExternalLink className="w-3.5 h-3.5" />
                  </Link>
                  <button
                    type="button"
                    onClick={() => setShowSignOut(true)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[#FECACA] bg-white text-xs font-semibold text-[#DC5252] hover:bg-[#FEE2E2]/60 transition-colors"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    Sign out
                  </button>
                </div>
              </div>
            </div>
          )}
        </main>
      </div>

      {/* Right-hand Slide-Over Detail Drawer */}
      {selected && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-[#0F172A]/40 backdrop-blur-[2px]"
          onClick={() => setSelected(null)}
          role="dialog"
          aria-modal="true"
          aria-labelledby="officer-drawer-title"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-xl h-full bg-white border-l border-[#DCE3E1] shadow-drawer flex flex-col"
          >
            {/* Sticky Drawer Header */}
            <div className="px-5 py-4 border-b border-[#DCE3E1] bg-white flex items-start justify-between gap-3 shrink-0">
              <div className="min-w-0 space-y-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-mono text-xs font-semibold bg-[#F1F5F4] border border-[#DCE3E1] text-[#0F172A] px-2.5 py-0.5 rounded-lg">
                    {selected.trackingRef}
                  </span>
                  {(() => {
                    const meta = getStatusMeta(selected.status);
                    return (
                      <span
                        className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium border ${meta.badgeClass}`}
                      >
                        <span className={`w-1.5 h-1.5 rounded-full ${meta.dotClass}`} />
                        {meta.label}
                      </span>
                    );
                  })()}
                  {(() => {
                    const pri = getPriorityMeta(selected.severity);
                    return (
                      <span
                        className={`px-2 py-0.5 rounded-full text-[11px] font-semibold border ${pri.cls}`}
                      >
                        {pri.label}
                      </span>
                    );
                  })()}
                </div>

                <div>
                  <h2
                    id="officer-drawer-title"
                    className="font-heading text-lg font-bold text-[#0F172A] leading-snug"
                  >
                    {selected.category}
                    {selected.subcategory ? ` · ${selected.subcategory}` : ""}
                  </h2>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-[#64748B] mt-0.5">
                    <span>
                      {selected.departmentName ||
                        selected.departmentId ||
                        "Unassigned Department"}
                    </span>
                    <span className="inline-flex items-center gap-1 tabular-nums">
                      <Clock className="w-3 h-3" />
                      {
                        formatDeadline(
                          selected.assignmentDeadline || selected.slaDueAt,
                          selected.status
                        ).label
                      }
                    </span>
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setSelected(null)}
                aria-label="Close report details"
                className="p-2 rounded-xl text-[#64748B] hover:text-[#0F172A] hover:bg-[#F1F5F4] transition-colors shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Scrollable Body (hairline-divided sections, no nested cards) */}
            <div className="overflow-y-auto flex-1 divide-y divide-[#DCE3E1]">
              {/* Complaint Summary */}
              <section className="px-5 py-5 space-y-3">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-[#64748B]">
                  Complaint Summary
                </h3>
                <p className="text-sm text-[#0F172A] leading-relaxed max-w-[65ch]">
                  {selected.structuredDescription}
                </p>
                {selected.assignmentRemarks && (
                  <div className="rounded-xl bg-[#FFF7ED] border border-[#FED7AA] px-3.5 py-2.5 text-xs text-[#9A3412]">
                    <span className="font-semibold">Admin assignment note: </span>
                    {selected.assignmentRemarks}
                  </div>
                )}
              </section>

              {/* Location */}
              {selected.locationText && (
                <section className="px-5 py-4 flex items-center justify-between gap-3">
                  <div className="flex items-start gap-2.5 min-w-0">
                    <MapPin className="w-4 h-4 text-[#F97316] shrink-0 mt-0.5" />
                    <div className="min-w-0">
                      <h3 className="text-xs font-semibold uppercase tracking-wider text-[#64748B]">
                        Location
                      </h3>
                      <p className="text-sm text-[#0F172A] mt-0.5">
                        {selected.locationText}
                      </p>
                    </div>
                  </div>
                  {selected.lat && selected.lng && (
                    <a
                      href={`https://www.openstreetmap.org/?mlat=${selected.lat}&mlon=${selected.lng}#map=16/${selected.lat}/${selected.lng}`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border border-[#DCE3E1] text-xs font-semibold text-[#0F172A] hover:bg-[#F1F5F4] transition-colors shrink-0"
                    >
                      Open in Map
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                </section>
              )}

              {/* Work Orders */}
              {selected.workOrders.length > 0 && (
                <section className="px-5 py-5 space-y-3">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-[#64748B]">
                    Assigned Work Orders ({selected.workOrders.length})
                  </h3>
                  <ul className="divide-y divide-[#DCE3E1]/80">
                    {selected.workOrders.map((wo) => (
                      <li key={wo.id} className="py-3 first:pt-0 last:pb-0 space-y-1.5">
                        <div className="flex items-start justify-between gap-2">
                          <span className="text-sm font-semibold text-[#0F172A]">
                            {wo.title}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded-full text-[11px] font-semibold border shrink-0 ${getWorkOrderStatusClass(wo.status)}`}
                          >
                            {formatTitleLabel(wo.status)}
                          </span>
                        </div>
                        <p className="text-xs text-[#475569]">{wo.description}</p>
                        {wo.dependencies.length > 0 && (
                          <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">
                            Depends on:{" "}
                            {wo.dependencies
                              .map(
                                (d) =>
                                  `${d.dependsOnWorkOrder.title} (${formatTitleLabel(d.dependsOnWorkOrder.status)})`
                              )
                              .join(", ")}
                          </p>
                        )}
                      </li>
                    ))}
                  </ul>
                </section>
              )}

              {/* Citizen Evidence */}
              {selected.photoUrls.length > 0 && (
                <section className="px-5 py-5 space-y-3">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-[#64748B]">
                    Citizen Evidence ({selected.photoUrls.length})
                  </h3>
                  <div className="flex flex-wrap gap-2.5">
                    {selected.photoUrls.map((url, idx) => (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => setLightboxUrl(url)}
                        className="group relative w-24 h-20 rounded-xl overflow-hidden border border-[#DCE3E1] hover:border-[#0F172A] transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0F172A]"
                        aria-label={`View evidence photo ${idx + 1}`}
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={url}
                          alt={`Evidence ${idx + 1}`}
                          className="w-full h-full object-cover"
                        />
                      </button>
                    ))}
                  </div>
                </section>
              )}

              {/* Field Update Form */}
              {(() => {
                const allWosBlocked =
                  selected.workOrders.length > 0 &&
                  selected.workOrders.every((w) => w.status === "BLOCKED");
                const submitBlocked =
                  allWosBlocked && actionType !== "REQUEST_INFO";

                return (
                  <section className="px-5 py-5 bg-[#F8FAFC]/70">
                    <form onSubmit={handleSubmitUpdate} className="space-y-4">
                      <h3 className="text-xs font-semibold uppercase tracking-wider text-[#0F172A]">
                        Submit Field Update
                      </h3>

                      {allWosBlocked && (
                        <div className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-800 flex items-start gap-2">
                          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                          <span>
                            Your assigned work order is blocked waiting on prerequisite department tasks. You can still request information from the citizen.
                          </span>
                        </div>
                      )}

                      {modalFeedback && (
                        <div
                          className={`rounded-xl px-3.5 py-2.5 text-xs flex items-start gap-2 border ${
                            modalFeedback.type === "ok"
                              ? "bg-[#ECFDF5] text-[#059669] border-[#A7F3D0]"
                              : "bg-[#FEE2E2]/70 text-[#DC5252] border-[#FECACA]"
                          }`}
                        >
                          {modalFeedback.type === "ok" ? (
                            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                          ) : (
                            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                          )}
                          <span>{modalFeedback.text}</span>
                        </div>
                      )}

                      {/* Segmented Action Tabs */}
                      <div
                        className="grid grid-cols-3 bg-[#E2E8F0]/70 p-1 rounded-xl gap-1"
                        role="tablist"
                        aria-label="Field update action"
                      >
                        {(
                          [
                            { id: "UPDATE_PROGRESS", label: "Update Progress" },
                            { id: "REQUEST_INFO", label: "Request Info" },
                            {
                              id: "SUBMIT_COMPLETION",
                              label: "Submit Completion",
                            },
                          ] as const
                        ).map((opt) => {
                          const active = actionType === opt.id;
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              role="tab"
                              aria-selected={active}
                              onClick={() => {
                                setActionType(opt.id);
                                setModalFeedback(null);
                              }}
                              className={`px-2 py-2 rounded-lg text-[11px] sm:text-xs font-semibold transition-colors leading-tight ${
                                active
                                  ? "bg-white text-[#0F172A] shadow-sm"
                                  : "text-[#475569] hover:text-[#0F172A]"
                              }`}
                            >
                              {opt.label}
                            </button>
                          );
                        })}
                      </div>

                      {actionType === "UPDATE_PROGRESS" && (
                        <div className="space-y-1.5">
                          <span className="block text-xs font-medium text-[#475569]">
                            New status
                          </span>
                          <div className="flex flex-wrap gap-2">
                            {(
                              [
                                { id: "ACKNOWLEDGED", label: "Acknowledged" },
                                { id: "IN_PROGRESS", label: "In Progress" },
                                { id: "UNDER_REVIEW", label: "Awaiting Review" },
                              ] as const
                            ).map((st) => {
                              const active = nextStatus === st.id;
                              return (
                                <button
                                  key={st.id}
                                  type="button"
                                  onClick={() => setNextStatus(st.id)}
                                  className={`px-3 py-1.5 rounded-full text-xs font-semibold border transition-colors ${
                                    active
                                      ? "bg-[#0F172A] text-white border-[#0F172A]"
                                      : "bg-white text-[#475569] border-[#DCE3E1] hover:border-[#0F172A]/40 hover:text-[#0F172A]"
                                  }`}
                                >
                                  {st.label}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      <div className="space-y-1.5">
                        <label
                          htmlFor="officer-remarks"
                          className="block text-xs font-medium text-[#475569]"
                        >
                          {actionType === "REQUEST_INFO"
                            ? "Question for citizen"
                            : "Field remarks"}
                        </label>
                        <textarea
                          id="officer-remarks"
                          required
                          rows={3}
                          value={remarks}
                          onChange={(e) => setRemarks(e.target.value)}
                          placeholder={
                            actionType === "REQUEST_INFO"
                              ? "Ask the citizen for missing details..."
                              : "Describe work performed or next steps..."
                          }
                          className="w-full rounded-xl border border-[#DCE3E1] bg-white px-3.5 py-2.5 text-sm text-[#0F172A] placeholder:text-[#64748B] focus:outline-none focus:ring-2 focus:ring-[#0F172A]/15 focus:border-[#0F172A] transition-colors"
                        />
                      </div>

                      {actionType !== "REQUEST_INFO" && (
                        <div className="space-y-3">
                          {actionType === "SUBMIT_COMPLETION" &&
                            selected.evidenceMode &&
                            selected.evidenceMode !== "default" && (
                              <div className="rounded-xl border border-[#FED7AA] bg-[#FFF7ED] px-3 py-2 text-xs text-[#9A3412]">
                                Policy evidence mode:{" "}
                                <span className="font-semibold">
                                  {selected.evidenceMode === "before_after"
                                    ? "Before & after photo required"
                                    : "Descriptive officer work note required (photo optional)"}
                                </span>
                              </div>
                            )}

                          <div className="flex flex-wrap items-center gap-3">
                            <label className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border border-[#DCE3E1] bg-white text-xs font-semibold text-[#0F172A] cursor-pointer hover:bg-[#F1F5F4] transition-colors">
                              {uploadingPhoto ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin text-[#F97316]" />
                              ) : (
                                <Upload className="w-3.5 h-3.5 text-[#F97316]" />
                              )}
                              {uploadingPhoto
                                ? "Uploading photo..."
                                : "Upload after-repair photo"}
                              <input
                                type="file"
                                accept="image/*"
                                disabled={uploadingPhoto}
                                className="hidden"
                                onChange={(e) => {
                                  const f = e.target.files?.[0];
                                  e.target.value = "";
                                  if (f) void handleUploadEvidence(f);
                                }}
                              />
                            </label>

                            {evidenceUrl && (
                              <div className="flex items-center gap-2 bg-white border border-[#A7F3D0] rounded-xl p-1 pr-2">
                                <button
                                  type="button"
                                  onClick={() => setLightboxUrl(evidenceUrl)}
                                  className="w-9 h-9 rounded-lg overflow-hidden shrink-0"
                                  aria-label="Preview uploaded photo"
                                >
                                  {/* eslint-disable-next-line @next/next/no-img-element */}
                                  <img
                                    src={evidenceUrl}
                                    alt="Uploaded repair preview"
                                    className="w-full h-full object-cover"
                                  />
                                </button>
                                <span className="text-xs font-semibold text-[#059669]">
                                  Attached
                                </span>
                                <button
                                  type="button"
                                  onClick={() => setEvidenceUrl("")}
                                  aria-label="Remove uploaded photo"
                                  className="p-1 rounded-md text-[#64748B] hover:text-[#DC5252] hover:bg-[#FEE2E2]/60"
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            )}
                          </div>

                          {actionType === "SUBMIT_COMPLETION" && (
                            <div className="space-y-1.5">
                              <div className="flex items-center justify-between">
                                <span className="text-xs font-medium text-[#475569]">
                                  Capture coordinates (optional)
                                </span>
                                <button
                                  type="button"
                                  onClick={handleUseGps}
                                  disabled={locatingGps}
                                  className="inline-flex items-center gap-1 text-xs font-semibold text-[#C2410C] hover:text-[#9A3412] disabled:opacity-60"
                                >
                                  {locatingGps ? (
                                    <Loader2 className="w-3 h-3 animate-spin" />
                                  ) : (
                                    <Crosshair className="w-3 h-3" />
                                  )}
                                  Use GPS
                                </button>
                              </div>
                              <div className="grid grid-cols-2 gap-2">
                                <input
                                  value={captureLat}
                                  onChange={(e) => setCaptureLat(e.target.value)}
                                  placeholder="Latitude"
                                  aria-label="Capture latitude"
                                  className="rounded-xl border border-[#DCE3E1] bg-white px-3 py-2 text-xs text-[#0F172A] tabular-nums focus:outline-none focus:ring-2 focus:ring-[#0F172A]/15 focus:border-[#0F172A]"
                                />
                                <input
                                  value={captureLng}
                                  onChange={(e) => setCaptureLng(e.target.value)}
                                  placeholder="Longitude"
                                  aria-label="Capture longitude"
                                  className="rounded-xl border border-[#DCE3E1] bg-white px-3 py-2 text-xs text-[#0F172A] tabular-nums focus:outline-none focus:ring-2 focus:ring-[#0F172A]/15 focus:border-[#0F172A]"
                                />
                              </div>
                            </div>
                          )}
                        </div>
                      )}

                      <div className="flex justify-end pt-1">
                        <button
                          type="submit"
                          disabled={submitting || uploadingPhoto || submitBlocked}
                          className={`inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-semibold text-white transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${
                            actionType === "SUBMIT_COMPLETION"
                              ? "bg-[#F97316] hover:bg-[#EA580C]"
                              : "bg-[#0F172A] hover:bg-[#1E293B]"
                          }`}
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
                  </section>
                );
              })()}

              {/* Activity Timeline */}
              {selected.statusUpdates.length > 0 && (
                <section className="px-5 py-5 space-y-3">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-[#64748B]">
                    Activity Timeline
                  </h3>
                  <ol className="space-y-3">
                    {selected.statusUpdates.map((u, idx) => {
                      const statusMeta = getStatusMeta(u.status);
                      const isLast = idx === selected.statusUpdates.length - 1;
                      return (
                        <li key={u.id} className="relative flex gap-3 text-xs">
                          <div className="flex flex-col items-center shrink-0 pt-1">
                            <span
                              className={`w-2 h-2 rounded-full ${statusMeta.dotClass}`}
                            />
                            {!isLast && (
                              <span className="w-px flex-1 bg-[#DCE3E1] mt-1" />
                            )}
                          </div>
                          <div className="pb-1 min-w-0 flex-1 space-y-0.5">
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                              <span className="font-semibold text-[#0F172A]">
                                {statusMeta.label}
                              </span>
                              <span className="text-[#64748B] tabular-nums">
                                {formatDateTime(u.createdAt)}
                              </span>
                            </div>
                            {u.note && (
                              <StatusNoteContent
                                note={u.note}
                                textClassName="text-[#475569] leading-relaxed"
                              />
                            )}
                          </div>
                        </li>
                      );
                    })}
                  </ol>
                </section>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Full-size Evidence Lightbox */}
      {lightboxUrl && (
        <div
          className="fixed inset-0 z-[60] bg-[#0F172A]/85 backdrop-blur-sm flex items-center justify-center p-4 sm:p-8"
          onClick={() => setLightboxUrl(null)}
          role="dialog"
          aria-modal="true"
          aria-label="Evidence photo preview"
        >
          <button
            type="button"
            onClick={() => setLightboxUrl(null)}
            aria-label="Close photo preview"
            className="absolute top-4 right-4 p-2.5 rounded-full bg-white/15 text-white hover:bg-white/25 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={lightboxUrl}
            alt="Full-size evidence preview"
            onClick={(e) => e.stopPropagation()}
            className="max-w-full max-h-[88vh] rounded-2xl object-contain border border-white/15"
          />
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
