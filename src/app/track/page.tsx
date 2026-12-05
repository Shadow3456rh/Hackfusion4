"use client";

import { useState, useEffect, useRef, useMemo, FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Users, Printer } from "lucide-react";
import Header from "@/components/layout/Header";
import { CategoryIcon } from "@/components/ui/CategoryIcon";
import { CivicWatermark } from "@/components/ui/CivicWatermark";
import { PrintableReportModal } from "@/components/ui/PrintableReport";
import { ResolutionFeedbackBar } from "@/components/ui/ResolutionFeedbackBar";
import { useCatalog } from "@/lib/hooks/useCatalog";
import { useSpeechRecognition } from "@/lib/voice/useSpeechRecognition";
import {
  detectIndianLanguage,
  getDetectedLanguageByCode,
  ALL_INDIAN_LANGUAGES,
} from "@/lib/ai/detectLanguage";
import { getCurrentUser } from "@/lib/auth/auth";

interface StatusUpdateItem {
  id: string;
  reportId?: string;
  status: string;
  actor?: string;
  note: string | null;
  createdAt: string;
}

interface TrackedReport {
  id?: string;
  trackingRef: string;
  status: string;
  category: string;
  subcategory?: string | null;
  summary?: string | null;
  locationText: string | null;
  structuredDescription: string;
  severity?: number;
  disputeCount?: number;
  sensitive?: boolean;
  createdAt: string;
  updatedAt?: string;
  clusterReportCount?: number;
  statusUpdates: StatusUpdateItem[];
  photoUrls?: string[];
}

interface MatchOption {
  trackingRef: string;
  category: string;
  locationText: string | null;
  status: string;
  createdAt: string;
}

interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  timestamp: string;
  matches?: MatchOption[];
  reportRef?: string;
}

const TIMELINE_STEPS = [
  { key: "SUBMITTED", label: "Submitted", matchStatuses: ["RECEIVED", "SUBMITTED"] },
  { key: "ACKNOWLEDGED", label: "Acknowledged", matchStatuses: ["ACKNOWLEDGED"] },
  { key: "ASSIGNED", label: "Assigned", matchStatuses: ["ASSIGNED"] },
  { key: "IN_PROGRESS", label: "In Progress", matchStatuses: ["IN_PROGRESS"] },
  { key: "RESOLVED", label: "Resolved", matchStatuses: ["RESOLVED"] },
] as const;

const STATUS_BADGE_MAP: Record<string, { label: string; className: string }> = {
  RECEIVED: {
    label: "Submitted",
    className: "border-gray-400 text-gray-700 bg-gray-50",
  },
  SUBMITTED: {
    label: "Submitted",
    className: "border-gray-400 text-gray-700 bg-gray-50",
  },
  ACKNOWLEDGED: {
    label: "Acknowledged",
    className: "border-blue-500 text-blue-600 bg-blue-50/70",
  },
  ASSIGNED: {
    label: "Assigned",
    className: "border-amber-500 text-amber-700 bg-amber-50/70",
  },
  IN_PROGRESS: {
    label: "In Progress",
    className: "border-brand-500 text-brand-600 bg-brand-50/70",
  },
  RESOLVED: {
    label: "Resolved",
    className: "border-green-600 text-green-700 bg-green-50/70",
  },
  REOPENED: {
    label: "Reopened",
    className: "border-purple-500 text-purple-700 bg-purple-50/80",
  },
  UNDER_REVIEW: {
    label: "Under Review",
    className: "border-amber-500 text-amber-800 bg-amber-50/80",
  },
  CLOSED: {
    label: "Closed",
    className: "border-emerald-700 text-emerald-800 bg-emerald-50",
  },
};

const HISTORY_TITLE_MAP: Record<string, string> = {
  RECEIVED: "Report Submitted",
  SUBMITTED: "Report Submitted",
  ACKNOWLEDGED: "Report Acknowledged",
  ASSIGNED: "Report Assigned",
  IN_PROGRESS: "Work In Progress",
  RESOLVED: "Issue Resolved",
};

const HISTORY_DEFAULT_NOTE_MAP: Record<string, string> = {
  RECEIVED: "Thank you for your report",
  SUBMITTED: "Thank you for your report",
  ACKNOWLEDGED: "Your report has been acknowledged",
  ASSIGNED: "Assigned to the relevant municipal department",
  IN_PROGRESS: "Field team is actively working on this issue",
  RESOLVED: "The civic issue has been marked as resolved",
};

const QUICK_CHAT_PROMPTS = [
  "What happened to my recent complaint?",
  "Any update on my submitted issue?",
  "Check status of my civic grievance",
];

function formatDate(dateString?: string | null): string {
  if (!dateString) return "";
  const date = new Date(dateString);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function formatDateTime(dateString?: string | null): string {
  if (!dateString) return "";
  const date = new Date(dateString);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  });
}

