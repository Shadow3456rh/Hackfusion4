"use client";

import React, { useState, useEffect, useMemo, useCallback, useRef } from "react";
import { useRouter } from "next/navigation";
import dynamic from "next/dynamic";
import {
  Zap,
  ShieldAlert,
  AlertTriangle,
  Sparkles,
  LogOut,
  Printer,
  ChevronDown,
  ChevronUp,
  MapPin,
  Clock,
  SlidersHorizontal,
  X,
  PanelLeftClose,
  PanelLeftOpen,
  ExternalLink,
  MessageSquareMore,
  CheckCircle2,
  Loader2,
  RefreshCw,
  Image as ImageIcon,
} from "lucide-react";
import { PrintableReportModal } from "@/components/ui/PrintableReport";
import { SignOutConfirmModal } from "@/components/ui/SignOutConfirmModal";
import { extractOfficerInfoRequest } from "@/components/ui/OfficerInfoRequestCard";
import {
  ComposedChart,
  Line,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from "recharts";
import "leaflet/dist/leaflet.css";
import { CategoryIcon } from "@/components/ui/CategoryIcon";
import { CivitasLogo } from "@/components/ui/CivitasLogo";
import { VoiceLoader } from "@/components/ui/VoiceLoader";
import { OutboxPanel } from "@/components/dashboard/OutboxPanel";
import { AdminAccountsPanel } from "@/components/dashboard/AdminAccountsPanel";
import { ReportAssignmentSection } from "@/components/dashboard/ReportAssignmentSection";
import { WorkOrdersSection } from "@/components/dashboard/WorkOrdersSection";
import { RepairVerificationSection } from "@/components/dashboard/RepairVerificationSection";
import { RecurrenceInsightsPanel } from "@/components/dashboard/RecurrenceInsightsPanel";
import { DemoSupportPanel } from "@/components/dashboard/DemoSupportPanel";
import { PolicyManagementPanel } from "@/components/dashboard/PolicyManagementPanel";
import { OfficerPoliciesPanel } from "@/components/dashboard/OfficerPoliciesPanel";
import { MapStyleSwitcher } from "@/components/dashboard/map/MapStyleSwitcher";
import { MapLayersPanel } from "@/components/dashboard/map/MapLayersPanel";
import { MapControlsBar } from "@/components/dashboard/map/MapControlsBar";
import { MapDynamicLegend } from "@/components/dashboard/map/MapDynamicLegend";
import { TrafficFlowCard } from "@/components/dashboard/map/TrafficFlowCard";
import {
  DEFAULT_MAP_LAYERS,
  MAP_STYLE_BY_ID,
  TRAFFIC_REFRESH_INTERVAL_MS,
  getTomTomTileUrl,
  type FlowSegmentInfo,
  type MapLayerState,
  type MapStyleId,
  type TrafficFlowResponse,
  type TrafficIncidentItem,
  type TrafficIncidentsResponse,
} from "@/lib/map/config";
import type L from "leaflet";
import { HumanReviewPanel } from "@/components/dashboard/HumanReviewPanel";
import { SupervisorPanel } from "@/components/dashboard/SupervisorPanel";
import { BREACH_RISK_FORMULA_DOC } from "@/lib/sla/predictor";
import {
  computeIncidentPriority,
  compareIncidentPriority,
  PRIORITY_FORMULA_TOOLTIP,
} from "@/lib/grievances/priority";
import { useCatalog } from "@/lib/hooks/useCatalog";
import { maskProfanity, containsProfanity } from "@/lib/utils/profanity";
import {
  getClientAuthUser,
  signOutSupabase,
  type ClientAuthUser,
} from "@/lib/auth/client-auth";
import {
  getRoleDisplayLabel,
  isAdminRole,
  isOfficerRole,
  isSuperadminRole,
} from "@/lib/auth/roles";

// Dynamic imports for react-leaflet (SSR disabled)
const MapContainer = dynamic(
  () => import("react-leaflet").then((m) => m.MapContainer),
  { ssr: false }
);
const TileLayer = dynamic(
  () => import("react-leaflet").then((m) => m.TileLayer),
  { ssr: false }
);
const CircleMarker = dynamic(
  () => import("react-leaflet").then((m) => m.CircleMarker),
  { ssr: false }
);
const MapCircle = dynamic(
  () => import("react-leaflet").then((m) => m.Circle),
  { ssr: false }
);
const Popup = dynamic(
  () => import("react-leaflet").then((m) => m.Popup),
  { ssr: false }
);
const MapTooltip = dynamic(
  () => import("react-leaflet").then((m) => m.Tooltip),
  { ssr: false }
);
const MapHoverAnchor = dynamic(
  () =>
    import("@/components/dashboard/MapHoverAnchor").then(
      (m) => m.MapHoverAnchor
    ),
  { ssr: false }
);
const Polyline = dynamic(
  () => import("react-leaflet").then((m) => m.Polyline),
  { ssr: false }
);
const MapController = dynamic(
  () =>
    import("@/components/dashboard/map/MapController").then(
      (m) => m.MapController
    ),
  { ssr: false }
);
const HeatmapLayer = dynamic(
  () =>
    import("@/components/dashboard/map/HeatmapLayer").then(
      (m) => m.HeatmapLayer
    ),
  { ssr: false }
);
const WardBoundariesLayer = dynamic(
  () =>
    import("@/components/dashboard/map/WardBoundariesLayer").then(
      (m) => m.WardBoundariesLayer
    ),
  { ssr: false }
);

// ============================================
// Types
// ============================================
type NavTab =
  | "overview"
  | "reports"
  | "human_review"
  | "supervisor"
  | "map"
  | "outbox"
  | "policies"
  | "accounts"
  | "settings";
type StatusFilter =
  | "ALL"
  | "PENDING"
  | "RECEIVED"
  | "ACKNOWLEDGED"
  | "UNDER_REVIEW"
  | "IN_PROGRESS"
  | "RESOLVED"
  | "REOPENED"
  | "CLOSED";
type PriorityFilter = "ALL" | "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
type DateRangeFilter = "ALL" | "TODAY" | "7D" | "30D" | "CUSTOM";
type AssignmentFilter = "ALL" | "ASSIGNED" | "UNASSIGNED";
type IncidentTypeFilter = "ALL" | "INDIVIDUAL" | "CLUSTERED";
type SortOption = "NEWEST" | "OLDEST" | "HIGHEST_PRIORITY" | "MOST_REPORTED";
type UpdatableStatus =
  | "ACKNOWLEDGED"
  | "UNDER_REVIEW"
  | "IN_PROGRESS"
  | "RESOLVED"
  | "REOPENED"
  | "CLOSED";

function toUpdatableStatus(status: string): UpdatableStatus {
  switch (status) {
    case "UNDER_REVIEW":
    case "IN_PROGRESS":
    case "RESOLVED":
    case "REOPENED":
    case "CLOSED":
      return status;
    default:
      return "ACKNOWLEDGED";
  }
}
type TrendRange = "7d" | "30d" | "90d";

interface StatusUpdateItem {
  id: string;
  reportId: string;
  status: string;
  actor?: string;
  note: string | null;
  createdAt: string;
}

interface ImageAnalysisFindingItem {
  index: number;
  url?: string;
  description: string;
  matchesComplaint: boolean;
  confidence: number;
  visibleObjects: string[];
  concernNote?: string | null;
}

interface ImageAnalysisItem {
  overallMatch: "MATCH" | "PARTIAL_MATCH" | "MISMATCH" | "UNABLE_TO_VERIFY";
  confidence: number;
  adminDescription: string;
  verificationSummary: string;
  mismatchReasons: string[];
  images: ImageAnalysisFindingItem[];
  model: string;
  analyzedAt: string;
  label: string;
}

interface RagEvidenceItem {
  grievance_id: string;
  similarity: number;
  category: string;
  subcategory?: string;
  resolution_text: string | null;
  resolution_actor: string;
  ai_auto_closed: boolean;
  sensitive: boolean;
  sensitive_auto_closed_warning: boolean;
  days_to_resolve: number | null;
  citizen_feedback: string | null;
}

interface ReportItem {
  id: string;
  trackingRef: string;
  originalText: string;
  originalLanguage?: string;
  translatedText?: string | null;
  category: string;
  subcategory?: string | null;
  summary?: string | null;
  structuredDescription: string;
  citizenVoiceSummary: string | null;
  locationText: string | null;
  lat?: number | null;
  lng?: number | null;
  address?: string | null;
  durationText?: string | null;
  severity: number;
  urgencyReason?: string | null;
  sentiment?: string | null;
  emotionTags: string[];
  emotionIntensity: string | null;
  abusiveLanguage: boolean;
  escalationFlag: boolean;
  toneRewriteNote: string | null;
  safetyRisk?: boolean;
  needsManualReview?: boolean;
  status: string;
  clusterId?: string | null;
  clusterGeoScore?: number | null;
  clusterGeoDistanceMeters?: number | null;
  clusterTimeScore?: number | null;
  clusterTimeHoursGap?: number | null;
  clusterSemanticScore?: number | null;
  clusterLinkReason?: string | null;
  departmentId?: string | null;
  assigneeId?: string | null;
  assignedOfficerId?: string | null;
  assignmentDeadline?: string | null;
  rejectedAt?: string | null;
  rejectionReason?: string | null;
  escalationLevel?: number;
  humanInterventionRequired?: boolean;
  escalationEvents?: Array<{
    id: string;
    triggerType: string;
    fromLevel: number;
    toLevel: number;
    previousDeadline?: string | null;
    newDeadline?: string | null;
    reason: string;
    createdAt: string;
  }>;
  policyDecision?: string | null;
  policyReason?: string | null;
  policyNote?: string | null;
  appliedPolicyVersionTag?: string | null;
  sensitive?: boolean;
  confidence?: number | null;
  slaDueAt?: string | null;
  breachRisk?: string | null;
  breachRiskScore?: number | null;
  breachRiskLabel?: string;
  breachRiskFormula?: string;
  chronicRecurrence?: boolean;
  slaRisk?: string | null;
  disputeCount?: number;
  identityHidden?: boolean;
  traceId?: string | null;
  traceUrl?: string | null;
  aiSummaryLabel?: string;
  ragEvidence?: RagEvidenceItem[];
  photoUrls: string[];
  imageAnalysis?: ImageAnalysisItem | null;
  createdAt: string;
  updatedAt?: string;
  statusUpdates?: StatusUpdateItem[];
  auditLogs?: Array<{
    id: string;
    actor: string;
    action: string;
    reasoning: string;
    timestamp: string;
  }>;
  cluster?: IncidentItem | null;
}

interface IncidentItem {
  id: string;
  category: string;
  centroidLat: number;
  centroidLng: number;
  reportCount: number;
  maxSeverity: number;
  hasEscalation: boolean;
  firstReportedAt: string;
  lastReportedAt: string;
  status: string;
  aiSummary: string | null;
  reports: ReportItem[];
  isSyntheticReportView?: boolean;
}

interface TrendPoint {
  date: string;
  reports: number;
  incidents: number;
}

// ============================================
// Constants & Formatting Helpers
// ============================================
const DEFAULT_CITY_CENTER: [number, number] = [
  Number(process.env.NEXT_PUBLIC_DEFAULT_LAT ?? 20.5937),
  Number(process.env.NEXT_PUBLIC_DEFAULT_LNG ?? 78.9629),
];

const STATUS_META: Record<
  string,
  { label: string; dotClass: string; badgeClass: string; textClass: string }
> = {
  RECEIVED: {
    label: "Pending",
    dotClass: "bg-gray-400",
    badgeClass: "bg-gray-100 text-gray-700",
    textClass: "text-gray-700",
  },
  ACKNOWLEDGED: {
    label: "Acknowledged",
    dotClass: "bg-blue-500",
    badgeClass: "bg-blue-50 text-blue-700 border border-blue-200",
    textClass: "text-blue-700",
  },
  UNDER_REVIEW: {
    label: "Under Review",
    dotClass: "bg-[#334155]",
    badgeClass: "bg-[#F1F5F9] text-[#334155] border border-[#CBD5E1]",
    textClass: "text-[#334155]",
  },
  IN_PROGRESS: {
    label: "In Progress",
    dotClass: "bg-[#0F172A]",
    badgeClass: "bg-[#F1F5F9] text-[#0F172A] border border-[#CBD5E1]",
    textClass: "text-[#0F172A]",
  },
  REOPENED: {
    label: "Reopened",
    dotClass: "bg-[#DC5252]",
    badgeClass: "bg-[#FEE2E2] text-[#DC5252] border border-[#FECACA]",
    textClass: "text-[#DC5252]",
  },
  RESOLVED: {
    label: "Resolved",
    dotClass: "bg-[#059669]",
    badgeClass: "bg-[#ECFDF5] text-[#059669] border border-[#A7F3D0]",
    textClass: "text-[#059669]",
  },
  CLOSED: {
    label: "Closed",
    dotClass: "bg-[#475569]",
    badgeClass: "bg-slate-100 text-[#475569] border border-[#DCE3E1]",
    textClass: "text-[#475569]",
  },
};

function formatTopicSnippet(text?: string | null): string | null {
  if (!text) return null;
  const cleaned = text.replace(/[_-]+/g, " ").trim();
  if (!cleaned) return null;
  const words = cleaned.split(/\s+/).slice(0, 4).join(" ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function getReportTopicLabel(
  rep: ReportItem,
  categoryLabels: Record<string, string>
): string {
  if (categoryLabels[rep.category]) {
    return categoryLabels[rep.category];
  }
  return (
    formatTopicSnippet(rep.category) ||
    formatTopicSnippet(rep.subcategory) ||
    formatTopicSnippet(rep.summary) ||
    formatTopicSnippet(rep.structuredDescription) ||
    "Civic Issue"
  );
}

function getClusterTopicLabel(
  inc: IncidentItem,
  categoryLabels: Record<string, string>
): string {
  if (categoryLabels[inc.category]) {
    return categoryLabels[inc.category];
  }
  const firstRep = inc.reports[0];
  return (
    formatTopicSnippet(inc.category) ||
    (firstRep && formatTopicSnippet(firstRep.subcategory)) ||
    (firstRep && formatTopicSnippet(firstRep.summary)) ||
    formatTopicSnippet(inc.aiSummary) ||
    (firstRep && formatTopicSnippet(firstRep.structuredDescription)) ||
    "Civic Issue"
  );
}

function getSeverityMeta(severity: number): {
  label: string;
  badgeClass: string;
  hex: string;
} {
  if (severity >= 5) {
    return {
      label: "Critical",
      badgeClass: "bg-red-100 text-red-700 border border-red-200",
      hex: "#DC2626",
    };
  }
  if (severity >= 4) {
    return {
      label: "High",
      badgeClass: "bg-orange-100 text-orange-700 border border-orange-200",
      hex: "#EA580C",
    };
  }
  if (severity === 3) {
    return {
      label: "Medium",
      badgeClass: "bg-amber-100 text-amber-700 border border-amber-200",
      hex: "#F59E0B",
    };
  }
  return {
    label: "Low",
    badgeClass: "bg-green-100 text-green-700 border border-green-200",
    hex: "#22C55E",
  };
}

function getEmotionBadgeClass(tag: string): string {
  const normalized = tag.toLowerCase();
  if (
    normalized.includes("anger") ||
    normalized.includes("outrage") ||
    normalized.includes("furious") ||
    normalized.includes("threat")
  ) {
    return "bg-red-50 text-red-700 border border-red-200";
  }
  if (
    normalized.includes("frustrat") ||
    normalized.includes("urgent") ||
    normalized.includes("urgency") ||
    normalized.includes("annoy")
  ) {
    return "bg-orange-50 text-orange-700 border border-orange-200";
  }
  if (
    normalized.includes("fear") ||
    normalized.includes("desperat") ||
    normalized.includes("anxi") ||
    normalized.includes("panic")
  ) {
    return "bg-purple-50 text-purple-700 border border-purple-200";
  }
  if (normalized.includes("concern") || normalized.includes("worr")) {
    return "bg-amber-50 text-amber-700 border border-amber-200";
  }
  return "bg-slate-100 text-slate-700 border border-slate-200";
}

function formatDateShort(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("en-IN", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function formatDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("en-IN", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function estimateDurationDays(incident: IncidentItem): number {
  const first = new Date(incident.firstReportedAt).getTime();
  const elapsedDays = Number.isNaN(first)
    ? 1
    : Math.max(1, Math.ceil((Date.now() - first) / (1000 * 60 * 60 * 24)));

  // Also inspect citizen-reported durationText if available for a realistic floor
  let reportedDays = 0;
  for (const r of incident.reports) {
    const text = r.durationText?.toLowerCase() || "";
    const numMatch = text.match(/(\d+)/);
    const qty = numMatch ? parseInt(numMatch[1], 10) : 1;
    if (text.includes("month")) reportedDays = Math.max(reportedDays, qty * 30);
    else if (text.includes("week")) reportedDays = Math.max(reportedDays, qty * 7);
    else if (text.includes("day")) reportedDays = Math.max(reportedDays, qty);
  }

  return Math.max(elapsedDays, reportedDays, 1);
}

// Community Impact Score replaced by computeIncidentPriority (src/lib/grievances/priority.ts)

// ============================================
// Main Dashboard Component
// ============================================
export default function AuthorityDashboardPage() {
  const router = useRouter();
  const {
    distinctCategoryNames,
    categoryLabels,
    categoryDepartments,
    departmentNames,
    getCategoryLabel,
  } = useCatalog();
  const [adminUser, setAdminUser] = useState<ClientAuthUser | null>(null);
  const [authChecked, setAuthChecked] = useState(false);

  useEffect(() => {
    let active = true;
    (async () => {
      const supaUser = await getClientAuthUser();
      if (!active) return;
      if (!supaUser) {
        window.location.assign("/login");
        return;
      }
      if (isOfficerRole(supaUser.role)) {
        window.location.assign("/officer");
        return;
      }
      if (!isAdminRole(supaUser.role)) {
        window.location.assign("/");
        return;
      }
      setAdminUser(supaUser);
      setAuthChecked(true);
    })();
    return () => {
      active = false;
    };
  }, []);

  // Navigation & UI state
  const [activeTab, setActiveTab] = useState<NavTab>("overview");
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [sidebarWidth, setSidebarWidth] = useState(220);
  const [isResizingSidebar, setIsResizingSidebar] = useState(false);

  const handleSidebarResizeStart = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      if (sidebarCollapsed) return;
      e.preventDefault();
      setIsResizingSidebar(true);
      const startX = e.clientX;
      const startWidth = sidebarWidth;

      const onMouseMove = (moveEvent: MouseEvent) => {
        const nextWidth = Math.min(340, Math.max(190, startWidth + (moveEvent.clientX - startX)));
        setSidebarWidth(nextWidth);
      };

      const onMouseUp = () => {
        setIsResizingSidebar(false);
        window.removeEventListener("mousemove", onMouseMove);
        window.removeEventListener("mouseup", onMouseUp);
      };

      window.addEventListener("mousemove", onMouseMove);
      window.addEventListener("mouseup", onMouseUp);
    },
    [sidebarCollapsed, sidebarWidth]
  );
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("ALL");
  const [selectedCategories, setSelectedCategories] = useState<string[]>([]);
  const [subcategoryFilter, setSubcategoryFilter] = useState<string>("ALL");
  const [priorityFilter, setPriorityFilter] = useState<PriorityFilter>("ALL");
  const [departmentFilter, setDepartmentFilter] = useState<string>("ALL");
  const [dateRangeFilter, setDateRangeFilter] = useState<DateRangeFilter>("ALL");
  const [customStartDate, setCustomStartDate] = useState("");
  const [customEndDate, setCustomEndDate] = useState("");
  const [locationFilter, setLocationFilter] = useState("");
  const [assignmentFilter, setAssignmentFilter] = useState<AssignmentFilter>("ALL");
  const [incidentTypeFilter, setIncidentTypeFilter] =
    useState<IncidentTypeFilter>("ALL");
  const [sortBy, setSortBy] = useState<SortOption>("NEWEST");
  const [trendRange, setTrendRange] = useState<TrendRange>("30d");
  const [showNotifications, setShowNotifications] = useState(false);
  const [showSearchResults, setShowSearchResults] = useState(false);
  const [searchActiveIdx, setSearchActiveIdx] = useState(0);
  const [notifTab, setNotifTab] = useState<"reports" | "alerts" | "replies">("reports");
  const [readNotifIds, setReadNotifIds] = useState<Record<string, boolean>>({});

  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      const saved = window.localStorage.getItem("civitas_admin_read_notifs");
      if (saved) {
        setReadNotifIds(JSON.parse(saved) as Record<string, boolean>);
      }
    } catch {
      // ignore storage errors
    }
  }, []);
  const [mapSearch, setMapSearch] = useState("");
  const [mapCategoryFilter, setMapCategoryFilter] = useState<string>("ALL");
  const [mapStatusFilter, setMapStatusFilter] = useState<string>("ALL");
  const [mapSeverityFilter, setMapSeverityFilter] = useState<string>("ALL");
  const [mapClusterMode, setMapClusterMode] = useState<"ALL" | "MULTI" | "SINGLE">("ALL");
  const [hoveredMapItem, setHoveredMapItem] = useState<
    | {
        id: string;
        kind: "cluster";
        incident: IncidentItem;
        lat: number;
        lng: number;
        radius: number;
      }
    | {
        id: string;
        kind: "report";
        report: ReportItem;
        lat: number;
        lng: number;
        radius: number;
      }
    | null
  >(null);
  const [hoveredMapCoords, setHoveredMapCoords] = useState<{
    x: number;
    y: number;
    width: number;
    height: number;
  } | null>(null);
  const clearHoveredMapItem = useCallback(() => {
    setHoveredMapItem(null);
    setHoveredMapCoords(null);
  }, []);

  // Enhanced Incident Map state (styles, layers, traffic, controls)
  const tomTomBrowserKey =
    process.env.NEXT_PUBLIC_TOMTOM_API_KEY?.trim() || "";
  const [mapStyle, setMapStyle] = useState<MapStyleId>("standard");
  const [mapLayers, setMapLayers] = useState<MapLayerState>(DEFAULT_MAP_LAYERS);
  const [mapViewportBbox, setMapViewportBbox] = useState<string | null>(null);
  const [trafficIncidents, setTrafficIncidents] = useState<TrafficIncidentItem[]>(
    []
  );
  const [trafficLoading, setTrafficLoading] = useState(false);
  const [trafficError, setTrafficError] = useState<string | null>(null);
  const [trafficLastUpdated, setTrafficLastUpdated] = useState<string | null>(
    null
  );
  const [trafficConfigured, setTrafficConfigured] = useState<boolean>(
    Boolean(tomTomBrowserKey)
  );
  const [flowSegment, setFlowSegment] = useState<FlowSegmentInfo | null>(null);
  const [flowLoading, setFlowLoading] = useState(false);
  const [flowError, setFlowError] = useState<string | null>(null);
  const [wardStatus, setWardStatus] = useState<{
    state: "idle" | "loading" | "ready" | "partial" | "unavailable";
    message: string;
  }>({ state: "idle", message: "" });
  const [isMapFullscreen, setIsMapFullscreen] = useState(false);
  const [isLocatingUser, setIsLocatingUser] = useState(false);
  const [locateError, setLocateError] = useState<string | null>(null);
  const [userLocationPin, setUserLocationPin] = useState<[number, number] | null>(
    null
  );
  const [searchResultPin, setSearchResultPin] = useState<{
    lat: number;
    lng: number;
    label: string;
  } | null>(null);
  const leafletMapRef = useRef<L.Map | null>(null);
  const mapWrapperRef = useRef<HTMLDivElement | null>(null);
  const trafficAbortRef = useRef<AbortController | null>(null);
  const flowAbortRef = useRef<AbortController | null>(null);

  const handleToggleMapLayer = useCallback((key: keyof MapLayerState) => {
    setMapLayers((prev) => {
      const next = { ...prev, [key]: !prev[key] };
      if (key === "liveTraffic" && !next.liveTraffic) {
        setFlowSegment(null);
        setFlowError(null);
      }
      if (key === "civicReports" && !next.civicReports) {
        setHoveredMapItem(null);
        setHoveredMapCoords(null);
      }
      return next;
    });
  }, []);

  const fetchTrafficIncidents = useCallback(
    async (bboxOverride?: string) => {
      const bbox = bboxOverride || mapViewportBbox;
      if (!bbox) return;
      trafficAbortRef.current?.abort();
      const ctrl = new AbortController();
      trafficAbortRef.current = ctrl;
      setTrafficLoading(true);
      setTrafficError(null);

      try {
        const res = await fetch(
          `/api/traffic/incidents?bbox=${encodeURIComponent(bbox)}`,
          { signal: ctrl.signal }
        );
        const data = (await res.json()) as TrafficIncidentsResponse;
        setTrafficConfigured(Boolean(data.configured));
        if (!res.ok || !data.ok) {
          setTrafficError(data.error || "Traffic data unavailable.");
          setTrafficIncidents([]);
        } else {
          setTrafficIncidents(Array.isArray(data.incidents) ? data.incidents : []);
          setTrafficLastUpdated(data.fetchedAt || new Date().toISOString());
          setTrafficError(null);
        }
      } catch (err) {
        if (err instanceof Error && err.name === "AbortError") return;
        setTrafficError("Unable to reach traffic API.");
      } finally {
        setTrafficLoading(false);
      }
    },
    [mapViewportBbox]
  );

  const handleRoadClick = useCallback(
    async (lat: number, lng: number, zoom: number) => {
      flowAbortRef.current?.abort();
      const ctrl = new AbortController();
      flowAbortRef.current = ctrl;
      setFlowLoading(true);
      setFlowError(null);
      setFlowSegment(null);

      try {
        const res = await fetch(
          `/api/traffic/flow?lat=${encodeURIComponent(
            lat.toFixed(5)
          )}&lng=${encodeURIComponent(lng.toFixed(5))}&zoom=${encodeURIComponent(
            String(zoom)
          )}`,
          { signal: ctrl.signal }
        );
        const data = (await res.json()) as TrafficFlowResponse;
        setTrafficConfigured(Boolean(data.configured));
        if (!res.ok || !data.ok) {
          setFlowError(data.error || "Road flow data unavailable.");
        } else if (!data.segment) {
          setFlowError("No road flow data available at this point.");
        } else {
          setFlowSegment(data.segment);
          setTrafficLastUpdated(data.fetchedAt || new Date().toISOString());
        }
      } catch (err) {
        if (err instanceof Error && err.name === "AbortError") return;
        setFlowError("Unable to fetch road flow data.");
      } finally {
        setFlowLoading(false);
      }
    },
    []
  );

  const handleMapBoundsChange = useCallback((bbox: string) => {
    setMapViewportBbox(bbox);
  }, []);

  // Fetch traffic incidents only when the layer is active on the map tab,
  // and refresh every 3 minutes only while tab is visible.
  useEffect(() => {
    const needsIncidents = activeTab === "map" && mapLayers.trafficIncidents;
    if (!needsIncidents || !mapViewportBbox) return;

    fetchTrafficIncidents(mapViewportBbox);

    const interval = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        fetchTrafficIncidents(mapViewportBbox);
      }
    }, TRAFFIC_REFRESH_INTERVAL_MS);

    return () => {
      window.clearInterval(interval);
      trafficAbortRef.current?.abort();
    };
  }, [activeTab, mapLayers.trafficIncidents, mapViewportBbox, fetchTrafficIncidents]);

  // Also refresh timestamp periodically when only liveTraffic tiles are enabled
  useEffect(() => {
    if (activeTab !== "map" || !mapLayers.liveTraffic || !tomTomBrowserKey) {
      return;
    }
    setTrafficConfigured(true);
    setTrafficLastUpdated((prev) => prev || new Date().toISOString());
    const interval = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        setTrafficLastUpdated(new Date().toISOString());
      }
    }, TRAFFIC_REFRESH_INTERVAL_MS);
    return () => window.clearInterval(interval);
  }, [activeTab, mapLayers.liveTraffic, tomTomBrowserKey]);

  // Fullscreen listener + invalidate Leaflet map size
  useEffect(() => {
    const onFsChange = () => {
      const fs = document.fullscreenElement === mapWrapperRef.current;
      setIsMapFullscreen(fs);
      window.setTimeout(() => leafletMapRef.current?.invalidateSize(), 150);
    };
    document.addEventListener("fullscreenchange", onFsChange);
    return () => document.removeEventListener("fullscreenchange", onFsChange);
  }, []);

  const handleToggleMapFullscreen = useCallback(() => {
    const el = mapWrapperRef.current;
    if (!el) return;
    if (document.fullscreenElement === el) {
      void document.exitFullscreen().catch(() => {});
    } else {
      void el.requestFullscreen?.().catch(() => {});
    }
  }, []);

  const handleLocateUser = useCallback(() => {
    if (!navigator.geolocation) {
      setLocateError("Geolocation not supported.");
      return;
    }
    setIsLocatingUser(true);
    setLocateError(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const coords: [number, number] = [
          pos.coords.latitude,
          pos.coords.longitude,
        ];
        setUserLocationPin(coords);
        leafletMapRef.current?.flyTo(coords, 15, { duration: 1.0 });
        setIsLocatingUser(false);
      },
      () => {
        setLocateError("Location permission denied or unavailable.");
        setIsLocatingUser(false);
        window.setTimeout(() => setLocateError(null), 4000);
      },
      { enableHighAccuracy: true, timeout: 8000 }
    );
  }, []);

  // Drawer collapsible sections
  const [drawerLocationOpen, setDrawerLocationOpen] = useState(true);
  const [drawerLinkedOpen, setDrawerLinkedOpen] = useState(false);
  const [drawerTimelineOpen, setDrawerTimelineOpen] = useState(false);

  // Data state
  const [incidents, setIncidents] = useState<IncidentItem[]>([]);
  const [reports, setReports] = useState<ReportItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [fetchError, setFetchError] = useState<string | null>(null);

  // Drawer state
  const [selectedIncident, setSelectedIncident] = useState<IncidentItem | null>(null);
  const [drawerLoading, setDrawerLoading] = useState(false);
  const [revealedQuotes, setRevealedQuotes] = useState<Record<string, boolean>>({});
  const [statusInput, setStatusInput] = useState<UpdatableStatus>("ACKNOWLEDGED");
  const [noteInput, setNoteInput] = useState("");
  const [updatingStatus, setUpdatingStatus] = useState(false);
  const [rejectedView, setRejectedView] = useState(false);
  const [liveSyncConnected, setLiveSyncConnected] = useState(false);
  const [analyzingImageReportId, setAnalyzingImageReportId] = useState<string | null>(null);
  const [unlinkingReportId, setUnlinkingReportId] = useState<string | null>(null);
  const [updateFeedback, setUpdateFeedback] = useState<{
    type: "success" | "error";
    message: string;
  } | null>(null);
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);
  const [showPrintReport, setShowPrintReport] = useState(false);
  const [showSignOutConfirm, setShowSignOutConfirm] = useState(false);

  // Settings tab state
  const [maskProfanityDefault, setMaskProfanityDefault] = useState(true);
  const [autoEscalateAlerts, setAutoEscalateAlerts] = useState(true);
  const [settingsSaved, setSettingsSaved] = useState(false);

  // Sync refs so background updates only run when a real DB change occurs
  const lastSyncSignatureRef = useRef<string | null>(null);
  const sseConnectedRef = useRef(false);

  // Fetch /api/clusters and /api/report (supports silent background refresh with zero UI flicker)
  const loadDashboardData = useCallback(
    async (options?: { silent?: boolean }) => {
      const silent = Boolean(options?.silent);
      if (!silent) {
        setLoading(true);
        setFetchError(null);
      }
      try {
        const reportQuery = rejectedView ? "/api/report?rejected=only" : "/api/report";
        const [clustersRes, reportsRes] = await Promise.all([
          fetch("/api/clusters", { cache: "no-store" }),
          fetch(reportQuery, { cache: "no-store" }),
        ]);

        const [clustersJson, reportsJson] = await Promise.all([
          clustersRes.json().catch(() => ({ success: false, data: [] })),
          reportsRes.json().catch(() => ({ success: false, data: [] })),
        ]);

        if (clustersRes.ok && clustersJson.success && Array.isArray(clustersJson.data)) {
          setIncidents(clustersJson.data);
        }
        if (reportsRes.ok && reportsJson.success && Array.isArray(reportsJson.data)) {
          setReports(reportsJson.data);
        }
        if (!silent && !clustersRes.ok && !reportsRes.ok) {
          setFetchError("Unable to reach dashboard APIs. Showing fallback view.");
        }
      } catch {
        if (!silent) {
          setFetchError("Network error loading live city data.");
        }
      } finally {
        if (!silent) {
          setLoading(false);
        }
      }
    },
    [rejectedView]
  );

  useEffect(() => {
    if (!authChecked) return;
    void loadDashboardData();
  }, [authChecked, loadDashboardData]);

  // Event-driven silent sync: only refreshes when a new report or real DB change occurs
  useEffect(() => {
    if (!authChecked) return;
    let es: EventSource | null = null;
    let sseErrorCount = 0;

    try {
      es = new EventSource("/api/overview/stream");
      es.addEventListener("open", () => {
        sseErrorCount = 0;
        sseConnectedRef.current = true;
        setLiveSyncConnected(true);
      });
      es.addEventListener("snapshot", (ev) => {
        try {
          const payload = JSON.parse((ev as MessageEvent).data || "{}");
          const sig = `${payload.totalReports ?? 0}:${payload.rejectedReports ?? 0}:${payload.lastUpdatedAt ?? "none"}:${payload.lastWorkOrderUpdatedAt ?? "none"}`;
          if (payload.reason === "init" || lastSyncSignatureRef.current === null) {
            lastSyncSignatureRef.current = sig;
            return;
          }
          if (sig !== lastSyncSignatureRef.current) {
            lastSyncSignatureRef.current = sig;
            void loadDashboardData({ silent: true });
          }
        } catch {
          // ignore malformed SSE chunk
        }
      });
      es.addEventListener("error", () => {
        sseConnectedRef.current = false;
        setLiveSyncConnected(false);
        sseErrorCount += 1;
        // On serverless hosts where long-lived SSE closes repeatedly, stop thrashing and rely on lightweight signature checks
        if (sseErrorCount >= 3) {
          es?.close();
          es = null;
        }
      });
    } catch {
      sseConnectedRef.current = false;
      setLiveSyncConnected(false);
    }

    // Lightweight fallback check (only runs when SSE is unavailable AND tab is visible; reloads ONLY on signature change)
    const fallbackTimer = setInterval(async () => {
      if (sseConnectedRef.current || document.visibilityState !== "visible") {
        return;
      }
      try {
        const res = await fetch("/api/overview/version", { cache: "no-store" });
        if (!res.ok) return;
        const json = await res.json();
        const sig = json?.data?.signature as string | undefined;
        if (!sig) return;
        if (lastSyncSignatureRef.current === null) {
          lastSyncSignatureRef.current = sig;
          return;
        }
        if (sig !== lastSyncSignatureRef.current) {
          lastSyncSignatureRef.current = sig;
          void loadDashboardData({ silent: true });
        }
      } catch {
        // ignore transient network failures
      }
    }, 15_000);

    return () => {
      sseConnectedRef.current = false;
      es?.close();
      clearInterval(fallbackTimer);
    };
  }, [authChecked, loadDashboardData]);

  // Open Incident Detail Drawer from an incident or a report row
  const openIncidentDrawer = useCallback(
    async (target: { incident?: IncidentItem; report?: ReportItem }) => {
      setUpdateFeedback(null);
      setNoteInput("");

      const existingClusterId =
        target.incident?.id || target.report?.clusterId || target.report?.cluster?.id;

      // Immediate optimistic display from cached state
      if (target.incident) {
        setSelectedIncident(target.incident);
        setStatusInput(toUpdatableStatus(target.incident.status));
      } else if (target.report) {
        const matched = existingClusterId
          ? incidents.find((inc) => inc.id === existingClusterId)
          : undefined;
        if (matched) {
          setSelectedIncident(matched);
          setStatusInput(toUpdatableStatus(matched.status));
        } else {
          // Unclustered report fallback view
          const synthetic: IncidentItem = {
            id: target.report.id,
            category: target.report.category,
            centroidLat: target.report.lat ?? DEFAULT_CITY_CENTER[0],
            centroidLng: target.report.lng ?? DEFAULT_CITY_CENTER[1],
            reportCount: 1,
            maxSeverity: target.report.severity,
            hasEscalation: target.report.escalationFlag,
            firstReportedAt: target.report.createdAt,
            lastReportedAt: target.report.createdAt,
            status: target.report.status,
            aiSummary:
              target.report.summary || target.report.structuredDescription,
            reports: [target.report],
            isSyntheticReportView: true,
          };
          setSelectedIncident(synthetic);
          setStatusInput(toUpdatableStatus(target.report.status));
        }
      }

      // Fetch full incident details (including full statusUpdates timeline) when cluster ID exists
      if (existingClusterId) {
        setDrawerLoading(true);
        try {
          const res = await fetch(`/api/incidents/${existingClusterId}`, {
            cache: "no-store",
          });
          const json = await res.json();
          if (res.ok && json.success && json.data) {
            setSelectedIncident(json.data);
            setStatusInput(toUpdatableStatus(json.data.status));
          }
        } catch {
          // Keep optimistic data if detail fetch fails
        } finally {
          setDrawerLoading(false);
        }
      }
    },
    [incidents]
  );

  const handleAnalyzeImages = async (reportId: string) => {
    setAnalyzingImageReportId(reportId);
    setUpdateFeedback(null);
    try {
      const res = await fetch(`/api/grievances/${reportId}/analyze-images`, {
        method: "POST",
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || "Image verification failed");
      }
      const nextAnalysis = json.data as ImageAnalysisItem;
      setSelectedIncident((prev) =>
        prev
          ? {
              ...prev,
              reports: prev.reports.map((rep) =>
                rep.id === reportId ? { ...rep, imageAnalysis: nextAnalysis } : rep
              ),
            }
          : prev
      );
      setIncidents((prev) =>
        prev.map((inc) => ({
          ...inc,
          reports: inc.reports.map((rep) =>
            rep.id === reportId ? { ...rep, imageAnalysis: nextAnalysis } : rep
          ),
        }))
      );
      setReports((prev) =>
        prev.map((rep) =>
          rep.id === reportId ? { ...rep, imageAnalysis: nextAnalysis } : rep
        )
      );
      setUpdateFeedback({
        type: "success",
        message: "AI image verification updated for officer review.",
      });
    } catch (err) {
      setUpdateFeedback({
        type: "error",
        message:
          err instanceof Error ? err.message : "Could not analyze uploaded images.",
      });
    } finally {
      setAnalyzingImageReportId(null);
    }
  };

  // Manual Escalate button removed per Phase 2 specification;
  // automatic escalation, dispute reopening, and supervisor intervention remain intact.

  const handleUnlinkReport = async (reportId: string) => {
    if (!selectedIncident || selectedIncident.isSyntheticReportView) return;
    setUnlinkingReportId(reportId);
    setUpdateFeedback(null);
    try {
      const res = await fetch(`/api/incidents/${selectedIncident.id}/unlink`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          reportId,
          userId: adminUser?.email || "dashboard-officer",
          reason: "Officer unlinked grievance from cluster drawer",
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || "Failed to unlink grievance");
      }
      const detailRes = await fetch(`/api/incidents/${selectedIncident.id}`, {
        cache: "no-store",
      });
      const detailJson = await detailRes.json();
      if (detailRes.ok && detailJson.success && detailJson.data) {
        setSelectedIncident(detailJson.data);
      }
      await loadDashboardData({ silent: true });
      setUpdateFeedback({
        type: "success",
        message: "Report unlinked into its own independent incident (audited as HUMAN_OFFICER).",
      });
    } catch (err) {
      setUpdateFeedback({
        type: "error",
        message: err instanceof Error ? err.message : "Could not unlink report.",
      });
    } finally {
      setUnlinkingReportId(null);
    }
  };

  const [drawerOfficerActionMode, setDrawerOfficerActionMode] = useState<
    "NONE" | "REJECT" | "REQUEST_INFO"
  >("NONE");
  const [drawerOfficerReason, setDrawerOfficerReason] = useState("");
  const [drawerOfficerBusy, setDrawerOfficerBusy] = useState(false);

  const handleDrawerOfficerAction = async (
    action: "APPROVE" | "REJECT" | "REQUEST_INFO",
    reason?: string
  ) => {
    const primaryReport = selectedIncident?.reports?.[0];
    if (!primaryReport) return;

    setDrawerOfficerBusy(true);
    setUpdateFeedback(null);
    try {
      const res = await fetch("/api/officer/review", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          reportId: primaryReport.id,
          action,
          userId: adminUser?.email || adminUser?.name || "officer-console",
          reason:
            reason?.trim() ||
            (action === "APPROVE"
              ? "Officer approved complaint routing from Reports view."
              : undefined),
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || "Officer action failed");
      }

      const nextStatus = json.data?.report?.status || selectedIncident.status;
      const nextPolicyReason = json.data?.report?.policyReason ?? null;
      const returnedAudit = json.data?.auditLog as
        | {
            id: string;
            actor: string;
            action: string;
            reasoning: string;
            timestamp: string;
          }
        | undefined;
      setStatusInput(toUpdatableStatus(nextStatus));
      setSelectedIncident((prev) =>
        prev
          ? {
              ...prev,
              status: nextStatus,
              reports: prev.reports.map((r, idx) =>
                idx === 0
                  ? {
                      ...r,
                      status: nextStatus,
                      policyReason: nextPolicyReason ?? r.policyReason,
                      needsManualReview: json.data?.report?.needsManualReview ?? false,
                      ...(returnedAudit
                        ? { auditLogs: [returnedAudit, ...(r.auditLogs ?? [])] }
                        : {}),
                      ...(action === "REQUEST_INFO" && reason?.trim()
                        ? {
                            statusUpdates: [
                              {
                                id: `local-reqinfo-${Date.now()}`,
                                reportId: r.id,
                                status: nextStatus,
                                actor: "HUMAN_OFFICER",
                                note: `More information required: ${reason.trim()}`,
                                createdAt: new Date().toISOString(),
                              },
                              ...(r.statusUpdates ?? []),
                            ],
                          }
                        : {}),
                    }
                  : r
              ),
            }
          : null
      );
      setDrawerOfficerActionMode("NONE");
      setDrawerOfficerReason("");
      await loadDashboardData({ silent: true });
      setUpdateFeedback({
        type: "success",
        message:
          action === "APPROVE"
            ? "Complaint approved."
            : action === "REJECT"
            ? "Complaint rejected and closed."
            : "More information requested.",
      });
    } catch (err) {
      setUpdateFeedback({
        type: "error",
        message: err instanceof Error ? err.message : "Officer action failed.",
      });
    } finally {
      setDrawerOfficerBusy(false);
    }
  };

  const handleStatusUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedIncident) return;

    setUpdatingStatus(true);
    setUpdateFeedback(null);
    try {
      const res = await fetch(`/api/incidents/${selectedIncident.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          status: statusInput,
          note: noteInput.trim() || undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || "Failed to update status");
      }

      if (selectedIncident.isSyntheticReportView) {
        setSelectedIncident((prev) =>
          prev
            ? {
                ...prev,
                status: statusInput,
                reports: prev.reports.map((r) => ({
                  ...r,
                  status: statusInput,
                  statusUpdates: [
                    {
                      id: `local-${Date.now()}`,
                      reportId: r.id,
                      status: statusInput,
                      note: noteInput.trim() || `Status updated to ${statusInput}`,
                      createdAt: new Date().toISOString(),
                    },
                    ...(r.statusUpdates || []),
                  ],
                })),
              }
            : null
        );
      } else {
        // Refresh incident detail & global lists
        const detailRes = await fetch(`/api/incidents/${selectedIncident.id}`, {
          cache: "no-store",
        });
        const detailJson = await detailRes.json();
        if (detailRes.ok && detailJson.success && detailJson.data) {
          setSelectedIncident(detailJson.data);
        }
      }

      await loadDashboardData({ silent: true });
      setNoteInput("");
      setUpdateFeedback({
        type: "success",
        message: `Incident updated to ${STATUS_META[statusInput]?.label || statusInput}.`,
      });
    } catch (err) {
      setUpdateFeedback({
        type: "error",
        message: err instanceof Error ? err.message : "Could not update incident.",
      });
    } finally {
      setUpdatingStatus(false);
    }
  };

  // ============================================
  // Derived KPIs, Chart Data, Filtered Lists
  // ============================================
  const kpiStats = useMemo(() => {
    const hasLiveReports = reports.length > 0;
    const hasLiveIncidents = incidents.length > 0;

    const totalReports = hasLiveReports ? reports.length : 0;
    const pendingReports = hasLiveReports
      ? reports.filter(
          (r) => r.status === "RECEIVED" || r.status === "ACKNOWLEDGED"
        ).length
      : 0;
    const inProgressReports = hasLiveReports
      ? reports.filter((r) => r.status === "IN_PROGRESS").length
      : 0;
    const highPriorityIncidents = hasLiveIncidents
      ? incidents.filter((i) => i.maxSeverity >= 4 || i.hasEscalation).length
      : hasLiveReports
      ? reports.filter((r) => r.severity >= 4 || r.escalationFlag).length
      : 0;
    const resolvedIssues = hasLiveReports
      ? reports.filter((r) => r.status === "RESOLVED").length
      : 0;

    return {
      totalReports,
      pendingReports,
      inProgressReports,
      highPriorityIncidents,
      resolvedIssues,
      isLive: hasLiveReports || hasLiveIncidents,
    };
  }, [reports, incidents]);

  const needsAttentionReports = useMemo(() => {
    const now = Date.now();
    const dayMs = 24 * 60 * 60 * 1000;
    return reports
      .filter((r) => r.status !== "RESOLVED")
      .map((r) => {
        const ageDays = Math.floor(
          (now - new Date(r.createdAt).getTime()) / dayMs
        );
        const isHighPriority = r.severity >= 4 || r.escalationFlag;
        const isUnassigned = r.status === "RECEIVED";
        const isAgeing = ageDays >= 5;
        const slaRiskBand = r.slaRisk || r.breachRisk || "LOW";
        const isHighBreachRisk =
          (r.breachRiskScore ?? 0) >= 0.7 ||
          ["HIGH", "CRITICAL", "BREACHED"].includes(slaRiskBand);
        const reasons: string[] = [];
        if (isHighPriority) reasons.push("High Priority");
        if (isHighBreachRisk) {
          reasons.push(
            r.breachRiskScore != null
              ? `SLA Risk ${r.breachRiskScore.toFixed(2)} (AI-generated, unverified)`
              : `SLA ${slaRiskBand}`
          );
        }
        if (r.chronicRecurrence) reasons.push("Chronic Recurrence");
        if (isUnassigned) reasons.push("Unassigned");
        if (isAgeing) reasons.push(`Ageing ${ageDays}d`);
        return { report: r, ageDays, isHighPriority, isUnassigned, isAgeing, reasons };
      })
      .filter((item) => item.reasons.length > 0)
      .sort((a, b) => {
        if (b.reasons.length !== a.reasons.length) {
          return b.reasons.length - a.reasons.length;
        }
        if (b.report.severity !== a.report.severity) {
          return b.report.severity - a.report.severity;
        }
        return b.ageDays - a.ageDays;
      })
      .slice(0, 6);
  }, [reports]);

  const trendData = useMemo(() => {
    const days = trendRange === "7d" ? 7 : trendRange === "30d" ? 30 : 90;
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const toDayKey = (d: Date) => {
      const y = d.getFullYear();
      const m = String(d.getMonth() + 1).padStart(2, "0");
      const day = String(d.getDate()).padStart(2, "0");
      return `${y}-${m}-${day}`;
    };

    const buckets = new Map<string, TrendPoint>();
    const orderedKeys: string[] = [];

    for (let i = days - 1; i >= 0; i--) {
      const d = new Date(today);
      d.setDate(today.getDate() - i);
      const key = toDayKey(d);
      const label = d.toLocaleDateString("en-US", {
        month: "short",
        day: "2-digit",
      });
      buckets.set(key, { date: label, reports: 0, incidents: 0 });
      orderedKeys.push(key);
    }

    for (const r of reports) {
      const d = new Date(r.createdAt);
      if (Number.isNaN(d.getTime())) continue;
      const bucket = buckets.get(toDayKey(d));
      if (bucket) bucket.reports += 1;
    }

    for (const inc of incidents) {
      const rawDate = inc.firstReportedAt || inc.lastReportedAt;
      if (!rawDate) continue;
      const d = new Date(rawDate);
      if (Number.isNaN(d.getTime())) continue;
      const bucket = buckets.get(toDayKey(d));
      if (bucket) bucket.incidents += 1;
    }

    return orderedKeys.map((k) => buckets.get(k)!);
  }, [trendRange, reports, incidents]);

  const priorityIncidents = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return [...incidents]
      .filter((inc) => inc.status !== "RESOLVED")
      .filter((inc) => {
        if (!q) return true;
        const label = getCategoryLabel(inc.category).toLowerCase();
        const summary = (inc.aiSummary || "").toLowerCase();
        const locMatch = inc.reports.some((r) =>
          (r.locationText || "").toLowerCase().includes(q)
        );
        return label.includes(q) || summary.includes(q) || locMatch;
      })
      .sort(compareIncidentPriority)
      .slice(0, 3);
  }, [incidents, searchQuery, getCategoryLabel]);

  const availableCategoryNames = useMemo(() => {
    const set = new Set<string>(distinctCategoryNames);
    for (const r of reports) {
      const cat = r.category?.trim();
      if (cat) set.add(cat);
    }
    return Array.from(set).sort();
  }, [distinctCategoryNames, reports]);

  const availableSubcategories = useMemo(() => {
    const set = new Set<string>();
    for (const r of reports) {
      if (selectedCategories.length > 0 && !selectedCategories.includes(r.category)) {
        continue;
      }
      if (r.subcategory && r.subcategory.trim()) {
        set.add(r.subcategory.trim());
      }
    }
    return Array.from(set).sort();
  }, [reports, selectedCategories]);

  const availableDepartments = useMemo(() => {
    return departmentNames;
  }, [departmentNames]);

  const clearAllFilters = () => {
    setSearchQuery("");
    setStatusFilter("ALL");
    setSelectedCategories([]);
    setSubcategoryFilter("ALL");
    setPriorityFilter("ALL");
    setDepartmentFilter("ALL");
    setDateRangeFilter("ALL");
    setCustomStartDate("");
    setCustomEndDate("");
    setLocationFilter("");
    setAssignmentFilter("ALL");
    setIncidentTypeFilter("ALL");
    setSortBy("NEWEST");
  };

  const activeFilterChips = useMemo(() => {
    const chips: Array<{ key: string; label: string; onClear: () => void }> = [];
    if (statusFilter !== "ALL") {
      chips.push({
        key: "status",
        label: `Status: ${STATUS_META[statusFilter]?.label || statusFilter}`,
        onClear: () => setStatusFilter("ALL"),
      });
    }
    if (priorityFilter !== "ALL") {
      chips.push({
        key: "priority",
        label: `Priority: ${priorityFilter}`,
        onClear: () => setPriorityFilter("ALL"),
      });
    }
    for (const cat of selectedCategories) {
      chips.push({
        key: `category-${cat}`,
        label: `Category: ${getCategoryLabel(cat)}`,
        onClear: () => {
          setSelectedCategories((prev) => prev.filter((c) => c !== cat));
          setSubcategoryFilter("ALL");
        },
      });
    }
    if (subcategoryFilter !== "ALL") {
      chips.push({
        key: "subcategory",
        label: `Subcategory: ${subcategoryFilter}`,
        onClear: () => setSubcategoryFilter("ALL"),
      });
    }
    if (departmentFilter !== "ALL") {
      chips.push({
        key: "department",
        label: `Dept: ${departmentFilter}`,
        onClear: () => setDepartmentFilter("ALL"),
      });
    }
    if (dateRangeFilter !== "ALL") {
      chips.push({
        key: "date",
        label: `Date: ${dateRangeFilter}`,
        onClear: () => {
          setDateRangeFilter("ALL");
          setCustomStartDate("");
          setCustomEndDate("");
        },
      });
    }
    if (locationFilter.trim()) {
      chips.push({
        key: "location",
        label: `Area: ${locationFilter.trim()}`,
        onClear: () => setLocationFilter(""),
      });
    }
    if (assignmentFilter !== "ALL") {
      chips.push({
        key: "assignment",
        label:
          assignmentFilter === "ASSIGNED" ? "Assigned" : "Unassigned",
        onClear: () => setAssignmentFilter("ALL"),
      });
    }
    if (incidentTypeFilter !== "ALL") {
      chips.push({
        key: "type",
        label:
          incidentTypeFilter === "CLUSTERED"
            ? "Clustered Incidents"
            : "Individual Reports",
        onClear: () => setIncidentTypeFilter("ALL"),
      });
    }
    if (searchQuery.trim()) {
      chips.push({
        key: "search",
        label: `Search: "${searchQuery.trim()}"`,
        onClear: () => setSearchQuery(""),
      });
    }
    return chips;
  }, [
    statusFilter,
    priorityFilter,
    selectedCategories,
    subcategoryFilter,
    departmentFilter,
    dateRangeFilter,
    locationFilter,
    assignmentFilter,
    incidentTypeFilter,
    searchQuery,
    getCategoryLabel,
  ]);

  const filteredReports = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const locQ = locationFilter.trim().toLowerCase();
    const now = new Date();
    const startOfToday = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate()
    ).getTime();
    const dayMs = 24 * 60 * 60 * 1000;

    const filtered = reports.filter((r) => {
      // Status filter
      if (statusFilter === "PENDING") {
        if (r.status !== "RECEIVED" && r.status !== "ACKNOWLEDGED") return false;
      } else if (statusFilter !== "ALL" && r.status !== statusFilter) {
        return false;
      }

      // Priority filter
      if (priorityFilter === "CRITICAL" && r.severity < 5) return false;
      if (priorityFilter === "HIGH" && r.severity !== 4) return false;
      if (priorityFilter === "MEDIUM" && r.severity !== 3) return false;
      if (priorityFilter === "LOW" && r.severity > 2) return false;

      // Category & Subcategory filter
      if (
        selectedCategories.length > 0 &&
        !selectedCategories.includes(r.category)
      ) {
        return false;
      }
      if (
        subcategoryFilter !== "ALL" &&
        (r.subcategory || "").trim() !== subcategoryFilter
      ) {
        return false;
      }

      // Department filter
      if (departmentFilter !== "ALL") {
        const dept =
          categoryDepartments[r.category] || "Assigned Department";
        if (dept !== departmentFilter) return false;
      }

      // Date range filter
      if (dateRangeFilter !== "ALL") {
        const createdMs = new Date(r.createdAt).getTime();
        if (dateRangeFilter === "TODAY" && createdMs < startOfToday) return false;
        if (dateRangeFilter === "7D" && now.getTime() - createdMs > 7 * dayMs)
          return false;
        if (dateRangeFilter === "30D" && now.getTime() - createdMs > 30 * dayMs)
          return false;
        if (dateRangeFilter === "CUSTOM") {
          if (customStartDate) {
            const sMs = new Date(customStartDate).getTime();
            if (!Number.isNaN(sMs) && createdMs < sMs) return false;
          }
          if (customEndDate) {
            const eMs = new Date(customEndDate).getTime() + dayMs - 1;
            if (!Number.isNaN(eMs) && createdMs > eMs) return false;
          }
        }
      }

      // Location / area filter
      if (locQ) {
        const locHay = `${r.locationText || ""} ${r.address || ""}`.toLowerCase();
        if (!locHay.includes(locQ)) return false;
      }

      // Assignment filter
      if (assignmentFilter === "UNASSIGNED" && r.status !== "RECEIVED") {
        return false;
      }
      if (assignmentFilter === "ASSIGNED" && r.status === "RECEIVED") {
        return false;
      }

      // Incident type filter
      const clusterCount = r.cluster?.reportCount ?? 1;
      if (incidentTypeFilter === "CLUSTERED" && clusterCount <= 1) return false;
      if (incidentTypeFilter === "INDIVIDUAL" && clusterCount > 1) return false;

      // Search query
      if (!q) return true;
      const hay = [
        r.trackingRef,
        r.category,
        r.subcategory || "",
        getCategoryLabel(r.category),
        r.structuredDescription,
        r.locationText || "",
        r.address || "",
      ]
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });

    return [...filtered].sort((a, b) => {
      if (sortBy === "OLDEST") {
        return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
      }
      if (sortBy === "HIGHEST_PRIORITY") {
        if (b.severity !== a.severity) return b.severity - a.severity;
        return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
      }
      if (sortBy === "MOST_REPORTED") {
        const countA = a.cluster?.reportCount ?? 1;
        const countB = b.cluster?.reportCount ?? 1;
        if (countB !== countA) return countB - countA;
        return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
      }
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    });
  }, [
    reports,
    statusFilter,
    priorityFilter,
    selectedCategories,
    subcategoryFilter,
    departmentFilter,
    dateRangeFilter,
    customStartDate,
    customEndDate,
    locationFilter,
    assignmentFilter,
    incidentTypeFilter,
    searchQuery,
    sortBy,
    categoryDepartments,
    getCategoryLabel,
  ]);

  const mapCenter = useMemo<[number, number]>(() => {
    const valid = incidents.filter(
      (i) =>
        Number.isFinite(i.centroidLat) &&
        Number.isFinite(i.centroidLng) &&
        i.centroidLat !== 0
    );
    if (valid.length === 0) return DEFAULT_CITY_CENTER;
    const avgLat = valid.reduce((s, i) => s + i.centroidLat, 0) / valid.length;
    const avgLng = valid.reduce((s, i) => s + i.centroidLng, 0) / valid.length;
    return [avgLat, avgLng];
  }, [incidents]);

  const alertNotifications = useMemo(() => {
    return incidents
      .filter(
        (i) =>
          i.reportCount > 0 &&
          i.reports.length > 0 &&
          (i.hasEscalation ||
            i.maxSeverity >= 4 ||
            i.reports.some(
              (r) => (r.breachRiskScore ?? 0) >= 0.7 || r.chronicRecurrence
            ))
      )
      .slice(0, 8);
  }, [incidents]);

  const recentReportNotifications = useMemo(() => {
    return [...reports]
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
      .slice(0, 10);
  }, [reports]);

  const clarificationNotifications = useMemo(() => {
    const list: Array<{
      key: string;
      report: ReportItem;
      question: string;
      reply: string;
      repliedAt: string;
    }> = [];
    for (const r of reports) {
      const info = extractOfficerInfoRequest({
        id: r.id,
        status: r.status,
        policyReason: r.policyReason,
        statusUpdates: r.statusUpdates ?? [],
        auditLogs: r.auditLogs ?? [],
      });
      if (info?.latestReply && info.repliedAt) {
        list.push({
          key: `reply-${r.id}-${info.repliedAt}`,
          report: r,
          question: info.question,
          reply: info.latestReply,
          repliedAt: info.repliedAt,
        });
      }
    }
    return list
      .sort((a, b) => new Date(b.repliedAt).getTime() - new Date(a.repliedAt).getTime())
      .slice(0, 10);
  }, [reports]);

  const markVisibleNotificationsRead = useCallback(() => {
    setReadNotifIds((prev) => {
      const next: Record<string, boolean> = { ...prev };
      recentReportNotifications.forEach((r) => {
        next[r.id] = true;
      });
      alertNotifications.forEach((a) => {
        next[a.id] = true;
      });
      clarificationNotifications.forEach((c) => {
        next[c.key] = true;
      });
      if (typeof window !== "undefined") {
        try {
          window.localStorage.setItem("civitas_admin_read_notifs", JSON.stringify(next));
        } catch {
          // ignore storage quota errors
        }
      }
      return next;
    });
  }, [recentReportNotifications, alertNotifications, clarificationNotifications]);

  useEffect(() => {
    if (showNotifications) {
      markVisibleNotificationsRead();
    }
  }, [showNotifications, markVisibleNotificationsRead]);

  const unreadNotifCount = useMemo(() => {
    const newReports = recentReportNotifications.filter(
      (r) => !readNotifIds[r.id]
    ).length;
    const unreadAlerts = alertNotifications.filter(
      (a) => !readNotifIds[a.id]
    ).length;
    const unreadReplies = clarificationNotifications.filter(
      (c) => !readNotifIds[c.key]
    ).length;
    return newReports + unreadAlerts + unreadReplies;
  }, [recentReportNotifications, alertNotifications, clarificationNotifications, readNotifIds]);

  const liveSearchResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return { clusters: [] as IncidentItem[], reports: [] as ReportItem[] };

    const matchingClusters = incidents
      .filter((inc) => {
        if (inc.reportCount < 2) return false;
        const cat = getCategoryLabel(inc.category).toLowerCase();
        const summary = (inc.aiSummary || "").toLowerCase();
        const loc = inc.reports.some((r) =>
          (r.locationText || "").toLowerCase().includes(q)
        );
        const ref = inc.reports.some((r) =>
          r.trackingRef.toLowerCase().includes(q)
        );
        return cat.includes(q) || summary.includes(q) || loc || ref;
      })
      .slice(0, 3);

    const matchingReports = reports
      .filter((r) => {
        const cat = getCategoryLabel(r.category).toLowerCase();
        const hay = `${r.trackingRef} ${cat} ${r.subcategory || ""} ${
          r.locationText || ""
        } ${r.summary || ""} ${r.structuredDescription}`.toLowerCase();
        return hay.includes(q);
      })
      .slice(0, 6);

    return { clusters: matchingClusters, reports: matchingReports };
  }, [searchQuery, incidents, reports, getCategoryLabel]);

  const flatSearchResults = useMemo(() => {
    const combined: Array<
      | { kind: "cluster"; item: IncidentItem }
      | { kind: "report"; item: ReportItem }
    > = [
      ...liveSearchResults.clusters.map((item) => ({
        kind: "cluster" as const,
        item,
      })),
      ...liveSearchResults.reports.map((item) => ({
        kind: "report" as const,
        item,
      })),
    ];
    return combined;
  }, [liveSearchResults]);

  useEffect(() => {
    setSearchActiveIdx(0);
  }, [searchQuery]);

  const filteredMapIncidents = useMemo(() => {
    const q = mapSearch.trim().toLowerCase();
    return incidents.filter((inc) => {
      if (inc.reportCount === 0 || inc.reports.length === 0) {
        return false;
      }
      if (mapCategoryFilter !== "ALL" && inc.category !== mapCategoryFilter) {
        return false;
      }
      if (mapStatusFilter !== "ALL" && inc.status !== mapStatusFilter) {
        return false;
      }
      if (mapSeverityFilter === "CRITICAL" && inc.maxSeverity < 5) return false;
      if (mapSeverityFilter === "HIGH" && inc.maxSeverity < 4) return false;
      if (mapSeverityFilter === "MEDIUM" && inc.maxSeverity !== 3) return false;
      if (mapSeverityFilter === "LOW" && inc.maxSeverity > 2) return false;

      if (mapClusterMode === "MULTI" && inc.reportCount <= 1) return false;
      if (mapClusterMode === "SINGLE" && inc.reportCount > 1) return false;

      if (q) {
        const matchesSummary = (inc.aiSummary || "").toLowerCase().includes(q);
        const matchesCategory = getCategoryLabel(inc.category)
          .toLowerCase()
          .includes(q);
        const matchesReport = inc.reports.some(
          (r) =>
            r.trackingRef.toLowerCase().includes(q) ||
            (r.locationText || "").toLowerCase().includes(q) ||
            r.structuredDescription.toLowerCase().includes(q)
        );
        if (!matchesSummary && !matchesCategory && !matchesReport) return false;
      }

      return true;
    });
  }, [
    incidents,
    mapSearch,
    mapCategoryFilter,
    mapStatusFilter,
    mapSeverityFilter,
    mapClusterMode,
    getCategoryLabel,
  ]);

  // All photos & timeline updates for the open Incident Detail Drawer
  const drawerPhotos = useMemo(() => {
    if (!selectedIncident) return [];
    const urls: string[] = [];
    for (const r of selectedIncident.reports) {
      if (Array.isArray(r.photoUrls)) {
        for (const url of r.photoUrls) {
          if (url && !urls.includes(url)) urls.push(url);
        }
      }
    }
    return urls;
  }, [selectedIncident]);

  const drawerTimeline = useMemo(() => {
    if (!selectedIncident) return [];
    const entries: Array<StatusUpdateItem & { trackingRef: string }> = [];
    for (const r of selectedIncident.reports) {
      if (Array.isArray(r.statusUpdates)) {
        for (const su of r.statusUpdates) {
          entries.push({ ...su, trackingRef: r.trackingRef });
        }
      }
    }
    if (entries.length === 0) {
      entries.push({
        id: "initial",
        reportId: selectedIncident.id,
        status: selectedIncident.status,
        actor: "AI_SYSTEM",
        note: "Incident cluster created from citizen submission",
        createdAt: selectedIncident.firstReportedAt,
        trackingRef: selectedIncident.reports[0]?.trackingRef || "CLUSTER",
      });
    }
    return entries.sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
  }, [selectedIncident]);

  const drawerImpact = useMemo(() => {
    if (!selectedIncident) return null;
    return {
      ...computeIncidentPriority(selectedIncident),
      durationDays: estimateDurationDays(selectedIncident),
    };
  }, [selectedIncident]);

  // ============================================
  // Render Helpers
  // ============================================
  const navRef = useRef<HTMLElement | null>(null);
  const [navPillStyle, setNavPillStyle] = useState<{ top: number; height: number }>({
    top: 14,
    height: 40,
  });

  useEffect(() => {
    const navEl = navRef.current;
    if (!navEl) return;
    const activeBtn = navEl.querySelector<HTMLButtonElement>(
      `button[data-nav-id="${activeTab}"]`
    );
    if (activeBtn) {
      setNavPillStyle({
        top: activeBtn.offsetTop,
        height: activeBtn.offsetHeight,
      });
    }
  }, [activeTab, sidebarCollapsed, mobileMenuOpen, reports.length, incidents.length]);

  const navItems: Array<{
    id: NavTab;
    label: string;
    badge?: number;
    icon: React.ReactNode;
  }> = [
    {
      id: "overview",
      label: "Overview",
      icon: (
        <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={2}
            d="M4 6a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2H6a2 2 0 01-2-2V6zM14 6a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2h-2a2 2 0 01-2-2V6zM4 16a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2H6a2 2 0 01-2-2v-2zM14 16a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2h-2a2 2 0 01-2-2v-2z"
          />
        </svg>
      ),
    },
    {
      id: "reports",
      label: "Reports",
      badge: reports.length > 0 ? reports.length : undefined,
      icon: (
        <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={2}
            d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"
          />
        </svg>
      ),
    },
    {
      id: "human_review",
      label: "Human Review",
      badge: reports.filter(
        (r) =>
          r.needsManualReview ||
          r.policyDecision === "HUMAN_REVIEW" ||
          r.status === "UNDER_REVIEW" ||
          r.status === "REOPENED" ||
          (r.disputeCount ?? 0) > 0
      ).length || undefined,
      icon: <ShieldAlert className="w-4 h-4" />,
    },
    ...(isSuperadminRole(adminUser?.role)
      ? [
          {
            id: "supervisor" as const,
            label: "Supervisor SLA",
            badge:
              reports.filter(
                (r) =>
                  r.status !== "RESOLVED" &&
                  r.status !== "CLOSED" &&
                  ((r.breachRiskScore ?? 0) >= 0.7 || r.chronicRecurrence)
              ).length || undefined,
            icon: <AlertTriangle className="w-4 h-4" />,
          },
        ]
      : []),
    {
      id: "map",
      label: "Incident Map",
      badge:
        incidents.filter((i) => i.reportCount >= 2).length > 0
          ? incidents.filter((i) => i.reportCount >= 2).length
          : undefined,
      icon: (
        <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={2}
            d="M9 20l-5.447-2.724A1 1 0 013 16.382V5.618a1 1 0 011.447-.894L9 7m0 13l6-3m-6 3V7m6 10l4.553 2.276A1 1 0 0021 18.382V7.618a1 1 0 00-.553-.894L15 4m0 13V4m0 0L9 7"
          />
        </svg>
      ),
    },
    {
      id: "outbox",
      label: "System Activity",
      icon: (
        <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={2}
            d="M20 13V6a2 2 0 00-2-2H6a2 2 0 00-2 2v7m16 0v5a2 2 0 01-2 2H6a2 2 0 01-2-2v-5m16 0h-2.586a1 1 0 00-.707.293l-2.414 2.414a1 1 0 01-.707.293h-3.172a1 1 0 01-.707-.293l-2.414-2.414A1 1 0 006.586 13H4"
          />
        </svg>
      ),
    },
    {
      id: "policies",
      label: isSuperadminRole(adminUser?.role)
        ? "Policy & Configuration"
        : "Active Department Policies",
      icon: (
        <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={2}
            d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z"
          />
        </svg>
      ),
    },
    ...(isSuperadminRole(adminUser?.role)
      ? [
          {
            id: "accounts" as const,
            label: "Admin Accounts",
            icon: (
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0z"
                />
              </svg>
            ),
          },
        ]
      : []),
    {
      id: "settings",
      label: "Settings",
      icon: (
        <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={2}
            d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z"
          />
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={2}
            d="M15 12a3 3 0 11-6 0 3 3 0 016 0z"
          />
        </svg>
      ),
    },
  ];

  const renderReportsTable = (maxRows?: number) => {
    const rows = maxRows ? filteredReports.slice(0, maxRows) : filteredReports;

    return (
      <div className="bg-white rounded-2xl shadow-card border border-gray-100 overflow-hidden">
        {/* Header & Filter Tabs */}
        <div className="px-6 py-4 border-b border-gray-100 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h2 className="font-heading text-lg font-bold text-gray-900">
              Recent Reports
            </h2>
            <p className="text-xs text-gray-500 font-body">
              {filteredReports.length} citizen submission
              {filteredReports.length === 1 ? "" : "s"} matching current filters
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 bg-cream-200/80 p-1 rounded-xl">
            {(
              [
                { id: "ALL", label: "All" },
                { id: "PENDING", label: "Pending" },
                { id: "IN_PROGRESS", label: "In Progress" },
                { id: "RESOLVED", label: "Resolved" },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                onClick={() => {
                  setRejectedView(false);
                  setStatusFilter(tab.id);
                }}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${
                  !rejectedView && statusFilter === tab.id
                    ? "bg-brand-500 text-white shadow-sm"
                    : "text-gray-600 hover:text-gray-900 hover:bg-white/60"
                }`}
              >
                {tab.label}
              </button>
            ))}
            <button
              type="button"
              onClick={() => {
                setRejectedView((v) => !v);
                setStatusFilter("ALL");
              }}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${
                rejectedView
                  ? "bg-red-600 text-white shadow-sm"
                  : "text-red-700 hover:bg-red-50"
              }`}
              title="Toggle backend-filtered rejected reports"
            >
              Rejected
            </button>
            <span
              className={`ml-1 px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                liveSyncConnected
                  ? "bg-[#119B78]/15 text-[#119B78]"
                  : "bg-gray-100 text-gray-500"
              }`}
            >
              {liveSyncConnected ? "Live" : "Sync"}
            </span>
          </div>
        </div>

        {/* Table */}
        {loading ? (
          <div className="p-6 space-y-3">
            {[1, 2, 3, 4].map((i) => (
              <div
                key={i}
                className="h-12 bg-cream-200/70 rounded-xl animate-pulse"
              />
            ))}
          </div>
        ) : rows.length === 0 ? (
          <div className="p-10 text-center">
            <div className="w-12 h-12 rounded-2xl bg-cream-200 text-brand-500 flex items-center justify-center mx-auto mb-3">
              <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"
                />
              </svg>
            </div>
            <p className="text-sm font-medium text-gray-800">
              No reports match your filters
            </p>
            <p className="text-xs text-gray-500 mt-1">
              Try clearing the search query or switching to &ldquo;All&rdquo; status.
            </p>
          </div>
        ) : (
          <>
          {/* Mobile Card List */}
          <div className="md:hidden divide-y divide-gray-100">
            {rows.map((report) => {
              const statusMeta =
                STATUS_META[report.status] || STATUS_META.RECEIVED;
              const sevMeta = getSeverityMeta(report.severity);

              return (
                <div
                  key={report.id}
                  onClick={() => openIncidentDrawer({ report })}
                  className="p-4 hover:bg-cream-100/70 transition-colors cursor-pointer space-y-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-xs font-semibold text-gray-800">
                      {report.trackingRef}
                    </span>
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium ${statusMeta.badgeClass}`}
                      >
                        <span
                          className={`w-1.5 h-1.5 rounded-full ${statusMeta.dotClass}`}
                        />
                        {statusMeta.label}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${sevMeta.badgeClass}`}
                      >
                        {sevMeta.label}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-start gap-2.5">
                    {Array.isArray(report.photoUrls) && report.photoUrls.length > 0 ? (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setLightboxUrl(report.photoUrls[0]);
                        }}
                        className="relative w-14 h-10 rounded-lg overflow-hidden border border-[#DCE3E1] bg-[#F8FAFC] shrink-0"
                        title="Preview evidence photo"
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={report.photoUrls[0]}
                          alt="Evidence thumbnail"
                          className="w-full h-full object-cover"
                        />
                        {report.photoUrls.length > 1 && (
                          <span className="absolute bottom-0.5 right-0.5 px-1 rounded bg-[#0F172A]/80 text-white text-[9px] font-bold">
                            +{report.photoUrls.length - 1}
                          </span>
                        )}
                      </button>
                    ) : (
                      <span className="mt-0.5 shrink-0">
                        <CategoryIcon category={report.category} className="w-4 h-4 text-brand-500" />
                      </span>
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium text-gray-900">
                        {getReportTopicLabel(report, categoryLabels)}
                      </p>
                      <p className="text-xs text-gray-500 line-clamp-2 mt-0.5">
                        {report.structuredDescription}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center justify-between text-[11px] text-gray-500 pt-1">
                    <span className="truncate max-w-[180px]">
                      {report.locationText || "Location pinned"} • {formatDateTime(report.createdAt)}
                    </span>
                    <span className="font-semibold text-brand-500 shrink-0">
                      View →
                    </span>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Desktop Table */}
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-cream-100/80 border-b border-gray-100 text-[11px] uppercase tracking-wider text-gray-500 font-semibold">
                  <th className="py-3 pl-6 pr-3">Evidence</th>
                  <th className="py-3 px-4">Report ID</th>
                  <th className="py-3 px-4">Issue Summary</th>
                  <th className="py-3 px-4">Cluster</th>
                  <th className="py-3 px-6">Status &amp; Priority</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 text-sm">
                {rows.map((report) => {
                  const statusMeta =
                    STATUS_META[report.status] || STATUS_META.RECEIVED;
                  const sevMeta = getSeverityMeta(report.severity);

                  return (
                    <tr
                      key={report.id}
                      onClick={() => openIncidentDrawer({ report })}
                      className="hover:bg-cream-100/60 transition-colors cursor-pointer group"
                    >
                      <td className="py-3.5 pl-6 pr-3 whitespace-nowrap">
                        {Array.isArray(report.photoUrls) && report.photoUrls.length > 0 ? (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setLightboxUrl(report.photoUrls[0]);
                            }}
                            className="group/thumb relative w-16 h-11 rounded-lg overflow-hidden border border-[#DCE3E1] bg-[#F8FAFC] hover:border-[#0F172A] transition-colors block"
                            title="Click to preview evidence photo"
                          >
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                              src={report.photoUrls[0]}
                              alt="Evidence thumbnail"
                              className="w-full h-full object-cover group-hover/thumb:scale-105 transition-transform duration-200"
                            />
                            {report.photoUrls.length > 1 && (
                              <span className="absolute bottom-0.5 right-0.5 px-1 rounded bg-[#0F172A]/80 text-white text-[9px] font-bold leading-tight">
                                +{report.photoUrls.length - 1}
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

                      <td className="py-3.5 px-4 whitespace-nowrap">
                        <div className="flex flex-col gap-1">
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-xs font-semibold text-gray-800 bg-cream-200 px-2.5 py-1 rounded-lg">
                              {report.trackingRef}
                            </span>
                            {report.escalationFlag && (
                              <span
                                title="Escalation Flagged"
                                className="w-2 h-2 rounded-full bg-red-500 animate-pulse"
                              />
                            )}
                          </div>
                          <div className="flex items-center gap-1">
                            {(report.disputeCount ?? 0) > 0 && (
                              <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-purple-100 text-purple-800">
                                Disputed ×{report.disputeCount}
                              </span>
                            )}
                            {(report.sensitive || report.identityHidden) && (
                              <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-red-50 text-red-700 border border-red-200">
                                Sensitive
                              </span>
                            )}
                          </div>
                        </div>
                      </td>

                      <td className="py-3.5 px-4 max-w-md">
                        <div className="flex items-start gap-2.5">
                          <CategoryIcon category={report.category} className="w-4 h-4 text-brand-500 shrink-0 mt-0.5" />
                          <div className="min-w-0 space-y-0.5">
                            <p className="font-medium text-gray-900 truncate group-hover:text-brand-600 transition-colors">
                              {getReportTopicLabel(report, categoryLabels)}
                            </p>
                            <p className="text-xs text-gray-500 truncate">
                              {report.summary || report.structuredDescription}
                            </p>
                          </div>
                        </div>
                      </td>

                      <td className="py-3.5 px-4 whitespace-nowrap text-xs text-gray-700">
                        {report.cluster && report.cluster.reportCount > 1 ? (
                          <span className="px-2.5 py-0.5 rounded-full bg-brand-50 text-brand-700 border border-brand-200 font-semibold text-[11px]">
                            {report.cluster.reportCount} reports
                          </span>
                        ) : (
                          <span className="text-gray-400">Single</span>
                        )}
                      </td>

                      <td className="py-3.5 px-6 whitespace-nowrap">
                        <div className="flex items-center justify-between gap-3">
                          <div className="flex items-center gap-2">
                            <span
                              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium ${statusMeta.badgeClass}`}
                            >
                              <span
                                className={`w-1.5 h-1.5 rounded-full ${statusMeta.dotClass}`}
                              />
                              {statusMeta.label}
                            </span>
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${sevMeta.badgeClass}`}
                            >
                              {sevMeta.label}
                            </span>
                          </div>
                          <ExternalLink
                            className="w-4 h-4 text-gray-400 group-hover:text-brand-500 transition-colors shrink-0"
                            aria-label="Open report"
                          />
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
      </div>
    );
  };

  if (!authChecked) {
    return (
      <div className="min-h-screen bg-cream-100 flex items-center justify-center">
        <VoiceLoader size="lg" label="Loading Authority Dashboard..." />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-cream-100 text-gray-900 font-body flex">
      {/* Mobile Sidebar Backdrop */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/30 backdrop-blur-[1px] md:hidden"
          onClick={() => setMobileMenuOpen(false)}
        />
      )}

      {/* ============================================ */}
      {/* LEFT SIDEBAR (~210px wide, white/cream bg)   */}
      {/* ============================================ */}
      <aside
        style={!sidebarCollapsed ? { width: `${sidebarWidth}px` } : undefined}
        className={`fixed md:sticky top-0 left-0 self-start z-50 h-dvh md:h-screen overflow-y-auto shrink-0 bg-[#0F172A] text-white border-r border-white/10 flex flex-col justify-between max-w-[82vw] md:max-w-none ${
          isResizingSidebar ? "" : "transition-all duration-200 ease-out"
        } ${
          sidebarCollapsed ? "w-[212px] md:w-[76px]" : "w-[212px]"
        } ${
          mobileMenuOpen ? "translate-x-0" : "-translate-x-full md:translate-x-0"
        }`}
      >
        {!sidebarCollapsed && (
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize sidebar"
            onMouseDown={handleSidebarResizeStart}
            className="hidden md:block absolute top-0 right-0 w-1.5 h-full cursor-col-resize hover:bg-white/20 active:bg-[#F97316]/70 transition-colors z-20"
            title="Drag to resize sidebar"
          />
        )}
        <div>
          {/* Logo Header (no external nav links for admin) */}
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
              <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M6 18L18 6M6 6l12 12"
                />
              </svg>
            </button>
          </div>

          {/* Navigation Items with Sliding Active Indicator */}
          <nav ref={navRef} className="relative p-3.5 space-y-1.5" aria-label="Dashboard navigation">
            <span
              aria-hidden="true"
              className="pointer-events-none absolute left-3.5 right-3.5 rounded-xl bg-[#1E293B] border border-white/10 shadow-sm transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]"
              style={{
                top: `${navPillStyle.top}px`,
                height: `${navPillStyle.height}px`,
              }}
            />
            {navItems.map((item) => {
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  data-nav-id={item.id}
                  type="button"
                  onClick={() => {
                    setActiveTab(item.id);
                    setMobileMenuOpen(false);
                  }}
                  title={sidebarCollapsed ? item.label : undefined}
                  className={`relative z-10 w-full flex items-center rounded-xl text-sm font-medium transition-colors duration-200 ${
                    sidebarCollapsed
                      ? "justify-between md:justify-center px-3.5 md:px-2.5 py-2.5"
                      : "justify-between px-3.5 py-2.5"
                  } ${
                    isActive
                      ? "text-white font-semibold"
                      : "text-[#CBD5E1] hover:bg-white/5 hover:text-white"
                  }`}
                >
                  <span className="flex items-center gap-2.5">
                    {item.icon}
                    <span className={sidebarCollapsed ? "md:hidden" : ""}>
                      {item.label}
                    </span>
                  </span>
                  {item.badge !== undefined && (
                    <span
                      className={`text-[11px] font-semibold px-2 py-0.5 rounded-full ${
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

        {/* Bottom Tagline + City Illustration Container */}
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

      {/* ============================================ */}
      {/* MAIN CONTENT SHELL                           */}
      {/* ============================================ */}
      <div className="flex-1 min-w-0 flex flex-col bg-[#F1F5F4]">
        {/* TOP BAR */}
        <header className="sticky top-0 z-30 h-16 bg-white/95 backdrop-blur-md border-b border-[#DCE3E1] px-3 sm:px-8 flex items-center justify-between gap-2 sm:gap-4">
          <div className="flex items-center gap-2 sm:gap-3 flex-1 min-w-0 max-w-md">
            {/* Mobile Hamburger */}
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="md:hidden p-2 rounded-xl text-gray-700 hover:bg-cream-200 transition-colors"
              aria-label="Open navigation menu"
            >
              <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M4 6h16M4 12h16M4 18h16"
                />
              </svg>
            </button>

            {/* Search Input + Live Results Popup */}
            <div className="relative flex-1">
              <svg
                className="w-4 h-4 text-gray-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"
                />
              </svg>
              <input
                type="text"
                value={searchQuery}
                onFocus={() => setShowSearchResults(true)}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setShowSearchResults(true);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    setShowSearchResults(false);
                    return;
                  }
                  if (!showSearchResults || flatSearchResults.length === 0) return;
                  if (e.key === "ArrowDown") {
                    e.preventDefault();
                    setSearchActiveIdx((prev) =>
                      prev + 1 < flatSearchResults.length ? prev + 1 : 0
                    );
                  } else if (e.key === "ArrowUp") {
                    e.preventDefault();
                    setSearchActiveIdx((prev) =>
                      prev - 1 >= 0 ? prev - 1 : flatSearchResults.length - 1
                    );
                  } else if (e.key === "Enter") {
                    e.preventDefault();
                    const chosen = flatSearchResults[searchActiveIdx] || flatSearchResults[0];
                    if (chosen) {
                      setShowSearchResults(false);
                      if (chosen.kind === "cluster") {
                        openIncidentDrawer({ incident: chosen.item });
                      } else {
                        openIncidentDrawer({ report: chosen.item });
                      }
                    }
                  }
                }}
                placeholder="Search reports, clusters, locations..."
                className="w-full pl-10 pr-8 py-2 bg-cream-100 border border-orange-100 rounded-xl text-sm text-gray-900 placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-brand-500/40 focus:border-brand-500 transition-all"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery("");
                    setShowSearchResults(false);
                  }}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-700 text-xs px-1"
                  aria-label="Clear search"
                >
                  ✕
                </button>
              )}

              {showSearchResults && searchQuery.trim().length > 0 && (
                <>
                  <div
                    className="fixed inset-0 z-40"
                    onClick={() => setShowSearchResults(false)}
                    aria-hidden="true"
                  />
                  <div className="fixed inset-x-3 top-[4.25rem] sm:inset-x-auto sm:absolute sm:left-0 sm:right-0 sm:top-full sm:mt-2 bg-white rounded-2xl shadow-drawer border border-orange-100 py-2 z-50 max-h-96 overflow-y-auto">
                    {flatSearchResults.length === 0 ? (
                      <p className="px-4 py-4 text-xs text-gray-500 text-center">
                        No matching reports or clusters for &ldquo;{searchQuery.trim()}&rdquo;.
                      </p>
                    ) : (
                      <div className="divide-y divide-gray-100">
                        {flatSearchResults.map((entry, idx) => {
                          const isActive = idx === searchActiveIdx;
                          if (entry.kind === "cluster") {
                            const inc = entry.item;
                            return (
                              <button
                                key={`sr-cluster-${inc.id}`}
                                type="button"
                                onMouseEnter={() => setSearchActiveIdx(idx)}
                                onClick={() => {
                                  setShowSearchResults(false);
                                  openIncidentDrawer({ incident: inc });
                                }}
                                className={`w-full text-left px-4 py-2.5 transition-colors flex items-start justify-between gap-2 ${
                                  isActive
                                    ? "bg-cream-100 ring-1 ring-inset ring-brand-200"
                                    : "hover:bg-cream-100"
                                }`}
                              >
                                <div className="min-w-0">
                                  <div className="flex items-center gap-2">
                                    <CategoryIcon
                                      category={inc.category}
                                      className="w-3.5 h-3.5 text-brand-500 shrink-0"
                                    />
                                    <span className="text-xs font-semibold text-gray-900 truncate">
                                      {getClusterTopicLabel(inc, categoryLabels)}
                                    </span>
                                    <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-brand-50 text-brand-700 border border-brand-200 shrink-0">
                                      Cluster ({inc.reportCount})
                                    </span>
                                  </div>
                                  <p className="text-[11px] text-gray-500 truncate mt-0.5">
                                    {inc.aiSummary || inc.reports[0]?.structuredDescription}
                                  </p>
                                </div>
                              </button>
                            );
                          }

                          const rep = entry.item;
                          const statusMeta =
                            STATUS_META[rep.status] || STATUS_META.RECEIVED;
                          return (
                            <button
                              key={`sr-rep-${rep.id}`}
                              type="button"
                              onMouseEnter={() => setSearchActiveIdx(idx)}
                              onClick={() => {
                                setShowSearchResults(false);
                                openIncidentDrawer({ report: rep });
                              }}
                              className={`w-full text-left px-4 py-2.5 transition-colors flex items-start justify-between gap-2 ${
                                isActive
                                  ? "bg-cream-100 ring-1 ring-inset ring-brand-200"
                                  : "hover:bg-cream-100"
                              }`}
                            >
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-2">
                                  <span className="font-mono text-[10px] font-semibold bg-cream-200 text-gray-800 px-1.5 py-0.5 rounded">
                                    {rep.trackingRef}
                                  </span>
                                  <span className="text-xs font-semibold text-gray-900 truncate">
                                    {getReportTopicLabel(rep, categoryLabels)}
                                  </span>
                                </div>
                                <p className="text-[11px] text-gray-500 truncate mt-0.5">
                                  {rep.locationText || "District Area"} •{" "}
                                  {rep.summary || rep.structuredDescription}
                                </p>
                              </div>
                              <span
                                className={`px-2 py-0.5 rounded-full text-[10px] font-medium shrink-0 ${statusMeta.badgeClass}`}
                              >
                                {statusMeta.label}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
          </div>

          {/* Right Controls: Notification Bell + User Avatar */}
          <div className="flex items-center gap-1.5 sm:gap-4 shrink-0">
            <button
              type="button"
              onClick={() => void loadDashboardData()}
              title="Refresh live data"
              aria-label="Refresh live data"
              className="sm:hidden min-w-[38px] min-h-[38px] inline-flex items-center justify-center rounded-xl text-gray-600 hover:text-gray-900 hover:bg-cream-200 transition-colors"
            >
              <svg
                className={`w-4 h-4 ${loading ? "animate-spin text-brand-500" : ""}`}
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"
                />
              </svg>
            </button>
            <button
              type="button"
              onClick={() => void loadDashboardData()}
              title="Refresh live data"
              className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium text-gray-600 hover:text-gray-900 hover:bg-cream-200 transition-colors"
            >
              <svg
                className={`w-3.5 h-3.5 ${loading ? "animate-spin text-brand-500" : ""}`}
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"
                />
              </svg>
              <span>Sync</span>
            </button>

            {/* Notification Bell */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  const nextOpen = !showNotifications;
                  setShowNotifications(nextOpen);
                  if (nextOpen) {
                    markVisibleNotificationsRead();
                  }
                }}
                className="relative p-2 rounded-xl bg-cream-100 hover:bg-cream-200 text-gray-700 transition-colors border border-orange-100/80"
                aria-label="Notifications"
              >
                <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2}
                    d="M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9"
                  />
                </svg>
                {unreadNotifCount > 0 && (
                  <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-brand-500 text-white text-[10px] font-bold flex items-center justify-center ring-2 ring-white">
                    {unreadNotifCount > 9 ? "9+" : unreadNotifCount}
                  </span>
                )}
              </button>

              {showNotifications && (
                <>
                  <div
                    className="fixed inset-0 z-40"
                    onClick={() => setShowNotifications(false)}
                    aria-hidden="true"
                  />
                  <div className="fixed inset-x-3 top-[4.25rem] sm:inset-x-auto sm:absolute sm:right-0 sm:top-full sm:mt-2 sm:w-96 bg-white rounded-2xl shadow-drawer border border-gray-100 py-2 z-50">
                    <div className="px-4 py-2 border-b border-gray-100 flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-gray-900">
                        Notifications
                      </span>
                      <span className="text-[11px] text-gray-400">
                        Latest reports &amp; alerts
                      </span>
                    </div>

                    {/* Sub-tabs: New Reports vs Priority Alerts vs Replies */}
                    <div className="px-3 pt-2 pb-1 flex items-center gap-1 border-b border-gray-100">
                      <button
                        type="button"
                        onClick={() => setNotifTab("reports")}
                        className={`flex-1 py-1.5 px-2 rounded-lg text-[11px] font-semibold transition-colors ${
                          notifTab === "reports"
                            ? "bg-brand-500 text-white"
                            : "bg-cream-100 text-gray-600 hover:bg-cream-200"
                        }`}
                      >
                        Reports ({recentReportNotifications.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => setNotifTab("alerts")}
                        className={`flex-1 py-1.5 px-2 rounded-lg text-[11px] font-semibold transition-colors ${
                          notifTab === "alerts"
                            ? "bg-brand-500 text-white"
                            : "bg-cream-100 text-gray-600 hover:bg-cream-200"
                        }`}
                      >
                        Alerts ({alertNotifications.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => setNotifTab("replies")}
                        className={`flex-1 py-1.5 px-2 rounded-lg text-[11px] font-semibold transition-colors ${
                          notifTab === "replies"
                            ? "bg-brand-500 text-white"
                            : "bg-cream-100 text-gray-600 hover:bg-cream-200"
                        }`}
                      >
                        Replies ({clarificationNotifications.length})
                      </button>
                    </div>

                    {notifTab === "reports" ? (
                      recentReportNotifications.length === 0 ? (
                        <p className="px-4 py-6 text-xs text-gray-500 text-center">
                          No reports submitted yet.
                        </p>
                      ) : (
                        <div className="max-h-80 overflow-y-auto divide-y divide-gray-50">
                          {recentReportNotifications.map((rep) => {
                            const isUnread = !readNotifIds[rep.id] && rep.status === "RECEIVED";
                            const statusMeta = STATUS_META[rep.status] || STATUS_META.RECEIVED;
                            return (
                              <button
                                key={rep.id}
                                type="button"
                                onClick={() => {
                                  setReadNotifIds((prev) => ({ ...prev, [rep.id]: true }));
                                  setShowNotifications(false);
                                  openIncidentDrawer({ report: rep });
                                }}
                                className={`w-full text-left px-4 py-2.5 hover:bg-cream-100 transition-colors ${
                                  isUnread ? "bg-orange-50/40" : ""
                                }`}
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-gray-900">
                                    <CategoryIcon
                                      category={rep.category}
                                      className="w-3.5 h-3.5 text-brand-500"
                                    />
                                    <span>{getReportTopicLabel(rep, categoryLabels)}</span>
                                    {isUnread && (
                                      <span className="px-1.5 py-0.5 rounded bg-brand-500 text-white text-[9px] font-bold uppercase">
                                        New
                                      </span>
                                    )}
                                  </span>
                                  <span className="text-[10px] font-mono text-gray-400">
                                    {rep.trackingRef}
                                  </span>
                                </div>
                                <p className="text-[11px] text-gray-600 mt-1 line-clamp-2">
                                  {rep.structuredDescription}
                                </p>
                                <div className="flex items-center justify-between mt-1.5 text-[10px] text-gray-400">
                                  <span className="truncate max-w-[170px]">
                                    {rep.locationText || "District Area"}
                                  </span>
                                  <span className={`font-medium ${statusMeta.textClass}`}>
                                    {statusMeta.label} • {formatDateTime(rep.createdAt)}
                                  </span>
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      )
                    ) : notifTab === "replies" ? (
                      clarificationNotifications.length === 0 ? (
                        <p className="px-4 py-6 text-xs text-gray-500 text-center">
                          No citizen clarification replies yet.
                        </p>
                      ) : (
                        <div className="max-h-80 overflow-y-auto divide-y divide-gray-50">
                          {clarificationNotifications.map((item) => {
                            const isUnread = !readNotifIds[item.key];
                            return (
                              <button
                                key={item.key}
                                type="button"
                                onClick={() => {
                                  setReadNotifIds((prev) => ({ ...prev, [item.key]: true }));
                                  setShowNotifications(false);
                                  openIncidentDrawer({ report: item.report });
                                }}
                                className={`w-full text-left px-4 py-2.5 hover:bg-cream-100 transition-colors ${
                                  isUnread ? "bg-emerald-50/50" : ""
                                }`}
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-gray-900">
                                    <MessageSquareMore className="w-3.5 h-3.5 text-emerald-600" />
                                    <span>{getReportTopicLabel(item.report, categoryLabels)}</span>
                                    {isUnread && (
                                      <span className="px-1.5 py-0.5 rounded bg-emerald-600 text-white text-[9px] font-bold uppercase">
                                        Replied
                                      </span>
                                    )}
                                  </span>
                                  <span className="text-[10px] font-mono text-gray-400">
                                    {item.report.trackingRef}
                                  </span>
                                </div>
                                <p className="text-[11px] text-amber-800 mt-1 line-clamp-1">
                                  <span className="font-semibold">Asked:</span> {item.question}
                                </p>
                                <p className="text-[11px] text-emerald-900 font-medium mt-0.5 line-clamp-2">
                                  <span className="font-semibold">Answer:</span> {item.reply}
                                </p>
                                <div className="flex items-center justify-between mt-1.5 text-[10px] text-gray-400">
                                  <span className="truncate max-w-[170px]">
                                    {item.report.locationText || "District Area"}
                                  </span>
                                  <span>{formatDateTime(item.repliedAt)}</span>
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      )
                    ) : alertNotifications.length === 0 ? (
                      <p className="px-4 py-6 text-xs text-gray-500 text-center">
                        No urgent escalations right now.
                      </p>
                    ) : (
                      <div className="max-h-80 overflow-y-auto divide-y divide-gray-50">
                        {alertNotifications.map((inc) => (
                          <button
                            key={inc.id}
                            type="button"
                            onClick={() => {
                              setReadNotifIds((prev) => ({ ...prev, [inc.id]: true }));
                              setShowNotifications(false);
                              openIncidentDrawer({ incident: inc });
                            }}
                            className="w-full text-left px-4 py-2.5 hover:bg-cream-100 transition-colors"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-gray-900">
                                <CategoryIcon
                                  category={inc.category}
                                  className="w-3.5 h-3.5 text-brand-500"
                                />
                                <span>{getClusterTopicLabel(inc, categoryLabels)}</span>
                              </span>
                              <span
                                className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${
                                  getSeverityMeta(inc.maxSeverity).badgeClass
                                }`}
                              >
                                {getSeverityMeta(inc.maxSeverity).label}
                              </span>
                            </div>
                            <p className="text-[11px] text-gray-500 mt-1 line-clamp-2">
                              {inc.aiSummary ||
                                inc.reports[0]?.structuredDescription ||
                                "Click to inspect cluster"}
                            </p>
                            <span className="inline-block mt-1 text-[9px] font-semibold px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200">
                              AI-generated, unverified
                            </span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>

            {/* User Avatar + Name + Sign Out */}
            <div className="flex items-center gap-2.5 pl-2 border-l border-orange-100">
              <div className="w-9 h-9 rounded-full bg-gradient-to-br from-brand-500 to-brand-600 text-white flex items-center justify-center text-xs font-bold shadow-sm">
                {adminUser?.initial || "A"}
              </div>
              <div className="hidden sm:block leading-tight">
                <p className="text-sm font-semibold text-gray-900">
                  {adminUser?.name || "Admin"}
                </p>
                <p className="text-[11px] text-gray-500">
                  {adminUser?.role
                    ? getRoleDisplayLabel(adminUser.role)
                    : "Municipal Authority"}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowSignOutConfirm(true)}
                title="Sign Out"
                aria-label="Sign Out"
                className="ml-1 p-2 rounded-xl text-gray-500 hover:text-red-600 hover:bg-red-50 transition-colors"
              >
                <LogOut className="w-4 h-4" />
              </button>
            </div>
          </div>

          <SignOutConfirmModal
            open={showSignOutConfirm}
            onConfirm={async () => {
              await signOutSupabase();
              setShowSignOutConfirm(false);
              window.location.assign("/login");
            }}
            onCancel={() => setShowSignOutConfirm(false)}
          />
        </header>

        {/* MAIN CONTENT BODY */}
        <main className="flex-1 p-4 sm:p-6 lg:p-8 space-y-6 max-w-[1440px] w-full mx-auto">
          {fetchError && (
            <div className="bg-amber-50 border border-amber-200 text-amber-800 px-4 py-3 rounded-xl text-xs flex items-center justify-between">
              <span>{fetchError}</span>
              <button
                type="button"
                onClick={() => void loadDashboardData()}
                className="font-semibold underline hover:text-amber-900"
              >
                Retry
              </button>
            </div>
          )}

          {/* ============================================ */}
          {/* TAB 1: OVERVIEW                              */}
          {/* ============================================ */}
          {activeTab === "overview" && (
            <>
              {/* HERO SECTION */}
              <section className="relative overflow-hidden rounded-2xl bg-gradient-to-r from-[#F1F5F9] via-white to-[#F8FAFC] border border-[#DCE3E1] p-5 sm:p-8 flex flex-col md:block">
                <div className="relative z-10 max-w-xl md:pr-12">
                  <h1 className="font-heading text-2xl sm:text-4xl font-bold text-[#0F172A] tracking-tight">
                    Where every voice{" "}
                    <span className="italic text-[#F97316]">shapes the city.</span>
                  </h1>
                  <p className="mt-2.5 text-sm sm:text-base text-[#475569] font-body max-w-xl">
                    Prioritize clustered citizen issues, neutralize abusive tone into
                    actionable briefs, and coordinate ward-level resolution in real time.
                  </p>
                </div>

                <div className="mt-4 -mr-4 -mb-5 self-end w-full max-w-[320px] sm:-mr-8 sm:-mb-8 sm:w-[110%] sm:max-w-[380px] md:mt-0 md:mr-0 md:mb-0 md:w-[400px] lg:w-[480px] xl:w-[520px] md:max-w-none md:absolute md:-right-12 md:-bottom-10 lg:-right-14 lg:-bottom-12 pointer-events-none">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src="/images/overview-civic-campus.webp"
                    alt="Civitas Lens municipal operations overview"
                    className="w-full h-auto object-contain select-none drop-shadow-sm"
                  />
                </div>
              </section>

              {/* KPI STRIP (5 cards) */}
              {loading ? (
                <section
                  aria-label="Loading Key Performance Indicators"
                  className="grid grid-cols-2 sm:grid-cols-2 lg:grid-cols-5 gap-3 sm:gap-4"
                >
                  {[1, 2, 3, 4, 5].map((i) => (
                    <div
                      key={i}
                      className="bg-white rounded-2xl shadow-card border border-gray-100 p-4 sm:p-5 flex items-center justify-between gap-3 animate-pulse"
                    >
                      <div className="space-y-2.5 flex-1">
                        <div className="h-3 w-20 bg-cream-200 rounded" />
                        <div className="h-7 w-14 bg-cream-300 rounded-lg" />
                      </div>
                      <div className="w-10 h-10 rounded-2xl bg-cream-200 shrink-0" />
                    </div>
                  ))}
                </section>
              ) : (
              <section
                aria-label="Key Performance Indicators"
                className="grid grid-cols-2 sm:grid-cols-2 lg:grid-cols-5 gap-3 sm:gap-4"
              >
                {/* Total Reports */}
                <div className="bg-white rounded-2xl shadow-card border border-gray-100 p-5 flex items-center justify-between gap-3">
                  <div>
                    <p className="text-xs font-medium text-gray-500">Total Reports</p>
                    <div className="flex items-baseline gap-2 mt-1.5">
                      <span className="text-2xl font-bold text-gray-900 tabular-nums">
                        {kpiStats.totalReports.toLocaleString()}
                      </span>
                    </div>
                  </div>
                  <div className="w-10 h-10 rounded-2xl bg-brand-50 text-brand-500 flex items-center justify-center shrink-0">
                    <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        strokeWidth={2}
                        d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"
                      />
                    </svg>
                  </div>
                </div>

                {/* Pending Reports */}
                <div className="bg-white rounded-2xl shadow-card border border-gray-100 p-5 flex items-center justify-between gap-3">
                  <div>
                    <p className="text-xs font-medium text-gray-500">Pending</p>
                    <div className="flex items-baseline gap-2 mt-1.5">
                      <span className="text-2xl font-bold text-gray-900 tabular-nums">
                        {kpiStats.pendingReports.toLocaleString()}
                      </span>
                    </div>
                  </div>
                  <div className="w-10 h-10 rounded-2xl bg-amber-50 text-amber-600 flex items-center justify-center shrink-0">
                    <Clock className="w-5 h-5" />
                  </div>
                </div>

                {/* In Progress Reports */}
                <div className="bg-white rounded-2xl shadow-card border border-gray-100 p-5 flex items-center justify-between gap-3">
                  <div>
                    <p className="text-xs font-medium text-gray-500">In Progress</p>
                    <div className="flex items-baseline gap-2 mt-1.5">
                      <span className="text-2xl font-bold text-gray-900 tabular-nums">
                        {kpiStats.inProgressReports.toLocaleString()}
                      </span>
                    </div>
                  </div>
                  <div className="w-10 h-10 rounded-2xl bg-blue-50 text-blue-600 flex items-center justify-center shrink-0">
                    <Zap className="w-5 h-5" />
                  </div>
                </div>

                {/* Resolved Issues */}
                <div className="bg-white rounded-2xl shadow-card border border-gray-100 p-5 flex items-center justify-between gap-3">
                  <div>
                    <p className="text-xs font-medium text-gray-500">Resolved</p>
                    <div className="flex items-baseline gap-2 mt-1.5">
                      <span className="text-2xl font-bold text-gray-900 tabular-nums">
                        {kpiStats.resolvedIssues.toLocaleString()}
                      </span>
                    </div>
                  </div>
                  <div className="w-10 h-10 rounded-2xl bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0">
                    <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        strokeWidth={2}
                        d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z"
                      />
                    </svg>
                  </div>
                </div>

                {/* High-Priority Incidents */}
                <div className="bg-white rounded-2xl shadow-card border border-red-100 p-5 flex items-center justify-between gap-3">
                  <div>
                    <p className="text-xs font-medium text-gray-500">High Priority</p>
                    <div className="flex items-baseline gap-2 mt-1.5">
                      <span className="text-2xl font-bold text-red-600 tabular-nums">
                        {kpiStats.highPriorityIncidents.toLocaleString()}
                      </span>
                    </div>
                  </div>
                  <div className="w-10 h-10 rounded-2xl bg-red-50 text-red-500 flex items-center justify-center shrink-0">
                    <AlertTriangle className="w-5 h-5" />
                  </div>
                </div>
              </section>
              )}

              {/* MIDDLE SECTION: INCIDENT TREND */}
              <section className="bg-white rounded-2xl shadow-card border border-gray-100 p-6">
                  <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
                    <div>
                      <h2 className="font-heading text-lg font-bold text-gray-900">
                        Incident Trend
                      </h2>
                      <p className="text-xs text-gray-500">
                        Daily civic reports &amp; clustered incident volume
                      </p>
                    </div>

                    <div className="flex items-center gap-3">
                      <div className="hidden sm:flex items-center gap-3 text-xs text-gray-600">
                        <span className="inline-flex items-center gap-1.5">
                          <span className="w-2.5 h-2.5 rounded-full bg-brand-500" />
                          Reports
                        </span>
                        <span className="inline-flex items-center gap-1.5">
                          <span className="w-2.5 h-2.5 rounded-full bg-[#0F172A]" />
                          Incidents
                        </span>
                      </div>
                      <select
                        value={trendRange}
                        onChange={(e) => setTrendRange(e.target.value as TrendRange)}
                        aria-label="Trend time range"
                        className="px-3 py-1.5 bg-cream-100 border border-orange-100 rounded-xl text-xs font-medium text-gray-700 focus:outline-none focus:ring-2 focus:ring-brand-500/40"
                      >
                        <option value="7d">Last 7 Days</option>
                        <option value="30d">Last 30 Days</option>
                        <option value="90d">Last 90 Days</option>
                      </select>
                    </div>
                  </div>

                  <div className="h-[260px] w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <ComposedChart
                        data={trendData}
                        margin={{ top: 10, right: 12, left: -16, bottom: 0 }}
                      >
                        <defs>
                          <linearGradient id="creamAreaFill" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="5%" stopColor="#FDBA74" stopOpacity={0.45} />
                            <stop offset="95%" stopColor="#FFF8F0" stopOpacity={0.05} />
                          </linearGradient>
                        </defs>
                        <CartesianGrid
                          strokeDasharray="3 3"
                          vertical={false}
                          stroke="#F3EAE0"
                        />
                        <XAxis
                          dataKey="date"
                          tick={{ fill: "#6B7280", fontSize: 11 }}
                          axisLine={false}
                          tickLine={false}
                          minTickGap={24}
                        />
                        <YAxis
                          tick={{ fill: "#6B7280", fontSize: 11 }}
                          axisLine={false}
                          tickLine={false}
                          allowDecimals={false}
                        />
                        <Tooltip
                          contentStyle={{
                            backgroundColor: "#FFFFFF",
                            borderColor: "#FED7AA",
                            borderRadius: "12px",
                            fontSize: "12px",
                            boxShadow: "0 10px 15px -3px rgb(0 0 0 / 0.08)",
                          }}
                        />
                        <Area
                          type="monotone"
                          dataKey="reports"
                          name="Reports"
                          tooltipType="none"
                          stroke="none"
                          fill="url(#creamAreaFill)"
                        />
                        <Line
                          type="monotone"
                          dataKey="reports"
                          name="Reports"
                          stroke="#F97316"
                          strokeWidth={2.5}
                          dot={trendRange === "7d" ? { r: 3.5, fill: "#F97316", strokeWidth: 2, stroke: "#FFF" } : false}
                          activeDot={{ r: 6, fill: "#EA580C" }}
                        />
                        <Line
                          type="monotone"
                          dataKey="incidents"
                          name="Incidents"
                          stroke="#0F172A"
                          strokeWidth={2}
                          dot={trendRange === "7d" ? { r: 3, fill: "#0F172A", strokeWidth: 2, stroke: "#FFF" } : false}
                          activeDot={{ r: 5, fill: "#334155" }}
                        />
                      </ComposedChart>
                    </ResponsiveContainer>
                  </div>
              </section>

              {/* RECENT REPORTS TABLE */}
              <section>{renderReportsTable(8)}</section>
            </>
          )}

          {/* ============================================ */}
          {/* TAB 2: REPORTS                               */}
          {/* ============================================ */}
          {activeTab === "reports" && (
            <div className="space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
                <div>
                  <h1 className="font-heading text-2xl sm:text-3xl font-bold text-gray-900">
                    Citizen Reports Registry
                  </h1>
                  <p className="text-sm text-gray-600 mt-1">
                    Filter by status, priority, category, department, date, area, assignment, or incident type.
                  </p>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <span className="text-xs font-medium text-gray-500">
                    Showing <strong className="text-gray-900">{filteredReports.length}</strong> of {reports.length}
                  </span>
                  {activeFilterChips.length > 0 && (
                    <button
                      type="button"
                      onClick={clearAllFilters}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-orange-50 hover:bg-orange-100 text-brand-600 text-xs font-semibold transition-colors"
                    >
                      <X className="w-3.5 h-3.5" />
                      Clear All
                    </button>
                  )}
                </div>
              </div>

              {/* Compact Multi-Filter Toolbar */}
              <div className="bg-white rounded-2xl border border-orange-100 p-4 shadow-card space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-gray-600">
                    <SlidersHorizontal className="w-3.5 h-3.5 text-brand-500" />
                    Filters &amp; Sorting
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                  {/* Status */}
                  <select
                    value={statusFilter}
                    onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
                    aria-label="Filter by status"
                    className="px-3 py-2 rounded-xl bg-cream-50 border border-orange-100 text-xs font-semibold text-gray-800 focus:outline-none focus:border-brand-500"
                  >
                    <option value="ALL">Status: All</option>
                    <option value="RECEIVED">Submitted (New)</option>
                    <option value="ACKNOWLEDGED">Acknowledged</option>
                    <option value="UNDER_REVIEW">Under Review</option>
                    <option value="IN_PROGRESS">In Progress</option>
                    <option value="REOPENED">Reopened</option>
                    <option value="RESOLVED">Resolved</option>
                    <option value="CLOSED">Closed</option>
                  </select>

                  {/* Priority */}
                  <select
                    value={priorityFilter}
                    onChange={(e) => setPriorityFilter(e.target.value as PriorityFilter)}
                    aria-label="Filter by priority"
                    className="px-3 py-2 rounded-xl bg-cream-50 border border-orange-100 text-xs font-semibold text-gray-800 focus:outline-none focus:border-brand-500"
                  >
                    <option value="ALL">Priority: All</option>
                    <option value="CRITICAL">Critical (5)</option>
                    <option value="HIGH">High (4)</option>
                    <option value="MEDIUM">Medium (3)</option>
                    <option value="LOW">Low (1–2)</option>
                  </select>

                  {/* Department */}
                  <select
                    value={departmentFilter}
                    onChange={(e) => setDepartmentFilter(e.target.value)}
                    aria-label="Filter by department"
                    className="px-3 py-2 rounded-xl bg-cream-50 border border-orange-100 text-xs font-semibold text-gray-800 focus:outline-none focus:border-brand-500"
                  >
                    <option value="ALL">Department: All</option>
                    {availableDepartments.map((dept) => (
                      <option key={dept} value={dept}>
                        {dept}
                      </option>
                    ))}
                  </select>

                  {/* Subcategory */}
                  <select
                    value={subcategoryFilter}
                    onChange={(e) => setSubcategoryFilter(e.target.value)}
                    aria-label="Filter by subcategory"
                    className="px-3 py-2 rounded-xl bg-cream-50 border border-orange-100 text-xs font-semibold text-gray-800 focus:outline-none focus:border-brand-500"
                  >
                    <option value="ALL">Subcategory: All</option>
                    {availableSubcategories.map((sub) => (
                      <option key={sub} value={sub}>
                        {sub}
                      </option>
                    ))}
                  </select>

                  {/* Date Range */}
                  <select
                    value={dateRangeFilter}
                    onChange={(e) => setDateRangeFilter(e.target.value as DateRangeFilter)}
                    aria-label="Filter by date range"
                    className="px-3 py-2 rounded-xl bg-cream-50 border border-orange-100 text-xs font-semibold text-gray-800 focus:outline-none focus:border-brand-500"
                  >
                    <option value="ALL">Date: All Time</option>
                    <option value="TODAY">Today</option>
                    <option value="7D">Last 7 Days</option>
                    <option value="30D">Last 30 Days</option>
                    <option value="CUSTOM">Custom Range</option>
                  </select>

                  {/* Assignment */}
                  <select
                    value={assignmentFilter}
                    onChange={(e) => setAssignmentFilter(e.target.value as AssignmentFilter)}
                    aria-label="Filter by assignment"
                    className="px-3 py-2 rounded-xl bg-cream-50 border border-orange-100 text-xs font-semibold text-gray-800 focus:outline-none focus:border-brand-500"
                  >
                    <option value="ALL">Assignment: All</option>
                    <option value="ASSIGNED">Assigned</option>
                    <option value="UNASSIGNED">Unassigned</option>
                  </select>

                  {/* Incident Type */}
                  <select
                    value={incidentTypeFilter}
                    onChange={(e) => setIncidentTypeFilter(e.target.value as IncidentTypeFilter)}
                    aria-label="Filter by incident type"
                    className="px-3 py-2 rounded-xl bg-cream-50 border border-orange-100 text-xs font-semibold text-gray-800 focus:outline-none focus:border-brand-500"
                  >
                    <option value="ALL">Type: All Incidents</option>
                    <option value="CLUSTERED">Clustered Incidents</option>
                    <option value="INDIVIDUAL">Individual Reports</option>
                  </select>

                  {/* Sort By */}
                  <select
                    value={sortBy}
                    onChange={(e) => setSortBy(e.target.value as SortOption)}
                    aria-label="Sort reports"
                    className="px-3 py-2 rounded-xl bg-cream-50 border border-orange-100 text-xs font-semibold text-gray-800 focus:outline-none focus:border-brand-500"
                  >
                    <option value="NEWEST">Sort: Newest First</option>
                    <option value="OLDEST">Sort: Oldest First</option>
                    <option value="HIGHEST_PRIORITY">Sort: Highest Priority</option>
                    <option value="MOST_REPORTED">Sort: Most Reported</option>
                  </select>
                </div>

                {/* Location / Area + Custom Date Range */}
                <div className="flex flex-col sm:flex-row gap-2.5">
                  <div className="relative flex-1">
                    <MapPin className="w-3.5 h-3.5 text-brand-500 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={locationFilter}
                      onChange={(e) => setLocationFilter(e.target.value)}
                      placeholder="Filter by area, ward, or locality..."
                      className="w-full pl-8 pr-3 py-2 rounded-xl bg-cream-50 border border-orange-100 text-xs text-gray-800 placeholder:text-gray-400 focus:outline-none focus:border-brand-500"
                    />
                  </div>

                  {dateRangeFilter === "CUSTOM" && (
                    <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                      <input
                        type="date"
                        value={customStartDate}
                        onChange={(e) => setCustomStartDate(e.target.value)}
                        aria-label="Start date"
                        className="px-3 py-2 rounded-xl bg-cream-50 border border-orange-100 text-xs text-gray-800 focus:outline-none focus:border-brand-500"
                      />
                      <span className="text-xs text-gray-400">to</span>
                      <input
                        type="date"
                        value={customEndDate}
                        onChange={(e) => setCustomEndDate(e.target.value)}
                        aria-label="End date"
                        className="px-3 py-2 rounded-xl bg-cream-50 border border-orange-100 text-xs text-gray-800 focus:outline-none focus:border-brand-500"
                      />
                    </div>
                  )}
                </div>

                {/* Active Filter Indicator Chips */}
                {activeFilterChips.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-orange-50">
                    <span className="text-[11px] font-semibold text-gray-500 mr-1">
                      Active:
                    </span>
                    {activeFilterChips.map((chip) => (
                      <button
                        key={chip.key}
                        type="button"
                        onClick={chip.onClear}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-orange-50 border border-orange-200 text-[11px] font-semibold text-brand-700 hover:bg-orange-100 transition-colors"
                      >
                        <span>{chip.label}</span>
                        <X className="w-3 h-3" />
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Category Filter Pills (horizontal swipe on mobile, wrapped on sm:+) */}
              <div className="flex items-center gap-2 overflow-x-auto pb-1.5 scrollbar-hide sm:flex-wrap sm:overflow-visible sm:pb-0">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedCategories([]);
                    setSubcategoryFilter("ALL");
                  }}
                  className={`shrink-0 px-3.5 py-1.5 rounded-full text-xs font-medium border transition-all ${
                    selectedCategories.length === 0
                      ? "bg-brand-500 text-white border-brand-500 shadow-sm"
                      : "bg-white text-gray-700 border-gray-200 hover:bg-cream-200"
                  }`}
                >
                  All Categories
                </button>
                {availableCategoryNames.map((catName) => {
                  const isSelected = selectedCategories.includes(catName);
                  return (
                    <button
                      key={catName}
                      type="button"
                      onClick={() => {
                        setSelectedCategories((prev) =>
                          prev.includes(catName)
                            ? prev.filter((c) => c !== catName)
                            : [...prev, catName]
                        );
                        setSubcategoryFilter("ALL");
                      }}
                      className={`shrink-0 px-3.5 py-1.5 rounded-full text-xs font-medium border transition-all inline-flex items-center gap-1.5 ${
                        isSelected
                          ? "bg-brand-500 text-white border-brand-500 shadow-sm"
                          : "bg-white text-gray-700 border-gray-200 hover:bg-cream-200"
                      }`}
                    >
                      <CategoryIcon category={catName} className="w-3.5 h-3.5" />
                      <span>{catName}</span>
                    </button>
                  );
                })}
              </div>

              {renderReportsTable()}
            </div>
          )}

          {/* ============================================ */}
          {/* TAB 3: INCIDENT MAP                          */}
          {/* ============================================ */}
          {activeTab === "map" && (
            <div className="space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
                <div>
                  <h1 className="font-heading text-2xl sm:text-3xl font-bold text-gray-900">
                    City Incident Map
                  </h1>
                  <p className="text-sm text-gray-600 mt-1">
                    Every report is plotted as a point. Multiple reports within 150m
                    form a cluster ring with report counts.
                  </p>
                </div>

                {/* Dynamic Legend based on active map layers */}
                <MapDynamicLegend
                  layers={mapLayers}
                  trafficConfigured={trafficConfigured || Boolean(tomTomBrowserKey)}
                />
              </div>

              {/* Cluster Filter Bar */}
              <div className="bg-white rounded-2xl shadow-card border border-gray-100 p-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
                  <div className="lg:col-span-2 relative">
                    <input
                      type="text"
                      value={mapSearch}
                      onChange={(e) => setMapSearch(e.target.value)}
                      placeholder="Search clusters by area, tracking ref, or issue..."
                      className="w-full px-3.5 py-2 rounded-xl border border-gray-200 text-xs text-gray-800 placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-brand-500/30 focus:border-brand-500"
                    />
                  </div>

                  <select
                    value={mapCategoryFilter}
                    onChange={(e) => setMapCategoryFilter(e.target.value)}
                    aria-label="Filter clusters by category"
                    className="px-3 py-2 rounded-xl border border-gray-200 text-xs text-gray-800 bg-white focus:outline-none focus:ring-2 focus:ring-brand-500/30 focus:border-brand-500"
                  >
                    <option value="ALL">All Categories</option>
                    {distinctCategoryNames.map((catName) => (
                      <option key={catName} value={catName}>
                        {catName}
                      </option>
                    ))}
                  </select>

                  <select
                    value={mapStatusFilter}
                    onChange={(e) => setMapStatusFilter(e.target.value)}
                    aria-label="Filter clusters by status"
                    className="px-3 py-2 rounded-xl border border-gray-200 text-xs text-gray-800 bg-white focus:outline-none focus:ring-2 focus:ring-brand-500/30 focus:border-brand-500"
                  >
                    <option value="ALL">All Statuses</option>
                    <option value="RECEIVED">Received</option>
                    <option value="ACKNOWLEDGED">Acknowledged</option>
                    <option value="UNDER_REVIEW">Under Review</option>
                    <option value="IN_PROGRESS">In Progress</option>
                    <option value="REOPENED">Reopened</option>
                    <option value="RESOLVED">Resolved</option>
                    <option value="CLOSED">Closed</option>
                  </select>

                  <select
                    value={mapSeverityFilter}
                    onChange={(e) => setMapSeverityFilter(e.target.value)}
                    aria-label="Filter clusters by severity"
                    className="px-3 py-2 rounded-xl border border-gray-200 text-xs text-gray-800 bg-white focus:outline-none focus:ring-2 focus:ring-brand-500/30 focus:border-brand-500"
                  >
                    <option value="ALL">All Severities</option>
                    <option value="CRITICAL">Critical (5)</option>
                    <option value="HIGH">High (4+)</option>
                    <option value="MEDIUM">Medium (3)</option>
                    <option value="LOW">Low (1-2)</option>
                  </select>

                  <select
                    value={mapClusterMode}
                    onChange={(e) =>
                      setMapClusterMode(e.target.value as "ALL" | "MULTI" | "SINGLE")
                    }
                    aria-label="Filter by cluster size"
                    className="px-3 py-2 rounded-xl border border-gray-200 text-xs text-gray-800 bg-white focus:outline-none focus:ring-2 focus:ring-brand-500/30 focus:border-brand-500"
                  >
                    <option value="ALL">All Reports &amp; Clusters</option>
                    <option value="MULTI">Clusters Only (2+ reports)</option>
                    <option value="SINGLE">Single Reports Only</option>
                  </select>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 mt-3 pt-2.5 border-t border-gray-100 text-xs text-gray-500">
                  <span>
                    Showing{" "}
                    <strong className="text-gray-900">
                      {filteredMapIncidents.filter((i) => i.reportCount >= 2).length}
                    </strong>{" "}
                    cluster zone{filteredMapIncidents.filter((i) => i.reportCount >= 2).length === 1 ? "" : "s"} •{" "}
                    <strong className="text-gray-900">
                      {filteredMapIncidents.reduce((s, i) => s + i.reportCount, 0)}
                    </strong>{" "}
                    report dot{filteredMapIncidents.reduce((s, i) => s + i.reportCount, 0) === 1 ? "" : "s"}
                  </span>
                  {(mapSearch ||
                    mapCategoryFilter !== "ALL" ||
                    mapStatusFilter !== "ALL" ||
                    mapSeverityFilter !== "ALL" ||
                    mapClusterMode !== "ALL") && (
                    <button
                      type="button"
                      onClick={() => {
                        setMapSearch("");
                        setMapCategoryFilter("ALL");
                        setMapStatusFilter("ALL");
                        setMapSeverityFilter("ALL");
                        setMapClusterMode("ALL");
                      }}
                      className="text-brand-600 hover:text-brand-700 font-semibold"
                    >
                      Reset Map Filters
                    </button>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 sm:gap-6">
                {/* Leaflet Map Container */}
                <div className="lg:col-span-2 bg-white rounded-2xl shadow-card border border-gray-100 p-2.5 sm:p-3 h-[380px] sm:h-[480px] lg:h-[540px]">
                  <div
                    ref={mapWrapperRef}
                    className={`w-full h-full rounded-xl overflow-hidden relative bg-[#EDF3F4] ${
                      isMapFullscreen ? "!rounded-none" : ""
                    }`}
                  >
                    {(() => {
                      const activeTileStyle = MAP_STYLE_BY_ID[mapStyle];
                      const heatmapPoints = filteredMapIncidents.flatMap((inc) =>
                        inc.reports.map((rep) => ({
                          lat: rep.lat ?? inc.centroidLat,
                          lng: rep.lng ?? inc.centroidLng,
                          weight: Math.max(0.25, Math.min(1, rep.severity / 5)),
                        }))
                      );
                      return (
                        <MapContainer
                          center={mapCenter}
                          zoom={13}
                          scrollWheelZoom={true}
                          zoomControl={false}
                          className="w-full h-full"
                        >
                          <TileLayer
                            key={activeTileStyle.id}
                            attribution={activeTileStyle.attribution}
                            url={activeTileStyle.url}
                            maxZoom={activeTileStyle.maxZoom}
                            {...(activeTileStyle.subdomains
                              ? { subdomains: activeTileStyle.subdomains }
                              : {})}
                          />

                          {/* Live Traffic Flow Raster Tiles (TomTom) */}
                          {mapLayers.liveTraffic && tomTomBrowserKey && (
                            <TileLayer
                              key="tomtom-traffic-flow"
                              url={getTomTomTileUrl(tomTomBrowserKey)}
                              opacity={0.78}
                              maxZoom={20}
                              attribution='&copy; <a href="https://www.tomtom.com/">TomTom Traffic</a>'
                            />
                          )}

                          <MapController
                            onMapReady={(map) => {
                              leafletMapRef.current = map;
                            }}
                            onBoundsChange={handleMapBoundsChange}
                            enableRoadClick={mapLayers.liveTraffic}
                            onRoadClick={handleRoadClick}
                          />

                          <WardBoundariesLayer
                            enabled={mapLayers.wardBoundaries}
                            onStatusChange={setWardStatus}
                          />

                          <HeatmapLayer
                            enabled={mapLayers.heatmap}
                            points={heatmapPoints}
                          />

                          <MapHoverAnchor
                            lat={hoveredMapItem?.lat ?? null}
                            lng={hoveredMapItem?.lng ?? null}
                            onPointChange={setHoveredMapCoords}
                            onClear={clearHoveredMapItem}
                          />

                          {/* Highlighted clicked road segment */}
                          {flowSegment && flowSegment.coordinates.length > 1 && (
                            <Polyline
                              positions={flowSegment.coordinates}
                              pathOptions={{
                                color: flowSegment.roadClosure
                                  ? "#111827"
                                  : flowSegment.speedReductionPct >= 35
                                    ? "#EA580C"
                                    : "#16A34A",
                                weight: 6,
                                opacity: 0.92,
                              }}
                            />
                          )}

                          {/* TomTom Traffic Incidents & Road Closures */}
                          {mapLayers.trafficIncidents &&
                            trafficIncidents.map((tInc) => (
                              <React.Fragment key={tInc.id}>
                                {tInc.line.length > 1 && (
                                  <Polyline
                                    positions={tInc.line}
                                    pathOptions={{
                                      color: tInc.isClosure ? "#DC2626" : "#F59E0B",
                                      weight: tInc.isClosure ? 5 : 4,
                                      dashArray: tInc.isClosure ? "8 6" : undefined,
                                      opacity: 0.9,
                                    }}
                                  />
                                )}
                                <CircleMarker
                                  center={tInc.point}
                                  radius={7}
                                  pathOptions={{
                                    color: "#0F172A",
                                    fillColor: tInc.isClosure
                                      ? "#DC2626"
                                      : "#F59E0B",
                                    fillOpacity: 0.95,
                                    weight: 2,
                                  }}
                                >
                                  <Popup>
                                    <div className="min-w-[190px] font-body space-y-1">
                                      <div className="flex items-center justify-between gap-2">
                                        <span className="text-xs font-bold text-[#0F172A]">
                                          {tInc.label}
                                        </span>
                                        <span
                                          className={`text-[9.5px] font-bold px-1.5 py-0.5 rounded-full ${
                                            tInc.isClosure
                                              ? "bg-red-100 text-red-700"
                                              : "bg-amber-100 text-amber-800"
                                          }`}
                                        >
                                          {tInc.isClosure ? "Closed" : "Traffic"}
                                        </span>
                                      </div>
                                      <p className="text-[11px] text-[#475569] leading-snug">
                                        {tInc.description}
                                      </p>
                                      {(tInc.from || tInc.to) && (
                                        <p className="text-[10px] text-[#64748B]">
                                          {[tInc.from, tInc.to]
                                            .filter(Boolean)
                                            .join(" → ")}
                                        </p>
                                      )}
                                      {tInc.delaySeconds > 0 && (
                                        <p className="text-[10.5px] font-semibold text-[#EA580C]">
                                          Delay: ~{Math.max(1, Math.round(tInc.delaySeconds / 60))} min
                                        </p>
                                      )}
                                    </div>
                                  </Popup>
                                </CircleMarker>
                              </React.Fragment>
                            ))}

                          {/* User current location marker */}
                          {userLocationPin && (
                            <CircleMarker
                              center={userLocationPin}
                              radius={8}
                              pathOptions={{
                                color: "#ffffff",
                                fillColor: "#2563EB",
                                fillOpacity: 0.95,
                                weight: 3,
                              }}
                            >
                              <Popup>
                                <span className="text-xs font-semibold text-[#0F172A]">
                                  Your current location
                                </span>
                              </Popup>
                            </CircleMarker>
                          )}

                          {/* Searched location pin */}
                          {searchResultPin && (
                            <CircleMarker
                              center={[searchResultPin.lat, searchResultPin.lng]}
                              radius={8}
                              pathOptions={{
                                color: "#0F172A",
                                fillColor: "#F97316",
                                fillOpacity: 0.95,
                                weight: 2.5,
                              }}
                            >
                              <Popup>
                                <span className="text-xs font-medium text-[#0F172A]">
                                  {searchResultPin.label}
                                </span>
                              </Popup>
                            </CircleMarker>
                          )}

                          {/* Civic Reports & Optional Marker Clustering */}
                          {mapLayers.civicReports &&
                            filteredMapIncidents.map((inc) => {
                              const sev = getSeverityMeta(inc.maxSeverity);
                              const isMultiCluster =
                                mapLayers.markerClustering && inc.reportCount > 1;
                              const clusterRadius = Math.min(
                                30,
                                14 + inc.reportCount * 3
                              );

                              return (
                                <React.Fragment key={inc.id}>
                                  {isMultiCluster && (
                                    <>
                                      <MapCircle
                                        center={[inc.centroidLat, inc.centroidLng]}
                                        radius={150}
                                        pathOptions={{
                                          color: sev.hex,
                                          fillColor: sev.hex,
                                          fillOpacity: 0.14,
                                          weight: 2,
                                          dashArray: "6 4",
                                        }}
                                      />
                                      <CircleMarker
                                        center={[inc.centroidLat, inc.centroidLng]}
                                        radius={clusterRadius}
                                        pathOptions={{
                                          color: sev.hex,
                                          fillColor: sev.hex,
                                          fillOpacity: 0.28,
                                          weight: 2.5,
                                        }}
                                        eventHandlers={{
                                          mouseover: () =>
                                            setHoveredMapItem({
                                              id: `cluster:${inc.id}`,
                                              kind: "cluster",
                                              incident: inc,
                                              lat: inc.centroidLat,
                                              lng: inc.centroidLng,
                                              radius: clusterRadius,
                                            }),
                                          mouseout: () =>
                                            setHoveredMapItem((prev) =>
                                              prev?.id === `cluster:${inc.id}`
                                                ? null
                                                : prev
                                            ),
                                        }}
                                      >
                                        <MapTooltip
                                          permanent
                                          direction="center"
                                          opacity={1}
                                          className="cluster-count-tooltip"
                                        >
                                          {inc.reportCount}
                                        </MapTooltip>
                                        <Popup>
                                          <div className="min-w-[210px] font-body">
                                            <div className="flex items-center justify-between gap-2 mb-1">
                                              <span className="inline-flex items-center gap-1 font-semibold text-gray-900 text-xs">
                                                <CategoryIcon
                                                  category={inc.category}
                                                  className="w-3.5 h-3.5 text-brand-500"
                                                />
                                                <span>
                                                  {getClusterTopicLabel(
                                                    inc,
                                                    categoryLabels
                                                  )}
                                                </span>
                                              </span>
                                              <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-orange-100 text-orange-700">
                                                Cluster ({inc.reportCount})
                                              </span>
                                            </div>
                                            <p className="text-xs text-gray-600 line-clamp-3 mb-1">
                                              {inc.aiSummary ||
                                                inc.reports[0]
                                                  ?.structuredDescription ||
                                                "Clustered civic incident"}
                                            </p>
                                            <span className="inline-block mb-2 text-[9px] font-semibold px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200">
                                              AI-generated, unverified
                                            </span>
                                            <div className="flex items-center justify-between text-[11px] text-gray-500 mb-2">
                                              <span>{sev.label}</span>
                                              <span>
                                                {STATUS_META[inc.status]?.label ||
                                                  inc.status}
                                              </span>
                                            </div>
                                            <button
                                              type="button"
                                              onClick={() =>
                                                openIncidentDrawer({ incident: inc })
                                              }
                                              className="w-full py-1.5 px-3 bg-brand-500 text-white rounded-lg text-xs font-semibold hover:bg-brand-600 transition-colors"
                                            >
                                              Inspect Cluster →
                                            </button>
                                          </div>
                                        </Popup>
                                      </CircleMarker>
                                    </>
                                  )}

                                  {inc.reports.map((rep, idx) => {
                                    const baseLat = rep.lat ?? inc.centroidLat;
                                    const baseLng = rep.lng ?? inc.centroidLng;
                                    const angle =
                                      (idx / Math.max(1, inc.reports.length)) *
                                      Math.PI *
                                      2;
                                    const offset =
                                      isMultiCluster && inc.reports.length > 1
                                        ? 0.00018
                                        : 0;
                                    const ptLat = baseLat + Math.sin(angle) * offset;
                                    const ptLng = baseLng + Math.cos(angle) * offset;
                                    const repSev = getSeverityMeta(rep.severity);
                                    const dotRadius = isMultiCluster ? 5.5 : 7.5;

                                    return (
                                      <CircleMarker
                                        key={rep.id}
                                        center={[ptLat, ptLng]}
                                        radius={dotRadius}
                                        pathOptions={{
                                          color: "#ffffff",
                                          fillColor: repSev.hex,
                                          fillOpacity: 0.96,
                                          weight: 2.2,
                                        }}
                                        eventHandlers={{
                                          mouseover: () =>
                                            setHoveredMapItem({
                                              id: `report:${rep.id}`,
                                              kind: "report",
                                              report: rep,
                                              lat: ptLat,
                                              lng: ptLng,
                                              radius: dotRadius,
                                            }),
                                          mouseout: () =>
                                            setHoveredMapItem((prev) =>
                                              prev?.id === `report:${rep.id}`
                                                ? null
                                                : prev
                                            ),
                                        }}
                                      >
                                        <Popup>
                                          <div className="min-w-[200px] font-body">
                                            <div className="flex items-center justify-between gap-2 mb-1">
                                              <span className="inline-flex items-center gap-1 font-semibold text-gray-900 text-xs">
                                                <CategoryIcon
                                                  category={rep.category}
                                                  className="w-3.5 h-3.5 text-brand-500"
                                                />
                                                <span>
                                                  {getReportTopicLabel(
                                                    rep,
                                                    categoryLabels
                                                  )}
                                                </span>
                                              </span>
                                              <span className="text-[10px] font-mono text-gray-500">
                                                {rep.trackingRef}
                                              </span>
                                            </div>
                                            <p className="text-xs text-gray-600 line-clamp-3 mb-1.5">
                                              {rep.structuredDescription}
                                            </p>
                                            <div className="flex items-center justify-between text-[11px] text-gray-500 mb-2">
                                              <span>
                                                {rep.locationText ||
                                                  "Pinned location"}
                                              </span>
                                              <span>
                                                {STATUS_META[rep.status]?.label ||
                                                  rep.status}
                                              </span>
                                            </div>
                                            <button
                                              type="button"
                                              onClick={() =>
                                                openIncidentDrawer({ report: rep })
                                              }
                                              className="w-full py-1.5 px-3 bg-brand-500 text-white rounded-lg text-xs font-semibold hover:bg-brand-600 transition-colors"
                                            >
                                              View Report →
                                            </button>
                                          </div>
                                        </Popup>
                                      </CircleMarker>
                                    );
                                  })}
                                </React.Fragment>
                              );
                            })}
                        </MapContainer>
                      );
                    })()}

                    {/* Floating Search & Action Controls */}
                    <MapControlsBar
                      onZoomIn={() => leafletMapRef.current?.zoomIn()}
                      onZoomOut={() => leafletMapRef.current?.zoomOut()}
                      onResetView={() => {
                        setSearchResultPin(null);
                        leafletMapRef.current?.flyTo(mapCenter, 13, {
                          duration: 0.7,
                        });
                      }}
                      onLocateUser={handleLocateUser}
                      isLocating={isLocatingUser}
                      locateError={locateError}
                      isFullscreen={isMapFullscreen}
                      onToggleFullscreen={handleToggleMapFullscreen}
                      onSelectLocation={(lat, lng, label) => {
                        setSearchResultPin({ lat, lng, label });
                        leafletMapRef.current?.flyTo([lat, lng], 15, {
                          duration: 0.9,
                        });
                      }}
                    />

                    {/* Top-right Collapsible Layers Panel */}
                    <div className="absolute top-3 right-3 z-[920]">
                      <MapLayersPanel
                        layers={mapLayers}
                        onToggle={handleToggleMapLayer}
                        trafficLoading={trafficLoading}
                        trafficError={trafficError}
                        trafficConfigured={
                          trafficConfigured || Boolean(tomTomBrowserKey)
                        }
                        trafficLastUpdated={trafficLastUpdated}
                        trafficIncidentCount={trafficIncidents.length}
                        wardStatus={wardStatus}
                        onRefreshTraffic={() => {
                          void fetchTrafficIncidents();
                        }}
                      />
                    </div>

                    {/* Bottom-left Floating Map Style Switcher */}
                    <div className="absolute bottom-6 left-3 z-[910]">
                      <MapStyleSwitcher
                        activeStyle={mapStyle}
                        onChange={setMapStyle}
                      />
                    </div>

                    {/* Clicked Road Flow Segment Info Card */}
                    <TrafficFlowCard
                      loading={flowLoading}
                      error={flowError}
                      segment={flowSegment}
                      onClose={() => {
                        setFlowSegment(null);
                        setFlowError(null);
                      }}
                    />

                    {/* Hover Preview Card positioned cleanly beside hovered dot or cluster */}
                    {hoveredMapItem &&
                      hoveredMapCoords &&
                      (() => {
                        const cardWidth = 256;
                        const estHeight = 258;
                        const gap = hoveredMapItem.radius + 14;
                        const preferRight =
                          hoveredMapCoords.x + gap + cardWidth <=
                          hoveredMapCoords.width - 10;
                        const left = preferRight
                          ? hoveredMapCoords.x + gap
                          : Math.max(10, hoveredMapCoords.x - gap - cardWidth);
                        const top = Math.max(
                          10,
                          Math.min(
                            hoveredMapCoords.height - estHeight - 10,
                            hoveredMapCoords.y - estHeight / 2
                          )
                        );

                        const isCluster = hoveredMapItem.kind === "cluster";
                        const inc = isCluster ? hoveredMapItem.incident : null;
                        const rep = !isCluster ? hoveredMapItem.report : null;

                        const photos = isCluster
                          ? Array.from(
                              new Set(
                                inc!.reports.flatMap((r) =>
                                  Array.isArray(r.photoUrls) ? r.photoUrls : []
                                )
                              )
                            ).filter(Boolean)
                          : Array.isArray(rep!.photoUrls)
                            ? rep!.photoUrls.filter(Boolean)
                            : [];
                        const heroPhoto = photos[0] ?? null;

                        const topic = isCluster
                          ? getClusterTopicLabel(inc!, categoryLabels)
                          : getReportTopicLabel(rep!, categoryLabels);
                        const category = isCluster ? inc!.category : rep!.category;
                        const statusKey = isCluster ? inc!.status : rep!.status;
                        const statusMeta = STATUS_META[statusKey] || {
                          label: statusKey,
                          dotClass: "bg-gray-400",
                          badgeClass: "bg-gray-100 text-gray-700",
                          textClass: "text-gray-700",
                        };
                        const sevMeta = getSeverityMeta(
                          isCluster ? inc!.maxSeverity : rep!.severity
                        );
                        const summary = isCluster
                          ? inc!.aiSummary ||
                            inc!.reports[0]?.structuredDescription ||
                            "Clustered civic incident"
                          : rep!.structuredDescription ||
                            rep!.summary ||
                            "Citizen civic report";
                        const location = isCluster
                          ? inc!.reports[0]?.locationText || "150m geo-cluster"
                          : rep!.locationText || "Pinned location";

                        return (
                          <div
                            style={{
                              left: `${left}px`,
                              top: `${top}px`,
                              width: `${cardWidth}px`,
                            }}
                            className="pointer-events-none absolute z-[1000] rounded-2xl bg-white/95 backdrop-blur-sm border border-[#DCE3E1] shadow-[0_18px_40px_-14px_rgba(15,23,42,0.32)] overflow-hidden transition-[opacity,transform] duration-150 ease-out animate-fade-slide"
                          >
                            {/* Evidence Photo Banner */}
                            <div className="relative h-28 w-full bg-[#F1F5F4] border-b border-[#DCE3E1] overflow-hidden">
                              {heroPhoto ? (
                                // eslint-disable-next-line @next/next/no-img-element
                                <img
                                  src={heroPhoto}
                                  alt={topic}
                                  className="w-full h-full object-cover"
                                />
                              ) : (
                                <div className="w-full h-full flex flex-col items-center justify-center gap-1 text-[#64748B]">
                                  <ImageIcon className="w-5 h-5 opacity-60" />
                                  <span className="text-[10px] font-medium">
                                    No photo attached
                                  </span>
                                </div>
                              )}

                              {/* Top-left cluster count or tracking ref badge */}
                              <span className="absolute top-2 left-2 inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-[#0F172A]/85 text-white backdrop-blur-xs">
                                {isCluster
                                  ? `${inc!.reportCount} Reports`
                                  : rep!.trackingRef}
                              </span>

                              {photos.length > 1 && (
                                <span className="absolute bottom-2 right-2 inline-flex items-center px-1.5 py-0.5 rounded-md text-[10px] font-semibold bg-[#0F172A]/80 text-white">
                                  +{photos.length - 1} photos
                                </span>
                              )}
                            </div>

                            {/* Info Body */}
                            <div className="p-3 space-y-2">
                              <div className="flex items-start justify-between gap-2">
                                <div className="inline-flex items-center gap-1.5 min-w-0">
                                  <CategoryIcon
                                    category={category}
                                    className="w-3.5 h-3.5 text-[#F97316] shrink-0"
                                  />
                                  <p className="text-xs font-bold text-[#0F172A] truncate">
                                    {topic}
                                  </p>
                                </div>
                                <span
                                  className={`inline-flex items-center px-1.5 py-0.5 rounded-full text-[9.5px] font-semibold shrink-0 ${sevMeta.badgeClass}`}
                                >
                                  {sevMeta.label}
                                </span>
                              </div>

                              <p className="text-[11px] text-[#475569] leading-snug line-clamp-2">
                                {summary}
                              </p>

                              <div className="pt-1.5 border-t border-[#DCE3E1]/80 flex items-center justify-between gap-2">
                                <span className="inline-flex items-center gap-1 text-[10px] text-[#64748B] truncate">
                                  <MapPin className="w-3 h-3 shrink-0" />
                                  <span className="truncate">{location}</span>
                                </span>
                                <span
                                  className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[9.5px] font-semibold shrink-0 ${statusMeta.badgeClass}`}
                                >
                                  <span
                                    className={`w-1.5 h-1.5 rounded-full ${statusMeta.dotClass}`}
                                  />
                                  {statusMeta.label}
                                </span>
                              </div>
                            </div>
                          </div>
                        );
                      })()}
                  </div>
                </div>

                {/* Active Clusters List (2+ reports only) */}
                {(() => {
                  const activeMapClusters = filteredMapIncidents.filter(
                    (inc) => inc.reportCount >= 2
                  );
                  return (
                    <div className="bg-white rounded-2xl shadow-card border border-gray-100 p-4 sm:p-5 flex flex-col h-[400px] lg:h-[540px]">
                      <h2 className="font-heading text-lg font-bold text-gray-900 mb-1">
                        Active Clusters ({activeMapClusters.length})
                      </h2>
                      <p className="text-xs text-gray-500 mb-4">
                        Clusters with 2 or more grouped reports
                      </p>

                      <div className="flex-1 overflow-y-auto space-y-2.5 pr-1">
                        {loading ? (
                          <div className="space-y-2.5">
                            {[1, 2, 3, 4].map((i) => (
                              <div
                                key={i}
                                className="h-24 rounded-xl bg-cream-200/70 animate-pulse"
                              />
                            ))}
                          </div>
                        ) : activeMapClusters.length === 0 ? (
                          <div className="text-center py-12 text-xs text-gray-500">
                            No clusters with 2+ reports match your current map filters.
                          </div>
                        ) : (
                          activeMapClusters.map((inc) => {
                        const sev = getSeverityMeta(inc.maxSeverity);
                        const statusMeta =
                          STATUS_META[inc.status] || STATUS_META.RECEIVED;
                        return (
                          <button
                            key={inc.id}
                            type="button"
                            onClick={() => openIncidentDrawer({ incident: inc })}
                            className="w-full text-left p-3.5 rounded-xl bg-cream-100/80 hover:bg-cream-200 border border-orange-100/80 transition-all"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-gray-900">
                                <CategoryIcon
                                  category={inc.category}
                                  className="w-4 h-4 text-brand-500"
                                />
                                <span>{getClusterTopicLabel(inc, categoryLabels)}</span>
                              </span>
                              <span
                                className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${sev.badgeClass}`}
                              >
                                {sev.label}
                              </span>
                            </div>
                            <p className="text-xs text-gray-600 mt-1.5 line-clamp-2">
                              {inc.aiSummary ||
                                inc.reports[0]?.structuredDescription ||
                                "Clustered incident"}
                            </p>
                            <span className="inline-block mt-1 text-[9px] font-semibold px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200">
                              AI-generated, unverified
                            </span>
                            <div className="flex items-center justify-between mt-2.5 text-[11px] text-gray-500">
                              <span className="inline-flex items-center gap-1.5">
                                <span
                                  className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                                    inc.reportCount > 1
                                      ? "bg-orange-100 text-orange-700"
                                      : "bg-gray-100 text-gray-600"
                                  }`}
                                >
                                  {inc.reportCount > 1
                                    ? `Cluster (${inc.reportCount})`
                                    : "1 Report"}
                                </span>
                                {inc.reports[0]?.locationText && (
                                  <span className="truncate max-w-[110px]">
                                    • {inc.reports[0].locationText}
                                  </span>
                                )}
                              </span>
                              <span
                                className={`inline-flex items-center gap-1 font-medium ${statusMeta.textClass}`}
                              >
                                <span
                                  className={`w-1.5 h-1.5 rounded-full ${statusMeta.dotClass}`}
                                />
                                {statusMeta.label}
                              </span>
                            </div>
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>
                  );
                })()}
              </div>

              <RecurrenceInsightsPanel onUpdated={() => void loadDashboardData({ silent: true })} />
            </div>
          )}

          {activeTab === "human_review" && (
            <HumanReviewPanel
              officerUserId={adminUser?.email || "officer-console"}
              onActionComplete={() => void loadDashboardData({ silent: true })}
            />
          )}

          {activeTab === "supervisor" && isSuperadminRole(adminUser?.role) && (
            <SupervisorPanel
              reports={reports}
              onSweepComplete={() => void loadDashboardData({ silent: true })}
              onOpenReport={(reportIdOrRef) => {
                const found = reports.find(
                  (r) => r.id === reportIdOrRef || r.trackingRef === reportIdOrRef
                );
                if (found) openIncidentDrawer({ report: found });
              }}
            />
          )}

          {/* ============================================ */}
          {/* TAB 4: OUTBOX                                */}
          {/* ============================================ */}
          {activeTab === "outbox" && <OutboxPanel />}

          {/* ============================================ */}
          {/* TAB: POLICIES (SUPERADMIN / OFFICER)         */}
          {/* ============================================ */}
          {activeTab === "policies" &&
            (isSuperadminRole(adminUser?.role) ? (
              <PolicyManagementPanel onPolicyChanged={() => void loadDashboardData({ silent: true })} />
            ) : (
              <OfficerPoliciesPanel />
            ))}

          {activeTab === "accounts" && isSuperadminRole(adminUser?.role) && (
            <AdminAccountsPanel currentUserId={adminUser?.id} />
          )}

          {/* ============================================ */}
          {/* TAB 5: SETTINGS                              */}
          {/* ============================================ */}
          {activeTab === "settings" && (
            <div className="max-w-3xl space-y-6">
              <div>
                <h1 className="font-heading text-2xl sm:text-3xl font-bold text-gray-900">
                  Authority Settings
                </h1>
                <p className="text-sm text-gray-600 mt-1">
                  Configure moderation safeguards, geo-clustering defaults, and
                  officer preferences.
                </p>
              </div>

              <div className="bg-white rounded-2xl shadow-card border border-gray-100 p-6 space-y-6">
                <div className="flex items-center justify-between pb-5 border-b border-gray-100">
                  <div>
                    <h3 className="text-sm font-semibold text-gray-900 font-body">
                      Mask Citizen Profanity by Default
                    </h3>
                    <p className="text-xs text-gray-500 mt-0.5">
                      Hide raw profanity in quotes while preserving an explicit
                      &ldquo;Show original&rdquo; audit toggle.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setMaskProfanityDefault((v) => !v)}
                    className={`w-12 h-6 rounded-full transition-colors p-0.5 ${
                      maskProfanityDefault ? "bg-brand-500" : "bg-gray-300"
                    }`}
                    aria-pressed={maskProfanityDefault}
                  >
                    <div
                      className={`w-5 h-5 rounded-full bg-white shadow transition-transform ${
                        maskProfanityDefault ? "translate-x-6" : "translate-x-0"
                      }`}
                    />
                  </button>
                </div>

                <div className="flex items-center justify-between pb-5 border-b border-gray-100">
                  <div>
                    <h3 className="text-sm font-semibold text-gray-900 font-body">
                      Auto-Highlight Safety &amp; Escalation Flags
                    </h3>
                    <p className="text-xs text-gray-500 mt-0.5">
                      Pin incidents with urgent safety risks or escalation warnings to
                      the top of Priority Incidents.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setAutoEscalateAlerts((v) => !v)}
                    className={`w-12 h-6 rounded-full transition-colors p-0.5 ${
                      autoEscalateAlerts ? "bg-brand-500" : "bg-gray-300"
                    }`}
                    aria-pressed={autoEscalateAlerts}
                  >
                    <div
                      className={`w-5 h-5 rounded-full bg-white shadow transition-transform ${
                        autoEscalateAlerts ? "translate-x-6" : "translate-x-0"
                      }`}
                    />
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 bg-cream-100 p-4 rounded-xl border border-orange-100">
                  <div>
                    <p className="text-[11px] uppercase tracking-wider text-gray-500 font-semibold">
                      Clustering Radius
                    </p>
                    <p className="text-sm font-semibold text-gray-900 mt-0.5">
                      150 meters (compatible categories)
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] uppercase tracking-wider text-gray-500 font-semibold">
                      Cluster Time Window
                    </p>
                    <p className="text-sm font-semibold text-gray-900 mt-0.5">
                      14 days rolling window
                    </p>
                  </div>
                </div>

                <div className="flex items-center justify-between pt-2">
                  {settingsSaved ? (
                    <span className="text-xs font-medium text-emerald-600">
                      ✓ Preferences saved for this session
                    </span>
                  ) : (
                    <span className="text-xs text-gray-400">
                      Signed in as Amit Sharma (Municipal Authority)
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setSettingsSaved(true);
                      setTimeout(() => setSettingsSaved(false), 3000);
                    }}
                    className="btn-primary text-xs py-2.5 px-5"
                  >
                    Save Preferences
                  </button>
                </div>
              </div>

              {isSuperadminRole(adminUser?.role) && (
                <DemoSupportPanel onChanged={() => void loadDashboardData({ silent: true })} />
              )}
            </div>
          )}
        </main>
      </div>

      {/* ============================================ */}
      {/* INCIDENT / REPORT CENTERED CARD POPUP        */}
      {/* ============================================ */}
      {selectedIncident && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-6">
          {/* Backdrop */}
          <div
            className="fixed inset-0 bg-[#0F172A]/45 backdrop-blur-[2px] transition-opacity"
            onClick={() => setSelectedIncident(null)}
          />

          {/* Centered Card Modal (bottom sheet on mobile, unchanged on sm:+) */}
          <div
            role="dialog"
            aria-modal="true"
            className="relative z-10 w-full max-w-3xl max-h-[92dvh] sm:max-h-[90vh] bg-white rounded-t-3xl sm:rounded-3xl shadow-[0_24px_60px_-15px_rgba(15,23,42,0.22)] border border-[#DCE3E1] flex flex-col overflow-hidden animate-fade-slide"
          >
            {/* Subtle Editorial Header */}
            <div className="px-4 py-4 sm:px-6 sm:py-5 border-b border-[#DCE3E1] bg-[#F8FAFC] flex items-start justify-between gap-3 sm:gap-4 shrink-0">
              <div className="flex items-start gap-3.5 min-w-0">
                <div className="w-10 h-10 rounded-2xl bg-white border border-[#DCE3E1] shadow-2xs flex items-center justify-center shrink-0 mt-0.5">
                  <CategoryIcon category={selectedIncident.category} className="w-5 h-5 text-[#F97316]" />
                </div>
                <div className="min-w-0 space-y-2">
                  <h2 className="font-heading text-lg sm:text-xl font-bold text-[#0F172A]">
                    {selectedIncident.reports[0]?.subcategory
                      ? `${getCategoryLabel(selectedIncident.category)} — ${selectedIncident.reports[0].subcategory}`
                      : getCategoryLabel(selectedIncident.category)}
                  </h2>

                {/* Organized Metadata & Status Row */}
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span
                    className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full font-medium ${
                      (STATUS_META[selectedIncident.status] || STATUS_META.RECEIVED)
                        .badgeClass
                    }`}
                  >
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${
                        (
                          STATUS_META[selectedIncident.status] ||
                          STATUS_META.RECEIVED
                        ).dotClass
                      }`}
                    />
                    {(STATUS_META[selectedIncident.status] || STATUS_META.RECEIVED).label}
                  </span>
                  <span
                    className={`px-2.5 py-0.5 rounded-full font-semibold ${
                      getSeverityMeta(selectedIncident.maxSeverity).badgeClass
                    }`}
                  >
                    {getSeverityMeta(selectedIncident.maxSeverity).label} ({selectedIncident.maxSeverity}/5)
                  </span>

                  {selectedIncident.reports[0]?.trackingRef && (
                    <span className="font-mono text-[11px] font-semibold text-gray-600 pl-1">
                      #{selectedIncident.reports[0].trackingRef}
                    </span>
                  )}
                  {selectedIncident.reports[0]?.appliedPolicyVersionTag && (
                    <span className="px-2 py-0.5 rounded-full text-[11px] font-mono font-semibold bg-[#EAF3FF] text-[#102B4E] border border-[#102B4E]/15">
                      Policy {selectedIncident.reports[0].appliedPolicyVersionTag}
                    </span>
                  )}
                  {selectedIncident.reportCount > 1 && (
                    <span className="text-[11px] font-medium text-brand-700">
                      • {selectedIncident.reportCount} reports grouped
                    </span>
                  )}
                  {(selectedIncident.reports[0]?.sensitive ||
                    selectedIncident.reports[0]?.identityHidden) && (
                    <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-red-50 text-red-700 border border-red-200">
                      Sensitive
                    </span>
                  )}
                  {selectedIncident.hasEscalation && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-red-100 text-red-700">
                      <AlertTriangle className="w-3 h-3" />
                      Escalated
                    </span>
                  )}
                  {drawerLoading && (
                    <span className="text-[11px] text-gray-400 animate-pulse">
                      Syncing...
                    </span>
                  )}
                </div>
              </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setShowPrintReport(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-[#DCE3E1] bg-white text-[#0F172A] hover:bg-[#F1F5F4] text-xs font-semibold transition-colors"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Print Report</span>
                </button>

                <button
                  type="button"
                  onClick={() => setSelectedIncident(null)}
                  className="p-2 rounded-xl text-gray-500 hover:text-gray-900 hover:bg-white transition-colors"
                  aria-label="Close popup"
                >
                  <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth={2}
                      d="M6 18L18 6M6 6l12 12"
                    />
                  </svg>
                </button>
              </div>

              {showPrintReport && selectedIncident && (
                <PrintableReportModal
                  onClose={() => setShowPrintReport(false)}
                  report={{
                    trackingRef:
                      selectedIncident.reports[0]?.trackingRef || selectedIncident.id,
                    category: selectedIncident.category,
                    status: selectedIncident.status,
                    severity: selectedIncident.maxSeverity,
                    locationText:
                      selectedIncident.reports.find((r) => r.locationText)?.locationText ||
                      `${selectedIncident.centroidLat.toFixed(4)}, ${selectedIncident.centroidLng.toFixed(4)}`,
                    structuredDescription:
                      selectedIncident.aiSummary ||
                      selectedIncident.reports[0]?.structuredDescription ||
                      "Clustered civic incident",
                    originalText: selectedIncident.reports[0]?.originalText || null,
                    emotionTags: selectedIncident.reports[0]?.emotionTags || [],
                    emotionIntensity:
                      selectedIncident.reports[0]?.emotionIntensity || null,
                    urgencyReason: selectedIncident.reports[0]?.urgencyReason || null,
                    safetyRisk: selectedIncident.reports.some((r) => r.safetyRisk),
                    abusiveLanguage: selectedIncident.reports.some(
                      (r) => r.abusiveLanguage
                    ),
                    escalationFlag: selectedIncident.hasEscalation,
                    createdAt: selectedIncident.firstReportedAt,
                    photoUrls: drawerPhotos,
                    statusUpdates: drawerTimeline,
                    clusterReportCount: selectedIncident.reportCount,
                  }}
                />
              )}
            </div>

            {/* Card Scrollable Body */}
            <div className="flex-1 overflow-y-auto p-6 space-y-5">
              {/* Key Info: Category, Location, Urgency, Clustering */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 rounded-2xl bg-[#F8FAFC] border border-[#DCE3E1] p-4 text-xs">
                <div>
                  <span className="text-[10px] font-mono uppercase tracking-wider text-[#475569]">
                    Location
                  </span>
                  <p className="mt-0.5 font-semibold text-[#0F172A] flex items-start gap-1">
                    <MapPin className="w-3.5 h-3.5 text-[#0F172A] shrink-0 mt-0.5" />
                    <span>
                      {selectedIncident.reports.find((r) => r.locationText)?.locationText ||
                        selectedIncident.reports.find((r) => r.address)?.address ||
                        `${selectedIncident.centroidLat.toFixed(4)}, ${selectedIncident.centroidLng.toFixed(4)}`}
                    </span>
                  </p>
                </div>

                <div>
                  <span className="text-[10px] font-mono uppercase tracking-wider text-gray-500">
                    Urgency
                  </span>
                  <p className="mt-0.5 font-semibold text-gray-900">
                    {selectedIncident.reports[0]?.urgencyReason ||
                      `${getSeverityMeta(selectedIncident.maxSeverity).label} (${selectedIncident.maxSeverity}/5)`}
                  </p>
                </div>

                <div>
                  <span className="text-[10px] font-mono uppercase tracking-wider text-gray-500">
                    Clustering Info
                  </span>
                  <p className="mt-0.5 font-semibold text-gray-900">
                    {selectedIncident.reportCount > 1
                      ? `Part of a cluster of ${selectedIncident.reportCount} reports`
                      : "Single report (not clustered)"}
                  </p>
                  {selectedIncident.reportCount > 1 && (
                    <p className="text-[11px] text-gray-500 mt-0.5">
                      First reported {formatDateTime(selectedIncident.firstReportedAt)} • Latest{" "}
                      {formatDateTime(selectedIncident.lastReportedAt)}
                    </p>
                  )}
                </div>
              </div>

              {/* Description Details: AI-Generated Common Description & Hidden User-Reported Info */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="rounded-2xl bg-white border border-gray-200 p-4 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-gray-600">
                      {selectedIncident.reportCount > 1
                        ? "Common Cluster Description"
                        : "Official Description"}
                    </span>
                    <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200">
                      AI-generated
                    </span>
                  </div>
                  <p className="text-sm text-gray-800 leading-relaxed">
                    {selectedIncident.aiSummary ||
                      selectedIncident.reports[0]?.structuredDescription ||
                      "No description available."}
                  </p>
                </div>

                <div className="rounded-2xl bg-cream-50 border border-orange-100 p-4 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-brand-700">
                      User-Reported Info
                    </span>
                    <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-white text-gray-600 border border-gray-200">
                      Personal details hidden
                    </span>
                  </div>
                  <p className="text-xs text-gray-800 italic leading-relaxed">
                    &ldquo;
                    {selectedIncident.reports[0]?.citizenVoiceSummary ||
                      (maskProfanityDefault
                        ? maskProfanity(selectedIncident.reports[0]?.originalText || "")
                        : selectedIncident.reports[0]?.originalText || "No verbatim statement available.")}
                    &rdquo;
                  </p>
                </div>
              </div>

              {/* Photo Evidence & AI Image Verification */}
              <div className="rounded-2xl border border-gray-200/80 bg-white p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-heading text-sm font-bold text-gray-900">
                    Photo Evidence &amp; AI Image Verification
                  </h3>
                  <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-cream-100 text-gray-600">
                    {drawerPhotos.length} photo{drawerPhotos.length === 1 ? "" : "s"}
                  </span>
                </div>

                {drawerPhotos.length > 0 ? (
                  <div className="space-y-3">
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                      {drawerPhotos.map((url, idx) => (
                        <button
                          key={`${url}-${idx}`}
                          type="button"
                          onClick={() => setLightboxUrl(url)}
                          className="group relative aspect-video rounded-xl overflow-hidden border border-gray-200 bg-cream-200"
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={url}
                            alt={`Incident evidence ${idx + 1}`}
                            className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-200"
                          />
                        </button>
                      ))}
                    </div>

                    {/* Per-report AI image description and complaint verification */}
                    <div className="space-y-2.5 pt-1">
                      {selectedIncident.reports
                        .filter((rep) => Array.isArray(rep.photoUrls) && rep.photoUrls.length > 0)
                        .map((rep) => {
                          const ia = rep.imageAnalysis;
                          const isAnalyzing = analyzingImageReportId === rep.id;
                          const badgeConfig =
                            ia?.overallMatch === "MATCH"
                              ? {
                                  label: "Verified Match",
                                  cls: "bg-emerald-50 text-emerald-700 border-emerald-200",
                                  icon: <CheckCircle2 className="w-3.5 h-3.5" />,
                                }
                              : ia?.overallMatch === "PARTIAL_MATCH"
                              ? {
                                  label: "Partial Match",
                                  cls: "bg-amber-50 text-amber-800 border-amber-200",
                                  icon: <AlertTriangle className="w-3.5 h-3.5" />,
                                }
                              : ia?.overallMatch === "MISMATCH"
                              ? {
                                  label: "Mismatch Flagged",
                                  cls: "bg-red-50 text-red-700 border-red-200",
                                  icon: <ShieldAlert className="w-3.5 h-3.5" />,
                                }
                              : {
                                  label: "Needs Manual Check",
                                  cls: "bg-gray-100 text-gray-700 border-gray-200",
                                  icon: <AlertTriangle className="w-3.5 h-3.5" />,
                                };

                          return (
                            <div
                              key={rep.id}
                              className="rounded-xl border border-gray-200 bg-cream-50/70 p-3 space-y-2"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  {selectedIncident.reports.length > 1 && (
                                    <span className="text-[11px] font-mono font-semibold text-gray-600">
                                      {rep.trackingRef}
                                    </span>
                                  )}
                                  {ia ? (
                                    <span
                                      className={`inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-full border ${badgeConfig.cls}`}
                                    >
                                      {badgeConfig.icon}
                                      <span>
                                        {badgeConfig.label} · {Math.round(ia.confidence * 100)}%
                                      </span>
                                    </span>
                                  ) : (
                                    <span className="text-[11px] font-medium text-gray-600">
                                      Not analyzed yet
                                    </span>
                                  )}
                                  <span className="text-[10px] font-semibold uppercase tracking-wide px-1.5 py-0.5 rounded bg-purple-50 text-purple-700 border border-purple-200/80">
                                    {ia?.label || "AI-generated, unverified"}
                                  </span>
                                </div>

                                <button
                                  type="button"
                                  onClick={() => void handleAnalyzeImages(rep.id)}
                                  disabled={isAnalyzing}
                                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-gray-300 bg-white text-[11px] font-semibold text-gray-700 hover:bg-gray-50 disabled:opacity-60"
                                >
                                  {isAnalyzing ? (
                                    <Loader2 className="w-3 h-3 animate-spin" />
                                  ) : (
                                    <RefreshCw className="w-3 h-3" />
                                  )}
                                  <span>
                                    {isAnalyzing
                                      ? "Analyzing..."
                                      : ia
                                      ? "Re-verify"
                                      : "Verify Image"}
                                  </span>
                                </button>
                              </div>

                              {ia && (
                                <div className="space-y-1.5 text-xs text-gray-800">
                                  <div>
                                    <p className="text-[10px] font-semibold uppercase tracking-wider text-gray-500">
                                      Admin Image Description
                                    </p>
                                    <p className="mt-0.5 leading-relaxed">{ia.adminDescription}</p>
                                  </div>
                                  <div>
                                    <p className="text-[10px] font-semibold uppercase tracking-wider text-gray-500">
                                      Complaint Verification
                                    </p>
                                    <p className="mt-0.5 leading-relaxed text-gray-700">
                                      {ia.verificationSummary}
                                    </p>
                                  </div>
                                  {ia.mismatchReasons.length > 0 && (
                                    <ul className="list-disc list-inside text-[11px] text-red-700 bg-red-50/70 border border-red-200/70 rounded-lg px-2.5 py-1.5 space-y-0.5">
                                      {ia.mismatchReasons.map((reason, rIdx) => (
                                        <li key={rIdx}>{reason}</li>
                                      ))}
                                    </ul>
                                  )}
                                  {ia.images.length > 0 && (
                                    <div className="space-y-1 pt-1">
                                      {ia.images.map((imgItem, imgIdx) => (
                                        <div
                                          key={imgIdx}
                                          className="text-[11px] bg-white/90 border border-gray-200/70 rounded-lg px-2.5 py-1.5 space-y-1"
                                        >
                                          <div className="flex items-center justify-between gap-2">
                                            <span className="font-semibold text-gray-700">
                                              Photo {imgIdx + 1}:{" "}
                                              {imgItem.matchesComplaint ? "Matches" : "Discrepancy"} (
                                              {Math.round(imgItem.confidence * 100)}%)
                                            </span>
                                            {imgItem.visibleObjects.length > 0 && (
                                              <span className="text-[10px] text-gray-500 truncate max-w-[220px]">
                                                {imgItem.visibleObjects.join(", ")}
                                              </span>
                                            )}
                                          </div>
                                          <p className="text-gray-700">{imgItem.description}</p>
                                          {imgItem.concernNote && (
                                            <p className="text-[10px] text-amber-800 font-medium">
                                              Note: {imgItem.concernNote}
                                            </p>
                                          )}
                                        </div>
                                      ))}
                                    </div>
                                  )}
                                </div>
                              )}
                            </div>
                          );
                        })}
                    </div>
                  </div>
                ) : (
                  <p className="text-xs text-gray-500">
                    No photographic evidence attached.
                  </p>
                )}
              </div>

              {/* Similar Evidence (Single Simple Connecting Summary) */}
              {(() => {
                const ragCases = selectedIncident.reports.flatMap(
                  (r) => r.ragEvidence || []
                );
                const uniqueCases = Array.from(
                  new Map(ragCases.map((c) => [c.grievance_id, c])).values()
                );
                if (uniqueCases.length === 0) return null;
                const top = uniqueCases[0];
                const hasSensitiveWarning = uniqueCases.some(
                  (c) => c.sensitive_auto_closed_warning
                );
                const actorLabel =
                  top.resolution_actor === "HUMAN_OFFICER"
                    ? "a municipal officer"
                    : "the automated workflow";
                const sharedTopic = top.subcategory
                  ? `${top.category} (${top.subcategory})`
                  : top.category;
                const resolutionDetails = Array.from(
                  new Set(
                    uniqueCases
                      .map((c) => c.resolution_text?.trim())
                      .filter((t): t is string => Boolean(t))
                  )
                ).slice(0, 2);
                const feedbackNote = uniqueCases
                  .map((c) => c.citizen_feedback?.trim())
                  .find((f) => Boolean(f));

                return (
                  <div className="rounded-2xl border border-gray-200/80 bg-cream-50/70 p-4 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Sparkles className="w-4 h-4 text-brand-500" />
                        <h3 className="font-heading text-sm font-bold text-gray-900">
                          Similar Evidence (Past Cases)
                        </h3>
                      </div>
                      <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200">
                        AI-generated
                      </span>
                    </div>
                    <p className="text-xs sm:text-sm text-gray-700 leading-relaxed">
                      Like this report,{" "}
                      <span className="font-semibold text-gray-900">
                        {uniqueCases.length} past complaint
                        {uniqueCases.length === 1 ? "" : "s"}
                      </span>{" "}
                      involved{" "}
                      <span className="font-medium text-gray-900">
                        {sharedTopic}
                      </span>
                      .{" "}
                      {resolutionDetails.length > 0
                        ? `They were solved by ${actorLabel} as follows: ${resolutionDetails.join(" • ")}.`
                        : `They were reviewed and resolved by ${actorLabel}.`}
                      {top.days_to_resolve != null
                        ? ` Resolution typically took ${top.days_to_resolve} day${
                            top.days_to_resolve === 1 ? "" : "s"
                          }.`
                        : ""}
                      {feedbackNote ? ` Citizen feedback noted: "${feedbackNote}".` : ""}
                      {hasSensitiveWarning
                        ? " Because this involves a sensitive issue, it must be reviewed by an officer rather than closed automatically."
                        : ""}
                    </p>
                  </div>
                );
              })()}

              {/* Officer Question & Citizen Clarification */}
              {(() => {
                const clarificationItems = selectedIncident.reports
                  .map((r) => ({
                    report: r,
                    info: extractOfficerInfoRequest({
                      id: r.id,
                      status: r.status,
                      policyReason: r.policyReason,
                      statusUpdates: r.statusUpdates ?? [],
                      auditLogs: r.auditLogs ?? [],
                    }),
                  }))
                  .filter(
                    (
                      entry
                    ): entry is {
                      report: ReportItem;
                      info: NonNullable<ReturnType<typeof extractOfficerInfoRequest>>;
                    } => Boolean(entry.info)
                  );
                if (clarificationItems.length === 0) return null;

                return (
                  <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-amber-900">
                        <MessageSquareMore className="w-4 h-4" />
                        Officer Question &amp; Citizen Clarification
                      </span>
                      <span
                        className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                          clarificationItems.some((c) => c.info.awaitingReply)
                            ? "bg-amber-100 text-amber-900 border-amber-300"
                            : "bg-emerald-50 text-emerald-700 border-emerald-200"
                        }`}
                      >
                        {clarificationItems.some((c) => c.info.awaitingReply)
                          ? "Awaiting Reply"
                          : "Answered"}
                      </span>
                    </div>
                    {clarificationItems.map(({ report, info }) => (
                      <div key={report.id} className="space-y-2">
                        {clarificationItems.length > 1 && (
                          <div className="text-[10px] font-mono font-bold text-gray-600">
                            {report.trackingRef}
                          </div>
                        )}
                        <div className="rounded-xl bg-white border border-amber-200/80 p-3 text-xs space-y-1">
                          <div className="flex items-center justify-between text-[11px] font-semibold text-amber-900">
                            <span>Officer Asked</span>
                            <span>{formatDateTime(info.requestedAt)}</span>
                          </div>
                          <p className="text-gray-900 leading-relaxed">{info.question}</p>
                        </div>
                        {info.latestReply ? (
                          <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-3 text-xs space-y-1">
                            <div className="flex items-center justify-between text-[11px] font-semibold text-emerald-800">
                              <span>Citizen Answered</span>
                              {info.repliedAt && (
                                <span>{formatDateTime(info.repliedAt)}</span>
                              )}
                            </div>
                            <p className="text-emerald-950 font-medium leading-relaxed">
                              {info.latestReply}
                            </p>
                          </div>
                        ) : (
                          <p className="text-[11px] text-amber-800 italic">
                            Waiting for citizen response in My Reports.
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                );
              })()}

              {/* Officer Approval Actions (synced with Human Review Queue) */}
              {(() => {
                const primaryReport = selectedIncident.reports[0];
                if (!primaryReport) return null;
                const isPrimaryRejected = Boolean(
                  primaryReport.status === "REJECTED" ||
                    primaryReport.policyReason === "OFFICER_REJECTED" ||
                    primaryReport.rejectedAt
                );
                const isPrimaryApproved = Boolean(
                  !isPrimaryRejected &&
                    (["ACKNOWLEDGED", "IN_PROGRESS", "RESOLVED", "CLOSED"].includes(
                      primaryReport.status
                    ) ||
                      Boolean(primaryReport.assignedOfficerId) ||
                      (primaryReport.auditLogs ?? []).some(
                        (a) => a.action === "HUMAN_REVIEW_APPROVED"
                      ))
                );

                return (
                  <>
                    <div className="rounded-2xl border border-orange-100 bg-cream-50/70 p-4 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <h4 className="text-xs font-bold uppercase tracking-wider text-gray-700">
                            Officer Verification Actions
                          </h4>
                          <p className="text-[11px] text-gray-500">
                            Updates this complaint across both Reports and Human Review Queue.
                          </p>
                        </div>
                        <div className="flex items-center gap-1.5 flex-wrap">
                          {isPrimaryApproved && (
                            <span className="px-2.5 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-100 text-emerald-800 border border-emerald-200">
                              Approved
                            </span>
                          )}
                          {isPrimaryRejected && (
                            <span className="px-2.5 py-0.5 rounded-full text-[10px] font-semibold bg-red-100 text-red-800 border border-red-200">
                              Rejected
                            </span>
                          )}
                          {primaryReport.sensitive && (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-red-100 text-red-800 border border-red-200">
                              Sensitive · Human Only
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="flex flex-wrap gap-2">
                        {!isPrimaryApproved && !isPrimaryRejected && (
                          <button
                            type="button"
                            disabled={drawerOfficerBusy}
                            onClick={() => handleDrawerOfficerAction("APPROVE")}
                            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700 disabled:opacity-60"
                          >
                            {drawerOfficerBusy && drawerOfficerActionMode === "NONE" ? (
                              <>
                                <VoiceLoader size="xs" inline barClassName="bg-white" />
                                <span>Approving...</span>
                              </>
                            ) : (
                              "Approve"
                            )}
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={drawerOfficerBusy}
                          onClick={() => {
                            setDrawerOfficerActionMode(
                              drawerOfficerActionMode === "REJECT" ? "NONE" : "REJECT"
                            );
                            setDrawerOfficerReason("");
                          }}
                          className="px-3.5 py-1.5 rounded-xl bg-red-50 text-red-700 border border-red-200 text-xs font-semibold hover:bg-red-100 disabled:opacity-50"
                        >
                          Reject
                        </button>
                        <button
                          type="button"
                          disabled={drawerOfficerBusy}
                          onClick={() => {
                            setDrawerOfficerActionMode(
                              drawerOfficerActionMode === "REQUEST_INFO"
                                ? "NONE"
                                : "REQUEST_INFO"
                            );
                            setDrawerOfficerReason("");
                          }}
                          className="px-3.5 py-1.5 rounded-xl bg-amber-50 text-amber-800 border border-amber-200 text-xs font-semibold hover:bg-amber-100 disabled:opacity-50"
                        >
                          Request More Info
                        </button>
                      </div>

                      {drawerOfficerActionMode !== "NONE" && (
                        <div className="flex flex-col sm:flex-row gap-2 pt-1">
                          <input
                            type="text"
                            value={drawerOfficerReason}
                            disabled={drawerOfficerBusy}
                            onChange={(e) => setDrawerOfficerReason(e.target.value)}
                            onKeyDown={(e) => {
                              if (
                                e.key === "Enter" &&
                                !drawerOfficerBusy &&
                                drawerOfficerReason.trim().length >= 3
                              ) {
                                e.preventDefault();
                                handleDrawerOfficerAction(
                                  drawerOfficerActionMode,
                                  drawerOfficerReason
                                );
                              }
                            }}
                            placeholder={
                              drawerOfficerActionMode === "REJECT"
                                ? "Reason for rejection (min 3 chars)..."
                                : "What additional info is needed from citizen?"
                            }
                            className="flex-1 px-3 py-2 bg-white border border-gray-200 rounded-xl text-xs disabled:bg-gray-50 disabled:text-gray-400"
                          />
                          <button
                            type="button"
                            disabled={drawerOfficerBusy || drawerOfficerReason.trim().length < 3}
                            onClick={() =>
                              handleDrawerOfficerAction(
                                drawerOfficerActionMode,
                                drawerOfficerReason
                              )
                            }
                            className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-gray-900 text-white text-xs font-semibold hover:bg-gray-800 disabled:opacity-60 min-w-[132px]"
                          >
                            {drawerOfficerBusy ? (
                              <>
                                <VoiceLoader size="xs" inline barClassName="bg-white" />
                                <span>
                                  {drawerOfficerActionMode === "REJECT"
                                    ? "Rejecting..."
                                    : "Sending request..."}
                                </span>
                              </>
                            ) : drawerOfficerActionMode === "REJECT" ? (
                              "Confirm Reject"
                            ) : (
                              "Send Request"
                            )}
                          </button>
                        </div>
                      )}

                      {updateFeedback && (
                        <div
                          className={`p-2.5 rounded-xl text-xs font-medium border ${
                            updateFeedback.type === "success"
                              ? "bg-emerald-50 border-emerald-200 text-emerald-800"
                              : "bg-red-50 border-red-200 text-red-700"
                          }`}
                        >
                          {updateFeedback.message}
                        </div>
                      )}
                    </div>

                    {isPrimaryApproved ? (
                      <>
                        <ReportAssignmentSection
                          reportId={primaryReport.id}
                          currentDepartmentId={primaryReport.departmentId}
                          currentOfficerId={primaryReport.assignedOfficerId}
                          currentDeadline={
                            primaryReport.assignmentDeadline || primaryReport.slaDueAt
                          }
                          onAssigned={() => {
                            void loadDashboardData({ silent: true });
                          }}
                        />
                        <WorkOrdersSection
                          reportId={primaryReport.id}
                          onChanged={() => {
                            void loadDashboardData({ silent: true });
                          }}
                        />
                      </>
                    ) : !isPrimaryRejected ? (
                      <div className="rounded-2xl border border-dashed border-gray-200 bg-gray-50/70 px-4 py-3 text-[11px] text-gray-500">
                        Approve this report above to unlock Department/Branch and Officer Assignment.
                      </div>
                    ) : null}

                    <RepairVerificationSection
                      reportId={primaryReport.id}
                      currentUserId={adminUser?.id}
                      onReviewed={() => {
                        void loadDashboardData({ silent: true });
                      }}
                    />
                    {primaryReport.escalationEvents &&
                      primaryReport.escalationEvents.length > 0 && (
                        <div className="rounded-2xl border border-[#F28A35]/30 bg-[#F28A35]/5 p-4 space-y-2 text-xs">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-bold uppercase tracking-wider text-[#9A4E10]">
                              Escalation Timeline (Level {primaryReport.escalationLevel ?? 1})
                            </span>
                            {primaryReport.humanInterventionRequired && (
                              <span className="px-2 py-0.5 rounded-full bg-red-600 text-white text-[10px] font-bold">
                                Human Intervention Required
                              </span>
                            )}
                          </div>
                          <div className="space-y-1.5">
                            {primaryReport.escalationEvents.map((ev) => (
                              <div key={ev.id} className="bg-white/90 rounded-lg border border-gray-200 px-2.5 py-1.5">
                                <div className="font-semibold text-[#102B4E]">
                                  L{ev.fromLevel} → L{ev.toLevel} ({ev.triggerType})
                                </div>
                                <div className="text-gray-600">{ev.reason}</div>
                                <div className="text-[10px] text-gray-400">
                                  {ev.previousDeadline ? `Prev due: ${ev.previousDeadline.slice(0, 10)} · ` : ""}
                                  {new Date(ev.createdAt).toLocaleString("en-IN", { dateStyle: "short", timeStyle: "short" })}
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                  </>
                );
              })()}
            </div>

            {/* Sticky Status Update Control Footer */}
            <form
              onSubmit={handleStatusUpdate}
              className="p-4 sm:p-5 pb-safe sm:pb-5 border-t border-gray-200 bg-cream-50 space-y-3"
            >
              <div className="flex items-center justify-between">
                <label
                  htmlFor="incident-status-select"
                  className="text-xs font-bold uppercase tracking-wider text-gray-700"
                >
                  Update Incident Status
                </label>
                {updateFeedback && (
                  <span
                    className={`text-xs font-medium ${
                      updateFeedback.type === "success"
                        ? "text-emerald-600"
                        : "text-red-600"
                    }`}
                  >
                    {updateFeedback.message}
                  </span>
                )}
              </div>

              <div className="flex flex-col sm:flex-row gap-2.5">
                <select
                  id="incident-status-select"
                  value={statusInput}
                  onChange={(e) =>
                    setStatusInput(e.target.value as UpdatableStatus)
                  }
                  className="sm:w-48 px-3.5 py-2.5 bg-white border border-gray-200 rounded-xl text-sm font-medium text-gray-900 focus:outline-none focus:ring-2 focus:ring-brand-500"
                >
                  <option value="ACKNOWLEDGED">Acknowledged</option>
                  <option value="UNDER_REVIEW">Under Review</option>
                  <option value="IN_PROGRESS">In Progress</option>
                  <option value="REOPENED">Reopened</option>
                  <option value="RESOLVED">Resolved</option>
                  <option value="CLOSED">Closed</option>
                </select>

                <textarea
                  rows={1}
                  value={noteInput}
                  onChange={(e) => setNoteInput(e.target.value)}
                  placeholder="Add an official progress note for citizens..."
                  className="flex-1 px-3.5 py-2 bg-white border border-gray-200 rounded-xl text-sm text-gray-900 placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-brand-500 resize-none"
                />

                <button
                  type="submit"
                  disabled={updatingStatus}
                  className="btn-primary py-2.5 px-5 text-sm shrink-0"
                >
                  {updatingStatus ? "Updating..." : "Update"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Photo Lightbox Modal */}
      {lightboxUrl && (
        <div
          className="fixed inset-0 z-[60] bg-black/80 flex items-center justify-center p-4"
          onClick={() => setLightboxUrl(null)}
        >
          <div className="relative max-w-3xl max-h-[85vh]">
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