function formatCategoryName(
  category: string,
  categoryLabels: Record<string, string> = {}
): string {
  if (categoryLabels[category]) return categoryLabels[category];
  return category
    .split("_")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function getReportTitle(report: TrackedReport): string {
  if (report.summary && report.summary.trim().length > 0) {
    return report.summary;
  }
  const catLabel = formatCategoryName(report.category);
  if (report.locationText && report.locationText.trim().length > 0) {
    return `${catLabel} near ${report.locationText}`;
  }
  return `${catLabel} Report`;
}

function getCurrentStepIndex(status: string): number {
  const normalized = status.toUpperCase();
  if (normalized === "RESOLVED") return 4;
  if (normalized === "IN_PROGRESS") return 3;
  if (normalized === "ASSIGNED") return 2;
  if (normalized === "ACKNOWLEDGED") return 1;
  return 0;
}

function getStepTimestamp(
  stepIndex: number,
  currentStepIndex: number,
  report: TrackedReport,
  updates: StatusUpdateItem[]
): string {
  const step = TIMELINE_STEPS[stepIndex];
  const matched = updates.find((u) => {
    const uStatus = u.status.toUpperCase();
    if (step.matchStatuses.includes(uStatus as never)) return true;
    if (
      step.key === "ASSIGNED" &&
      u.note?.toLowerCase().includes("assign")
    ) {
      return true;
    }
    return false;
  });

  if (matched) {
    return formatDateTime(matched.createdAt);
  }
  if (stepIndex === 0) {
    return formatDateTime(report.createdAt);
  }
  if (stepIndex < currentStepIndex) {
    return "Completed";
  }
  if (stepIndex === currentStepIndex) {
    return "Current stage";
  }
  return "Pending";
}

function normalizeReport(raw: TrackedReport): TrackedReport {
  const sortedUpdates = [...(raw.statusUpdates || [])].sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  );
  return {
    ...raw,
    photoUrls: Array.isArray(raw.photoUrls) ? raw.photoUrls : [],
    statusUpdates: sortedUpdates,
  };
}

export default function TrackReportPage() {
  const { categoryLabels } = useCatalog();
  const router = useRouter();
  const [query, setQuery] = useState("");

  useEffect(() => {
    const u = getCurrentUser();
    if (!u) {
      router.replace("/login");
    } else if (u.role === "admin") {
      router.replace("/dashboard");
    }
  }, [router]);
  const [report, setReport] = useState<TrackedReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [statusUpdates, setStatusUpdates] = useState<StatusUpdateItem[]>([]);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [searchMatches, setSearchMatches] = useState<MatchOption[]>([]);
  const [showPrintReport, setShowPrintReport] = useState(false);

  const [chatInput, setChatInput] = useState("");
  const [chatLoading, setChatLoading] = useState(false);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([
    {
      id: "welcome",
      role: "assistant",
      text: "Hi! Ask me about any report in your own words — for example, \"What happened to my recent report?\" or share a location or tracking ID.",
      timestamp: new Date().toISOString(),
    },
  ]);

  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const resultSectionRef = useRef<HTMLDivElement | null>(null);

  const {
    transcript,
    interimTranscript,
    isListening,
    isTranscribing,
    isSupported: isSpeechSupported,
    error: speechError,
    selectedLanguage: speechLanguage,
    setSelectedLanguage: setSpeechLanguage,
    startListening,
    stopListening,
    resetTranscript,
  } = useSpeechRecognition({ language: "auto", continuous: false });

  const detectedChatLang = useMemo(() => {
    if (isListening && interimTranscript.trim()) {
      return detectIndianLanguage(interimTranscript);
    }
    const combined = `${chatInput} ${interimTranscript}`.trim();
    if (combined) return detectIndianLanguage(combined);
    if (speechLanguage && speechLanguage !== "auto") {
      return getDetectedLanguageByCode(speechLanguage);
    }
    return detectIndianLanguage("");
  }, [isListening, chatInput, interimTranscript, speechLanguage]);

  // Sync voice transcript into chat input
  useEffect(() => {
    const combined = `${transcript}${interimTranscript}`.trim();
    if (combined) {
      setChatInput(combined);
    }
  }, [transcript, interimTranscript]);

  // Auto-scroll chat messages when updated
  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [chatMessages, chatLoading]);

  // Support deep linking via /track?ref=CL-...
  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const refParam = params.get("ref") || params.get("trackingRef");
    if (refParam && refParam.trim()) {
      const cleaned = refParam.trim();
      setQuery(cleaned);
      void lookupReport(cleaned);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function fallbackDirectRefLookup(refText: string): Promise<TrackedReport | null> {
    try {
      const res = await fetch("/api/report");
      const json = await res.json();
      if (!res.ok || !json.success || !Array.isArray(json.data)) return null;
      const target = refText.trim().toUpperCase();
      const found = json.data.find(
        (item: TrackedReport) => item.trackingRef?.toUpperCase() === target
      );
      return found ? normalizeReport(found) : null;
    } catch {
      return null;
    }
  }

  async function lookupReport(searchTerm: string) {
    const trimmed = searchTerm.trim();
    if (!trimmed) {
      setSearchError("Please enter a Report ID (e.g. CL-2026-CIV-00001) to track.");
      return;
    }

    setLoading(true);
    setSearchError(null);
    setSearchMatches([]);

    // Instant direct lookup for tracking reference formats
    if (/^cl-/i.test(trimmed)) {
      const direct = await fallbackDirectRefLookup(trimmed);
      if (direct) {
        setReport(direct);
        setStatusUpdates(direct.statusUpdates);
        setLoading(false);
        setTimeout(() => {
          resultSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
        }, 80);
        return;
      }
    }

    try {
      const res = await fetch("/api/status", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query: trimmed }),
      });
      const json = await res.json();

      if (!res.ok || !json.success) {
        setSearchError(json.error || "Unable to search right now. Please try again.");
        setReport(null);
        setStatusUpdates([]);
        return;
      }

      const data = json.data;

      if (data.found && data.report) {
        const normalized = normalizeReport(data.report);
        setReport(normalized);
        setStatusUpdates(normalized.statusUpdates);
        setTimeout(() => {
          resultSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
        }, 80);
        return;
      }

      if (data.multipleMatches && Array.isArray(data.matches) && data.matches.length > 0) {
        setSearchMatches(data.matches);
        setReport(null);
        setStatusUpdates([]);
        return;
      }

      // Fallback exact ref match if query starts with CL- and AI parser missed a short format
      if (/^cl-/i.test(trimmed)) {
        const directMatch = await fallbackDirectRefLookup(trimmed);
        if (directMatch) {
          setReport(directMatch);
          setStatusUpdates(directMatch.statusUpdates);
          return;
        }
      }

      setReport(null);
      setStatusUpdates([]);
      setSearchError(
        data.response ||
          `No report found matching "${trimmed}". Please verify your tracking ID or try asking in the status chat below.`
      );
    } catch {
      setSearchError("Network error while looking up your report. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  function handleSearchSubmit(e: FormEvent) {
    e.preventDefault();
    void lookupReport(query);
  }

  async function sendChatQuery(textToSend: string) {
    const trimmed = textToSend.trim();
    if (!trimmed || chatLoading) return;

    if (isListening) {
      stopListening();
    }
    resetTranscript();
    setChatInput("");

    const userMsg: ChatMessage = {
      id: `user-${Date.now()}`,
      role: "user",
      text: trimmed,
      timestamp: new Date().toISOString(),
    };
    setChatMessages((prev) => [...prev, userMsg]);
    setChatLoading(true);

    try {
      const res = await fetch("/api/status", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query: trimmed }),
      });
      const json = await res.json();

      if (!res.ok || !json.success) {
        setChatMessages((prev) => [
          ...prev,
          {
            id: `ai-${Date.now()}`,
            role: "assistant",
            text: json.error || "Sorry, I ran into an issue checking that report. Please try again.",
            timestamp: new Date().toISOString(),
          },
        ]);
        return;
      }

      const data = json.data;

      if (data.multipleMatches && Array.isArray(data.matches)) {
        setChatMessages((prev) => [
          ...prev,
          {
            id: `ai-${Date.now()}`,
            role: "assistant",
            text:
              data.message ||
              "I found multiple matching reports. Please select the one you want to inspect:",
            timestamp: new Date().toISOString(),
            matches: data.matches,
          },
        ]);
        return;
      }

      if (data.found && data.report) {
        const normalized = normalizeReport(data.report);
        setReport(normalized);
        setStatusUpdates(normalized.statusUpdates);
        setQuery(normalized.trackingRef);
        setSearchError(null);
        setSearchMatches([]);

        setChatMessages((prev) => [
          ...prev,
          {
            id: `ai-${Date.now()}`,
            role: "assistant",
            text:
              data.response ||
              `Report ${normalized.trackingRef} is currently ${
                STATUS_BADGE_MAP[normalized.status]?.label || normalized.status
              }.`,
            timestamp: new Date().toISOString(),
            reportRef: normalized.trackingRef,
          },
        ]);
        return;
      }

      setChatMessages((prev) => [
        ...prev,
        {
          id: `ai-${Date.now()}`,
          role: "assistant",
          text:
            data.response ||
            "I couldn't find a matching report. Try sharing your tracking ID (e.g., CL-2026-CIV-00001) or the area where it happened.",
          timestamp: new Date().toISOString(),
        },
      ]);
    } catch {
      setChatMessages((prev) => [
        ...prev,
        {
          id: `ai-${Date.now()}`,
          role: "assistant",
          text: "Network error while contacting the status assistant. Please try again.",
          timestamp: new Date().toISOString(),
        },
      ]);
    } finally {
      setChatLoading(false);
    }
  }

  function handleChatSubmit(e: FormEvent) {
    e.preventDefault();
    void sendChatQuery(chatInput);
  }

  function handleSelectDisambiguation(trackingRef: string) {
    setQuery(trackingRef);
    void sendChatQuery(trackingRef);
  }

  function handleToggleVoice() {
    if (isListening) {
      stopListening();
    } else {
      resetTranscript();
      startListening();
    }
  }

  const currentStepIndex = report ? getCurrentStepIndex(report.status) : 0;
  const isResolved = report?.status?.toUpperCase() === "RESOLVED";
  const latestUpdate = statusUpdates[0] || null;
  const primaryPhoto =
    report?.photoUrls && report.photoUrls.length > 0 ? report.photoUrls[0] : null;
  const statusBadge = report
    ? STATUS_BADGE_MAP[report.status.toUpperCase()] || {
        label: report.status.replace("_", " "),
        className: "border-gray-400 text-gray-700 bg-gray-50",
      }
    : null;

  return (
    <div className="min-h-screen bg-cream-100 flex flex-col">
      <Header />

      <main className="relative flex-1 overflow-hidden">
        <CivicWatermark variant="track" />

        <div className="relative z-10 max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-10 sm:py-14 space-y-10">
          {/* Heading & Subtitle */}
          <section className="text-center max-w-2xl mx-auto space-y-3">
            <h1 className="font-heading text-3xl sm:text-4xl lg:text-5xl font-bold text-gray-900 tracking-tight">
              Track Your Report
            </h1>
            <p className="text-base sm:text-lg text-gray-600">
              Stay updated on the progress of your civic issue.
            </p>
          </section>

          {/* Search Bar */}
          <section className="max-w-2xl mx-auto">
            <form
              onSubmit={handleSearchSubmit}
              className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 bg-white p-2 rounded-2xl shadow-card border border-cream-400/80 focus-within:ring-2 focus-within:ring-brand-500/30 focus-within:border-brand-500 transition-all"
            >
              <div className="flex items-center flex-1 pl-3 pr-2">
                <svg
                  className="w-5 h-5 text-gray-400 shrink-0 mr-3"
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                  strokeWidth={2}
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M21 21l-4.35-4.35m1.85-5.15a7 7 0 11-14 0 7 7 0 0114 0z"
                  />
                </svg>
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Enter Report ID (e.g. CL-2026-8492)"
                  aria-label="Report ID"
                  className="w-full py-2.5 bg-transparent text-gray-900 placeholder:text-gray-400 focus:outline-none text-sm sm:text-base"
                />
                {query && (
                  <button
                    type="button"
                    onClick={() => {
                      setQuery("");
                      setSearchError(null);
                    }}
                    aria-label="Clear search"
                    className="p-1 text-gray-400 hover:text-gray-600 rounded-full"
                  >
                    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                    </svg>
                  </button>
                )}
              </div>

              <button
                type="submit"
                disabled={loading}
                className="btn-primary rounded-xl px-7 py-3 text-sm sm:text-base font-semibold shrink-0"
              >
                {loading ? (
                  <span className="inline-flex items-center gap-2">
                    <span className="w-4 h-4 border-2 border-white/40 border-t-white rounded-full animate-spin" />
                    Tracking...
                  </span>
                ) : (
                  "Track"
                )}
              </button>
            </form>

            {/* Search Feedback / Errors */}
            {searchError && (
              <div className="mt-4 rounded-xl bg-white border border-orange-200 px-4 py-3 text-sm text-gray-700 shadow-sm flex items-start gap-2.5 animate-[fadeIn_0.25s_ease-out]">
                <svg
                  className="w-5 h-5 text-brand-500 shrink-0 mt-0.5"
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2}
                    d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"
                  />
                </svg>
                <span>{searchError}</span>
              </div>
            )}

            {/* Multiple Matches from Direct Search */}
            {searchMatches.length > 0 && (
              <div className="mt-4 bg-white rounded-2xl border border-cream-400 p-4 shadow-card space-y-3">
                <p className="text-sm font-medium text-gray-800">
                  Multiple reports matched your search. Select one to view details:
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {searchMatches.map((m) => (
                    <button
                      key={m.trackingRef}
                      type="button"
                      onClick={() => {
                        setQuery(m.trackingRef);
                        void lookupReport(m.trackingRef);
                      }}
                      className="text-left p-3 rounded-xl border border-gray-200 hover:border-brand-500 hover:bg-cream-200/60 transition-all"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-brand-600">
                          {m.trackingRef}
                        </span>
                        <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-cream-300 text-gray-700">
                          {STATUS_BADGE_MAP[m.status]?.label || m.status}
                        </span>
                      </div>
                      <p className="text-sm font-medium text-gray-900 mt-1">
                        {formatCategoryName(m.category)}
                        {m.locationText ? ` • ${m.locationText}` : ""}
                      </p>
                      <p className="text-xs text-gray-500 mt-0.5">
                        {formatDate(m.createdAt)}
                      </p>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </section>

          {/* Report Result Skeleton */}
          {loading && (
            <section aria-label="Loading report details" className="bg-white rounded-3xl shadow-card border border-cream-400/70 p-5 sm:p-8 space-y-8 animate-pulse">
              <div className="flex flex-col sm:flex-row gap-5 sm:gap-6 items-start">
                <div className="w-full sm:w-44 h-44 sm:h-36 rounded-2xl bg-cream-200 shrink-0" />
                <div className="flex-1 w-full space-y-3">
                  <div className="flex items-center justify-between gap-4">
                    <div className="h-7 w-2/3 bg-cream-300 rounded-xl" />
                    <div className="h-6 w-24 bg-cream-200 rounded-full" />
                  </div>
                  <div className="flex flex-wrap gap-3">
                    <div className="h-4 w-36 bg-cream-200 rounded" />
                    <div className="h-4 w-44 bg-cream-200 rounded" />
                    <div className="h-4 w-24 bg-cream-200 rounded-full" />
                  </div>
                </div>
              </div>
              <div className="h-24 rounded-2xl bg-cream-100 border border-cream-300" />
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="h-32 rounded-2xl bg-cream-100" />
                <div className="h-32 rounded-2xl bg-cream-100" />
              </div>
            </section>
          )}

          {/* Report Result Card */}
          {!loading && report && (
            <section
              ref={resultSectionRef}
              className="space-y-6 transition-all duration-300 ease-out"
            >
              <div className="bg-white rounded-3xl shadow-card border border-cream-400/70 p-5 sm:p-8 space-y-8">
                {/* Top Summary Header with Photo Thumbnail on Left */}
                <div className="flex flex-col sm:flex-row gap-5 sm:gap-6 items-start">
                  {/* Photo Thumbnail */}
                  <div className="w-full sm:w-44 h-44 sm:h-36 rounded-2xl overflow-hidden bg-cream-200 border border-cream-400/60 shrink-0 flex items-center justify-center">
                    {primaryPhoto ? (
                      <img
                        src={primaryPhoto}
                        alt={getReportTitle(report)}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div className="flex flex-col items-center justify-center text-center p-4">
                        <CategoryIcon category={report.category} className="w-9 h-9 text-brand-500 mb-1.5" />
                        <span className="text-xs font-medium text-gray-500">
                          {formatCategoryName(report.category)}
                        </span>
                      </div>
                    )}
                  </div>

                  {/* Report Metadata */}
                  <div className="flex-1 min-w-0 w-full space-y-3">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <h2 className="font-heading text-2xl sm:text-3xl font-bold text-gray-900 leading-snug">
                        {getReportTitle(report)}
                      </h2>
                      <div className="flex items-center gap-2 shrink-0">
                        {statusBadge && (
                          <span
                            className={`inline-flex items-center px-3.5 py-1 rounded-full text-xs sm:text-sm font-semibold border ${statusBadge.className}`}
                          >
                            {statusBadge.label}
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() => setShowPrintReport(true)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-gray-200 bg-white text-gray-700 hover:border-brand-400 hover:text-brand-600 text-xs font-semibold transition-colors"
                        >
                          <Printer className="w-3.5 h-3.5" />
                          <span>Print Report</span>
                        </button>
                      </div>
                    </div>

                    {showPrintReport && (
                      <PrintableReportModal
                        onClose={() => setShowPrintReport(false)}
                        report={{
                          trackingRef: report.trackingRef,
                          category: report.category,
                          subcategory: report.subcategory ?? null,
                          status: report.status,
                          severity: report.severity ?? 3,
                          locationText: report.locationText,
                          structuredDescription: report.structuredDescription,
                          createdAt: report.createdAt,
                          photoUrls: report.photoUrls ?? [],
                          statusUpdates: report.statusUpdates,
                          clusterReportCount: report.clusterReportCount,
                        }}
                      />
                    )}

                    {/* Tracking ref, Location, Category badge, Date */}
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-gray-600">
                      {/* Tracking ref with calendar icon */}
                      <span className="inline-flex items-center gap-1.5 font-medium text-gray-800">
                        <svg
                          className="w-4 h-4 text-brand-500 shrink-0"
                          fill="none"
                          viewBox="0 0 24 24"
                          stroke="currentColor"
                          strokeWidth={2}
                        >
                          <path
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z"
                          />
                        </svg>
                        <span>{report.trackingRef}</span>
                      </span>

                      {/* Location with pin icon */}
                      <span className="inline-flex items-center gap-1.5">
                        <svg
                          className="w-4 h-4 text-brand-500 shrink-0"
                          fill="none"
                          viewBox="0 0 24 24"
                          stroke="currentColor"
                          strokeWidth={2}
                        >
                          <path
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            d="M17.657 16.657L13.414 20.9a2 2 0 01-2.828 0l-4.243-4.243a8 8 0 1111.314 0z"
                          />
                          <path
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            d="M15 11a3 3 0 11-6 0 3 3 0 016 0z"
                          />
                        </svg>
                        <span>{report.locationText || "Location not specified"}</span>
                      </span>

                      {/* Category badge */}
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-cream-300 text-brand-700 border border-brand-200/70">
                        <CategoryIcon category={report.category} className="w-3.5 h-3.5 text-brand-600" />
                        <span>{formatCategoryName(report.category)}</span>
                      </span>

                      {/* Date */}
                      <span className="text-xs sm:text-sm text-gray-500">
                        Reported {formatDate(report.createdAt)}
                      </span>
                    </div>

                    {report.clusterReportCount && report.clusterReportCount > 1 && (
                      <div className="inline-flex items-center gap-1.5 text-xs font-medium text-brand-700 bg-brand-50 border border-brand-200/70 rounded-lg px-2.5 py-1">
                        <Users className="w-3.5 h-3.5 text-brand-600 shrink-0" />
                        <span>
                          {report.clusterReportCount} citizens have reported this issue nearby
                        </span>
                      </div>
                    )}

                    <ResolutionFeedbackBar
                      reportIdOrRef={report.id || report.trackingRef}
                      status={report.status}
                      disputeCount={report.disputeCount ?? 0}
                      sensitive={Boolean(report.sensitive)}
                      onUpdated={(res) => {
                        setReport((prev) =>
                          prev
                            ? {
                                ...prev,
                                status: res.status,
                                disputeCount: res.disputeCount ?? prev.disputeCount,
                              }
                            : prev
                        );
                        setStatusUpdates((prev) => [
                          {
                            id: `local-${Date.now()}`,
                            status: res.status,
                            actor: "AI_SYSTEM",
                            note: res.note ?? null,
                            createdAt: new Date().toISOString(),
                          },
                          ...prev,
                        ]);
                      }}
                    />
                  </div>
                </div>

                {/* Progress Timeline */}
                <div className="bg-cream-100 rounded-2xl border border-cream-300 px-4 py-6 sm:px-6">
                  <div className="overflow-x-auto pb-1">
                    <div className="min-w-[520px] flex items-start justify-between">
                      {TIMELINE_STEPS.map((step, idx) => {
                        const isStepCompleted = isResolved
                          ? idx <= currentStepIndex
                          : idx < currentStepIndex;
                        const isStepCurrent = !isResolved && idx === currentStepIndex;
                        const isLineActive = isResolved
                          ? idx < currentStepIndex
                          : idx < currentStepIndex;
                        const stepTime = getStepTimestamp(
                          idx,
                          currentStepIndex,
                          report,
                          statusUpdates
                        );

                        return (
                          <div
                            key={step.key}
                            className="flex-1 flex flex-col items-center relative"
                          >
                            {/* Connector line to the right */}
                            {idx < TIMELINE_STEPS.length - 1 && (
                              <div
                                className={`absolute top-4 sm:top-[18px] left-1/2 w-full h-1 z-0 transition-colors duration-300 ${
                                  isLineActive ? "bg-brand-500" : "bg-gray-200"
                                }`}
                              />
                            )}

                            {/* Step Circle */}
                            <div className="relative z-10 h-10 flex items-center justify-center">
                              {isStepCompleted ? (
                                <div className="w-8 h-8 rounded-full bg-brand-500 flex items-center justify-center shadow-sm transition-transform">
                                  <svg
                                    className="w-4 h-4 text-green-200"
                                    fill="none"
                                    viewBox="0 0 24 24"
                                    stroke="currentColor"
                                    strokeWidth={3}
                                  >
                                    <path
                                      strokeLinecap="round"
                                      strokeLinejoin="round"
                                      d="M5 13l4 4L19 7"
                                    />
                                  </svg>
                                </div>
                              ) : isStepCurrent ? (
                                <div className="w-10 h-10 rounded-full bg-cream-50 border-4 border-brand-500 ring-4 ring-brand-100 flex items-center justify-center shadow-sm" />
                              ) : (
                                <div className="w-8 h-8 rounded-full bg-white border-2 border-gray-300" />
                              )}
                            </div>

                            {/* Step Label & Date/Time */}
                            <div className="mt-2 text-center px-1">
                              <p
                                className={`text-xs sm:text-sm font-semibold ${
                                  isStepCompleted || isStepCurrent
                                    ? "text-gray-900"
                                    : "text-gray-400"
                                }`}
                              >
                                {step.label}
                              </p>
                              <p className="text-[11px] text-gray-500 mt-0.5 leading-tight">
                                {stepTime}
                              </p>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>

                {/* Latest Update & Status History */}
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
                  {/* Latest Update Card */}
                  <div className="lg:col-span-5 bg-cream-100/80 rounded-2xl border border-cream-300 p-5 flex flex-col justify-between space-y-4">
                    <div className="space-y-2.5">
                      <div className="flex items-center gap-2.5">
                        <div className="w-9 h-9 rounded-xl bg-brand-100 text-brand-600 flex items-center justify-center shrink-0">
                          <svg
                            className="w-5 h-5"
                            fill="none"
                            viewBox="0 0 24 24"
                            stroke="currentColor"
                            strokeWidth={2}
                          >
                            <path
                              strokeLinecap="round"
                              strokeLinejoin="round"
                              d="M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9"
                            />
                          </svg>
                        </div>
                        <h3 className="font-heading text-lg font-bold text-gray-900">
                          Latest Update
                        </h3>
                      </div>

                      <p className="text-sm text-gray-700 leading-relaxed">
                        {latestUpdate?.note ||
                          HISTORY_DEFAULT_NOTE_MAP[report.status.toUpperCase()] ||
                          "Your report is currently being processed by the civic team."}
                      </p>
                    </div>

                    <div className="pt-2 border-t border-cream-300/80 text-xs text-gray-500 flex items-center gap-1.5">
                      <svg
                        className="w-3.5 h-3.5 text-gray-400"
                        fill="none"
                        viewBox="0 0 24 24"
                        stroke="currentColor"
                        strokeWidth={2}
                      >
                        <path
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z"
                        />
                      </svg>
                      <span>
                        {formatDateTime(latestUpdate?.createdAt || report.createdAt)}
                      </span>
                    </div>
                  </div>

                  {/* Status History Card */}
                  <div className="lg:col-span-7 bg-white rounded-2xl border border-gray-200/80 p-5 space-y-4">
                    <h3 className="font-heading text-lg font-bold text-gray-900">
                      Status History
                    </h3>

                    <ul className="space-y-4">
                      {(statusUpdates.length > 0
                        ? statusUpdates
                        : [
                            {
                              id: "initial",
                              status: report.status,
                              actor: "AI_SYSTEM",
                              note: HISTORY_DEFAULT_NOTE_MAP[report.status.toUpperCase()] || "Report submitted",
                              createdAt: report.createdAt,
                            },
                          ]
                      ).map((item, idx, arr) => {
                        const title =
                          HISTORY_TITLE_MAP[item.status.toUpperCase()] ||
                          item.status.replace("_", " ");
                        const note =
                          item.note ||
                          HISTORY_DEFAULT_NOTE_MAP[item.status.toUpperCase()] ||
                          "Status updated";
                        const dotColor =
                          idx === 0
                            ? "bg-brand-500 ring-4 ring-brand-100"
                            : idx === 1
                            ? "bg-amber-800"
                            : "bg-gray-700";

                        const isHuman = item.actor === "HUMAN_OFFICER";
                        return (
                          <li key={item.id} className="relative flex gap-3.5 items-start">
                            {idx < arr.length - 1 && (
                              <span
                                aria-hidden="true"
                                className="absolute left-[5px] top-4 bottom-[-18px] w-0.5 bg-gray-200"
                              />
                            )}
                            <span
                              className={`mt-1.5 w-3 h-3 rounded-full shrink-0 relative z-10 ${dotColor}`}
                            />
                            <div className="flex-1 min-w-0">
                              <div className="flex flex-wrap items-center gap-2">
                                <p className="text-sm font-medium text-gray-900">
                                  <span className="font-semibold">{title}</span>
                                  <span className="text-gray-500 font-normal"> — {note}</span>
                                </p>
                                <span
                                  className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold border ${
                                    isHuman
                                      ? "bg-blue-50 text-blue-700 border-blue-200"
                                      : "bg-purple-50 text-purple-700 border-purple-200"
                                  }`}
                                >
                                  {isHuman ? "Human Officer" : "AI System"}
                                </span>
                              </div>
                              <p className="text-xs text-gray-500 mt-0.5">
                                {formatDateTime(item.createdAt)}
                              </p>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                </div>

                {/* Report Description Section */}
                <div className="bg-cream-50 rounded-2xl border border-cream-300 p-5 space-y-2.5">
                  <div className="flex items-center gap-2 text-gray-900">
                    <svg
                      className="w-5 h-5 text-brand-500 shrink-0"
                      fill="none"
                      viewBox="0 0 24 24"
                      stroke="currentColor"
                      strokeWidth={2}
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"
                      />
                    </svg>
                    <h3 className="font-heading text-lg font-bold">
                      Report Description
                    </h3>
                  </div>
                  <p className="text-sm sm:text-base text-gray-700 leading-relaxed">
                    {report.structuredDescription}
                  </p>
                </div>
              </div>
            </section>
          )}

          {/* Natural Language Status Chat */}
          <section className="bg-white rounded-3xl shadow-card border border-cream-400/80 overflow-hidden">
            {/* Chat Header */}
            <div className="px-5 sm:px-7 py-4 bg-cream-200/80 border-b border-cream-300 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-heading text-xl font-bold text-gray-900">
                  Ask About Your Report
                </h2>
                <p className="text-xs sm:text-sm text-gray-600">
                  Don&apos;t remember your ID? Type or speak naturally in any Indian language.
                </p>
              </div>

              {/* Auto-Detect Language Badge */}
              <div className="inline-flex items-center gap-1.5 bg-white rounded-xl px-3 py-1.5 border border-cream-400 text-xs font-semibold text-gray-700">
                <span
                  className={`w-2 h-2 rounded-full ${
                    isListening ? "bg-red-500 animate-ping" : "bg-emerald-500"
                  }`}
                />
                <span>
                  {isListening
                    ? `Live: ${detectedChatLang.name} (${detectedChatLang.nativeName})`
                    : detectedChatLang.code === "auto"
                    ? "Auto-Detect · All Indian Languages"
                    : detectedChatLang.nativeName !== detectedChatLang.name
                    ? `Detected: ${detectedChatLang.name} (${detectedChatLang.nativeName})`
                    : `Detected: ${detectedChatLang.name}`}
                </span>
              </div>
            </div>

            {/* Chat Messages */}
            <div className="p-4 sm:p-6 space-y-4 max-h-[380px] overflow-y-auto bg-cream-50/50">
              {chatMessages.map((msg) => (
                <div
                  key={msg.id}
                  className={`flex flex-col ${
                    msg.role === "user" ? "items-end" : "items-start"
                  }`}
                >
                  <div
                    className={
                      msg.role === "user" ? "chat-bubble-user" : "chat-bubble-ai"
                    }
                  >
                    {msg.role === "assistant" && (
                      <span className="inline-block mb-1 text-[9px] font-semibold px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200">
                        AI-generated, unverified
                      </span>
                    )}
                    <p className="text-sm text-gray-800 leading-relaxed whitespace-pre-line">
                      {msg.text}
                    </p>

                    {msg.reportRef && (
                      <button
                        type="button"
                        onClick={() => {
                          setQuery(msg.reportRef!);
                          void lookupReport(msg.reportRef!);
                        }}
                        className="mt-2 inline-flex items-center gap-1.5 text-xs font-semibold text-brand-600 hover:text-brand-700"
                      >
                        <span>View full timeline for {msg.reportRef}</span>
                        <span>→</span>
                      </button>
                    )}

                    {/* Disambiguation options when multiple matches returned */}
                    {msg.matches && msg.matches.length > 0 && (
                      <div className="mt-3 pt-3 border-t border-gray-100 space-y-2">
                        <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide">
                          Matching Reports
                        </p>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          {msg.matches.map((match) => (
                            <button
                              key={match.trackingRef}
                              type="button"
                              onClick={() =>
                                handleSelectDisambiguation(match.trackingRef)
                              }
                              className="text-left p-2.5 rounded-xl bg-cream-100 hover:bg-cream-200 border border-cream-300 hover:border-brand-400 transition-all"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-xs font-bold text-brand-600">
                                  {match.trackingRef}
                                </span>
                                <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-white text-gray-700 border border-gray-200">
                                  {STATUS_BADGE_MAP[match.status]?.label ||
                                    match.status}
                                </span>
                              </div>
                              <p className="text-xs font-medium text-gray-900 mt-1">
                                {formatCategoryName(match.category)}
                                {match.locationText
                                  ? ` — ${match.locationText}`
                                  : ""}
                              </p>
                              <p className="text-[11px] text-gray-500 mt-0.5">
                                {formatDate(match.createdAt)}
                              </p>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                  <span className="text-[11px] text-gray-400 mt-1 px-1">
                    {formatDateTime(msg.timestamp)}
                  </span>
                </div>
              ))}

              {chatLoading && (
                <div className="flex items-start">
                  <div className="chat-bubble-ai flex items-center gap-2 text-sm text-gray-500">
                    <span className="w-2 h-2 rounded-full bg-brand-500 animate-bounce" />
                    <span className="w-2 h-2 rounded-full bg-brand-500 animate-bounce [animation-delay:0.15s]" />
                    <span className="w-2 h-2 rounded-full bg-brand-500 animate-bounce [animation-delay:0.3s]" />
                    <span className="ml-1">Checking records...</span>
                  </div>
                </div>
              )}

              <div ref={chatEndRef} />
            </div>

            {/* Quick Prompt Suggestions */}
            <div className="px-4 sm:px-6 pt-3 pb-1 flex flex-wrap gap-2 bg-white border-t border-gray-100">
              {QUICK_CHAT_PROMPTS.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  onClick={() => void sendChatQuery(prompt)}
                  disabled={chatLoading}
                  className="text-xs px-3 py-1.5 rounded-full bg-cream-200 hover:bg-cream-300 text-gray-700 transition-colors disabled:opacity-50"
                >
                  {prompt}
                </button>
              ))}
            </div>

            {/* Chat Input & Voice Mic */}
            <div className="p-4 sm:p-6 pt-2 bg-white space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-xs">
                <div className="flex items-center gap-1.5 text-gray-600">
                  <span>Mic Language:</span>
                  <select
                    value={speechLanguage}
                    onChange={(e) => setSpeechLanguage(e.target.value)}
                    className="text-xs font-medium bg-cream-50 border border-gray-300 rounded px-2 py-0.5 text-gray-800"
                    aria-label="Select track chat speech language"
                  >
                    {ALL_INDIAN_LANGUAGES.map((lang) => (
                      <option
                        key={lang.code}
                        value={lang.speechLang === "auto" ? "auto" : lang.speechLang}
                      >
                        {lang.name} ({lang.nativeName})
                      </option>
                    ))}
                  </select>
                </div>
                {(isListening || isTranscribing) && (
                  <span className="text-xs text-brand-700 font-semibold flex items-center gap-1.5 animate-pulse">
                    <span className="w-1.5 h-1.5 rounded-full bg-red-500 animate-ping" />
                    {isTranscribing
                      ? "Transcribing speech..."
                      : `Listening in ${detectedChatLang.nativeName}...`}
                  </span>
                )}
              </div>

              {speechError && (
                <p className="text-xs text-red-600 px-1">{speechError}</p>
              )}

              <form onSubmit={handleChatSubmit} className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={handleToggleVoice}
                  disabled={(!isSpeechSupported && !isListening) || isTranscribing}
                  title={
                    isTranscribing
                      ? "Transcribing audio..."
                      : isListening
                      ? "Stop listening"
                      : isSpeechSupported
                      ? "Speak your query"
                      : "Voice input not supported in this browser"
                  }
                  aria-label={isListening ? "Stop voice input" : "Start voice input"}
                  className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 transition-all ${
                    isListening
                      ? "bg-brand-500 text-white animate-mic-pulse ring-4 ring-brand-200"
                      : "bg-cream-200 text-brand-600 hover:bg-cream-300 disabled:opacity-40 disabled:cursor-not-allowed"
                  }`}
                >
                  <svg
                    className="w-5 h-5"
                    fill="none"
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                    strokeWidth={2}
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      d="M19 11a7 7 0 01-7 7m0 0a7 7 0 01-7-7m7 7v4m0 0H8m4 0h4m-4-8a3 3 0 01-3-3V5a3 3 0 116 0v6a3 3 0 01-3 3z"
                    />
                  </svg>
                </button>

                <input
                  type="text"
                  value={chatInput}
                  onChange={(e) => setChatInput(e.target.value)}
                  placeholder={
                    isListening
                      ? "Listening... speak your question"
                      : 'Ask e.g. "What happened to my recent report?"'
                  }
                  aria-label="Status chat query"
                  className="input-field py-2.5 text-sm sm:text-base"
                />

                <button
                  type="submit"
                  disabled={chatLoading || !chatInput.trim()}
                  className="btn-primary py-2.5 px-5 rounded-xl text-sm font-semibold shrink-0"
                >
                  Send
                </button>
              </form>
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}
