"use client";

import React, { useState, useRef, useEffect, useCallback, useMemo } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  MapPin,
  Pause,
  Square,
  X,
  Pencil,
  AlertCircle,
  AlertTriangle,
  Volume2,
  ArrowUp,
  Printer,
  Mic,
  Camera,
  Check,
  ArrowLeft,
  ArrowRight,
  Quote,
  Sparkles,
  Copy,
  Loader2,
  Smartphone,
  ShieldCheck,
} from "lucide-react";
import Header from "@/components/layout/Header";
import { CategoryIcon } from "@/components/ui/CategoryIcon";
import { VoiceLoader } from "@/components/ui/VoiceLoader";
import { CivicWatermark } from "@/components/ui/CivicWatermark";
import { PrintableReportModal } from "@/components/ui/PrintableReport";
import { useSpeechRecognition } from "@/lib/voice/useSpeechRecognition";
import { getClientAuthUser } from "@/lib/auth/client-auth";
import { getDefaultHomeForRole, isStaffRole } from "@/lib/auth/roles";
import {
  clearAccountDraft,
  enqueuePendingSubmission,
  listPendingSubmissionsForUser,
  loadAccountDraft,
  removePendingSubmission,
  saveAccountDraft,
  type OfflineDraftRecord,
  type PendingSubmissionRecord,
} from "@/lib/offline/draft-store";
import {
  type ExtractionResult,
  type FollowUpResult,
} from "@/lib/ai/schemas";
import { useCatalog } from "@/lib/hooks/useCatalog";
import {
  detectIndianLanguage,
  getDetectedLanguageByCode,
  ALL_INDIAN_LANGUAGES,
} from "@/lib/ai/detectLanguage";

type Stage = 1 | 2 | 3 | 4 | 5 | 6;

interface ChatMessage {
  id: string;
  role: "citizen" | "assistant";
  text: string;
  timestamp: string;
}

interface LocationState {
  lat: number;
  lng: number;
  address?: string;
}

type ReportData = Partial<ExtractionResult> & {
  needsManualReview?: boolean;
};

const JOURNEY_STEPS: Array<{ step: Stage; label: string }> = [
  { step: 1, label: "Speak" },
  { step: 2, label: "Analyze" },
  { step: 3, label: "Details" },
  { step: 4, label: "Location" },
  { step: 5, label: "Review" },
  { step: 6, label: "Done" },
];

function getPriorityMeta(severity: number = 3) {
  if (severity >= 5) {
    return { label: "Critical Priority", badgeClass: "badge-severity-critical" };
  }
  if (severity === 4) {
    return { label: "High Priority", badgeClass: "badge-severity-high" };
  }
  if (severity === 3) {
    return { label: "Medium Priority", badgeClass: "badge-severity-medium" };
  }
  return { label: "Low Priority", badgeClass: "badge-severity-low" };
}

function formatNowTime(): string {
  return new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

export default function ReportIssuePage() {
  const router = useRouter();
  const {
    categories,
    distinctCategoryNames,
    getCategoryLabel,
    getDepartmentForCategory,
  } = useCatalog();
  const [stage, setStage] = useState<Stage>(1);

  const [initialInput, setInitialInput] = useState("");
  const [followUpInput, setFollowUpInput] = useState("");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [originalTexts, setOriginalTexts] = useState<string[]>([]);
  const [questionsAsked, setQuestionsAsked] = useState(0);

  const [reportData, setReportData] = useState<ReportData | null>(null);
  const [photos, setPhotos] = useState<string[]>([]);
  const [location, setLocation] = useState<LocationState | null>(null);
  const [schemaFields, setSchemaFields] = useState<
    Array<{
      categoryId: string;
      fieldName: string;
      fieldLabel: string;
      fieldType: "text" | "number" | "date" | "dropdown" | "location" | "boolean";
      required: boolean;
      validationRules?: {
        options?: string[];
        min?: number;
        max?: number;
        minLength?: number;
        maxLength?: number;
      } | null;
      helpText?: string | null;
      displayOrder: number;
      active: boolean;
    }>
  >([]);
  const [activePolicyTag, setActivePolicyTag] = useState<string | null>(null);
  const [customFields, setCustomFields] = useState<Record<string, string | boolean>>({});
  const [schemaLoading, setSchemaLoading] = useState(false);

  const [isProcessingAI, setIsProcessingAI] = useState(false);
  const [isUploadingPhoto, setIsUploadingPhoto] = useState(false);
  const [isLocating, setIsLocating] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isEditingPreview, setIsEditingPreview] = useState(false);
  const [isSpeakingTTS, setIsSpeakingTTS] = useState(false);
  const [trackingRef, setTrackingRef] = useState<string | null>(null);
  const [traceId, setTraceId] = useState<string | null>(null);
  const [extractionModel, setExtractionModel] = useState<string | null>(null);
  const [copiedRef, setCopiedRef] = useState(false);
  const [showPrintReport, setShowPrintReport] = useState(false);
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [photoUploadError, setPhotoUploadError] = useState<string | null>(null);
  const [showPhoneBanner, setShowPhoneBanner] = useState(false);
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const [savedDraft, setSavedDraft] = useState<OfflineDraftRecord | null>(null);
  const [pendingQueue, setPendingQueue] = useState<PendingSubmissionRecord[]>([]);
  const [isOffline, setIsOffline] = useState(false);
  const [syncingQueue, setSyncingQueue] = useState(false);
  const [keepAnonymous, setKeepAnonymous] = useState(false);
  const submissionKeyRef = useRef<string | null>(null);

  const [editDraft, setEditDraft] = useState({
    categoryId: "",
    category: "",
    subcategory: "",
    severity: 3,
    urgencyReason: "",
    durationText: "",
    safetyRisk: false,
    locationText: "",
    structuredDescription: "",
  });

  const subcategoriesForEditCategory = useMemo(() => {
    if (!editDraft.category) return [];
    return categories.filter((c) => c.category === editDraft.category);
  }, [categories, editDraft.category]);

  // Fetch active dynamic policy schema fields whenever category changes
  useEffect(() => {
    const categoryId = reportData?.categoryId?.trim() || "";
    if (!categoryId && stage < 5) return;
    let active = true;
    setSchemaLoading(true);
    fetch(
      `/api/policies/schema${categoryId ? `?categoryId=${encodeURIComponent(categoryId)}` : ""}`,
      { cache: "no-store" }
    )
      .then((res) => res.json().catch(() => null))
      .then((json) => {
        if (!active || !json?.success || !json.data) return;
        const fields = Array.isArray(json.data.fields) ? json.data.fields : [];
        setSchemaFields(fields);
        setActivePolicyTag(json.data.versionTag || null);
        setCustomFields((prev) => {
          const next = { ...prev };
          for (const f of fields) {
            if (next[f.fieldName] === undefined) {
              next[f.fieldName] = f.fieldType === "boolean" ? false : "";
            }
          }
          return next;
        });
      })
      .catch(() => {
        // Non-blocking: backend still enforces active policy & creates missing-info requests
      })
      .finally(() => {
        if (active) setSchemaLoading(false);
      });
    return () => {
      active = false;
    };
  }, [reportData?.categoryId, stage]);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const extractAbortRef = useRef<AbortController | null>(null);

  // Auth & preference initialization
  const restoreDraftRecord = useCallback((draft: OfflineDraftRecord) => {
    setInitialInput(draft.initialInput || "");
    setFollowUpInput(draft.followUpInput || "");
    setMessages(Array.isArray(draft.messages) ? draft.messages : []);
    setOriginalTexts(Array.isArray(draft.originalTexts) ? draft.originalTexts : []);
    setQuestionsAsked(typeof draft.questionsAsked === "number" ? draft.questionsAsked : 0);
    setTraceId(draft.traceId ?? null);
    setExtractionModel(draft.extractionModel ?? null);
    setPhotos(Array.isArray(draft.photos) ? draft.photos : []);
    setLocation(draft.location ?? null);
    const hasReport = Boolean(draft.reportData);
    if (draft.reportData) {
      setReportData(draft.reportData as unknown as ReportData);
    }
    if (draft.customFields) {
      setCustomFields(draft.customFields);
    }
    setKeepAnonymous(Boolean(draft.keepAnonymous));
    let safeStage = draft.stage >= 1 && draft.stage <= 5 ? draft.stage : 1;
    // Never restore onto transient Stage 2 (Analyze spinner) or past Stage 2 without extracted data
    if (safeStage === 2) {
      safeStage = hasReport ? 3 : 1;
    } else if (safeStage >= 3 && !hasReport) {
      safeStage = 1;
    }
    setIsProcessingAI(false);
    setStage(safeStage as Stage);
    setSavedDraft(null);
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      const supaUser = await getClientAuthUser();
      if (!active) return;
      if (!supaUser) {
        router.replace("/login");
        return;
      }
      if (isStaffRole(supaUser.role)) {
        router.replace(getDefaultHomeForRole(supaUser.role));
        return;
      }
      setCurrentUserId(supaUser.id);
      const [draft, queued] = await Promise.all([
        loadAccountDraft(supaUser.id),
        listPendingSubmissionsForUser(supaUser.id),
      ]);
      if (active) {
        const hasDraftContent = Boolean(
          draft &&
            (draft.initialInput ||
              draft.followUpInput ||
              (draft.messages && draft.messages.length > 0) ||
              draft.originalTexts.length > 0 ||
              draft.reportData ||
              draft.photos.length > 0)
        );
        const shouldAutoResume =
          typeof window !== "undefined" &&
          new URLSearchParams(window.location.search).get("resume") === "1";

        if (hasDraftContent && draft) {
          if (shouldAutoResume) {
            restoreDraftRecord(draft);
          } else {
            setSavedDraft(draft);
          }
        }
        setPendingQueue(queued);
      }
      try {
        const phoneRes = await fetch("/api/onboarding/phone/status", {
          cache: "no-store",
        });
        const phoneJson = await phoneRes.json().catch(() => null);
        if (active && phoneRes.ok && phoneJson?.success) {
          setShowPhoneBanner(!phoneJson.data?.phoneVerified);
        }
      } catch {
        // Ignore banner status fetch errors
      }
    })();
    return () => {
      active = false;
    };
  }, [router, restoreDraftRecord]);

  // Track connectivity & auto-flush queued offline submissions when back online
  const flushPendingQueue = useCallback(async () => {
    if (!currentUserId || syncingQueue) return;
    if (typeof navigator !== "undefined" && !navigator.onLine) return;
    const queued = await listPendingSubmissionsForUser(currentUserId);
    if (queued.length === 0) {
      setPendingQueue([]);
      return;
    }
    setSyncingQueue(true);
    try {
      for (const item of queued) {
        try {
          const res = await fetch("/api/report", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(item.payload),
          });
          if (res.status === 401) {
            await enqueuePendingSubmission({
              ...item,
              status: "AUTH_EXPIRED",
              attempts: item.attempts + 1,
              lastError: "Session expired; sign in to finish syncing.",
              updatedAt: new Date().toISOString(),
            });
            continue;
          }
          const json = await res.json().catch(() => null);
          if (res.ok && json?.success) {
            await removePendingSubmission(item.idempotencyKey);
            if (json.data?.trackingRef) setTrackingRef(json.data.trackingRef);
          } else {
            await enqueuePendingSubmission({
              ...item,
              status: "FAILED",
              attempts: item.attempts + 1,
              lastError: json?.error || `HTTP ${res.status}`,
              updatedAt: new Date().toISOString(),
            });
          }
        } catch (err) {
          await enqueuePendingSubmission({
            ...item,
            status: "PENDING",
            attempts: item.attempts + 1,
            lastError: err instanceof Error ? err.message : "Network error",
            updatedAt: new Date().toISOString(),
          });
        }
      }
      setPendingQueue(await listPendingSubmissionsForUser(currentUserId));
    } finally {
      setSyncingQueue(false);
    }
  }, [currentUserId, syncingQueue]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    setIsOffline(!navigator.onLine);
    const onOffline = () => setIsOffline(true);
    const onOnline = () => {
      setIsOffline(false);
      void flushPendingQueue();
    };
    window.addEventListener("offline", onOffline);
    window.addEventListener("online", onOnline);
    return () => {
      window.removeEventListener("offline", onOffline);
      window.removeEventListener("online", onOnline);
    };
  }, [flushPendingQueue]);

  // Account-isolated automatic draft persistence in IndexedDB (debounced + flushed on leave/hide)
  const latestDraftRef = useRef<OfflineDraftRecord | null>(null);
  useEffect(() => {
    if (!currentUserId || stage === 6) {
      latestDraftRef.current = null;
      return;
    }
    if (
      !initialInput &&
      !followUpInput &&
      messages.length === 0 &&
      originalTexts.length === 0 &&
      !reportData &&
      photos.length === 0
    ) {
      latestDraftRef.current = null;
      return;
    }
    const snapshot: OfflineDraftRecord = {
      userId: currentUserId,
      updatedAt: new Date().toISOString(),
      stage: stage === 2 ? (reportData ? 3 : 1) : stage,
      initialInput,
      followUpInput,
      messages,
      questionsAsked,
      traceId,
      extractionModel,
      originalTexts,
      photos,
      location: location
        ? { lat: location.lat, lng: location.lng, address: location.address || "" }
        : null,
      reportData: reportData as unknown as Record<string, unknown> | null,
      customFields,
      keepAnonymous,
    };
    latestDraftRef.current = snapshot;
    const timer = setTimeout(() => {
      void saveAccountDraft(snapshot);
    }, 500);
    return () => clearTimeout(timer);
  }, [
    currentUserId,
    stage,
    initialInput,
    followUpInput,
    messages,
    questionsAsked,
    traceId,
    extractionModel,
    originalTexts,
    photos,
    location,
    reportData,
    customFields,
    keepAnonymous,
  ]);

  useEffect(() => {
    const flushDraft = () => {
      if (latestDraftRef.current) {
        void saveAccountDraft(latestDraftRef.current);
      }
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") flushDraft();
    };
    window.addEventListener("pagehide", flushDraft);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      flushDraft();
      window.removeEventListener("pagehide", flushDraft);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, []);

  const {
    transcript,
    interimTranscript,
    isListening,
    isTranscribing,
    isSupported: isSpeechSupported,
    error: speechError,
    detectedLanguage: hookDetectedLanguage,
    selectedLanguage: speechLanguage,
    setSelectedLanguage: setSpeechLanguage,
    startListening,
    stopListening,
    pauseListening,
    resetTranscript,
  } = useSpeechRecognition({
    language: "auto",
    continuous: true,
  });

  const detectedLanguage = useMemo(() => {
    // 1. If currently speaking and interim has words, detect live from interim speech
    if (isListening && interimTranscript.trim()) {
      return detectIndianLanguage(interimTranscript);
    }
    // 2. Sample from active input fields and speech
    const sample = `${initialInput} ${followUpInput} ${interimTranscript}`.trim();
    if (sample) return detectIndianLanguage(sample);
    if (hookDetectedLanguage?.code && hookDetectedLanguage.code !== "auto") {
      return hookDetectedLanguage;
    }
    if (speechLanguage && speechLanguage !== "auto") {
      return getDetectedLanguageByCode(speechLanguage);
    }
    if (reportData?.language) return getDetectedLanguageByCode(reportData.language);
    return detectIndianLanguage("");
  }, [
    isListening,
    initialInput,
    followUpInput,
    interimTranscript,
    hookDetectedLanguage,
    speechLanguage,
    reportData?.language,
  ]);

  // Sync voice transcript into the active stage's input
  useEffect(() => {
    if (!transcript) return;
    if (stage === 1) {
      setInitialInput((prev) => {
        const clean = transcript.trim();
        return prev ? `${prev.trim()} ${clean}`.trim() : clean;
      });
      resetTranscript();
    } else if (stage === 3) {
      setFollowUpInput((prev) => {
        const clean = transcript.trim();
        return prev ? `${prev.trim()} ${clean}`.trim() : clean;
      });
      resetTranscript();
    }
  }, [transcript, stage, resetTranscript]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, isProcessingAI]);

  useEffect(() => {
    return () => {
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  // Desktop-only keyboard shortcuts for voice recording & Enter-to-submit
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (typeof window === "undefined" || window.innerWidth < 768) return;

      // Ctrl + Space: Start / Stop audio recording in Stage 1 or Stage 3
      if (e.ctrlKey && !e.shiftKey && !e.altKey && !e.metaKey && e.code === "Space") {
        if ((stage === 1 || stage === 3) && !isTranscribing) {
          e.preventDefault();
          e.stopPropagation();
          if (isListening) stopListening();
          else startListening();
        }
        return;
      }

      // Ctrl + Shift + Space: Pause recording while listening
      if (e.ctrlKey && e.shiftKey && !e.altKey && !e.metaKey && e.code === "Space") {
        if ((stage === 1 || stage === 3) && isListening) {
          e.preventDefault();
          e.stopPropagation();
          pauseListening();
        }
        return;
      }

      // Escape: End recording while listening
      if ((e.key === "Escape" || e.code === "Escape") && isListening) {
        e.preventDefault();
        e.stopPropagation();
        stopListening();
        return;
      }

      // Enter in Stage 5 (Review): submit report when not editing or focused on a button
      if (
        e.key === "Enter" &&
        !e.shiftKey &&
        !e.altKey &&
        !e.ctrlKey &&
        !e.metaKey &&
        stage === 5 &&
        !isEditingPreview &&
        !isSubmitting
      ) {
        const tag = (document.activeElement?.tagName || "").toUpperCase();
        if (!["BUTTON", "INPUT", "TEXTAREA", "SELECT", "A"].includes(tag)) {
          e.preventDefault();
          void handleConfirmReport();
        }
      }
    };

    window.addEventListener("keydown", handleKeyDown, { capture: true });
    return () => window.removeEventListener("keydown", handleKeyDown, { capture: true });
  });

  useEffect(() => {
    if (reportData && !isEditingPreview) {
      setEditDraft({
        categoryId: reportData.categoryId || "",
        category: reportData.category || distinctCategoryNames[0] || "Uncategorized",
        subcategory: reportData.subcategory || "",
        severity: reportData.severity ?? 3,
        urgencyReason: reportData.urgencyReason || "",
        durationText: reportData.durationText || "",
        safetyRisk: Boolean(reportData.safetyRisk),
        locationText: reportData.locationText || location?.address || "",
        structuredDescription: reportData.structuredDescription || "",
      });
    }
  }, [reportData, location, isEditingPreview, distinctCategoryNames]);

  const appendMessage = useCallback((role: "citizen" | "assistant", text: string) => {
    setMessages((prev) => [
      ...prev,
      {
        id: `${role}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        role,
        text,
        timestamp: formatNowTime(),
      },
    ]);
  }, []);

  const mergeFollowUpReport = (
    prev: ReportData | null,
    partial: Partial<ExtractionResult> | undefined
  ): ReportData => {
    const base: ReportData = prev ? { ...prev } : {};
    if (!partial) return base;
    const merged: ReportData = { ...base };
    (Object.keys(partial) as Array<keyof ExtractionResult>).forEach((key) => {
      const value = partial[key];
      if (value !== undefined && value !== null && value !== "") {
        // @ts-expect-error dynamic partial merge across union keys
        merged[key] = value;
      }
    });
    return merged;
  };

  // Stage 1 -> Stage 2 -> Stage 3 or 4
  const handleStartAnalysis = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const rawText = `${initialInput} ${interimTranscript}`.trim();
    if (!rawText || isProcessingAI) return;

    setStatusError(null);
    if (isListening) stopListening();
    resetTranscript();

    setOriginalTexts([rawText]);
    setMessages([{ id: `c-${Date.now()}`, role: "citizen", text: rawText, timestamp: formatNowTime() }]);
    setStage(2);
    setIsProcessingAI(true);

    try {
      extractAbortRef.current?.abort();
      const extractController = new AbortController();
      extractAbortRef.current = extractController;
      const extractTimeout = setTimeout(() => extractController.abort(), 35000);

      let extractRes: Response;
      try {
        extractRes = await fetch("/api/extract", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            transcript: rawText,
            lat: location?.lat,
            lng: location?.lng,
          }),
          signal: extractController.signal,
        });
      } finally {
        clearTimeout(extractTimeout);
      }

      const extractJson = await extractRes.json();
      if (!extractRes.ok || !extractJson.success) {
        throw new Error("Could not analyze your report. Please try again.");
      }

      const extracted: ReportData = extractJson.data;
      const activeTraceId: string | null = extractJson.meta?.traceId ?? null;
      setTraceId(activeTraceId);
      setExtractionModel(extractJson.meta?.model ?? null);
      setReportData(extracted);

      // Ask follow-up questions whenever important civic context or specific location details are missing
      const words = rawText.trim().split(/\s+/).filter(Boolean);
      const hasCategory =
        Boolean(extracted.category) &&
        extracted.category !== "Uncategorized" &&
        (extracted.confidence ?? 0) >= 0.78;
      const hasExplicitLocation = Boolean(extracted.locationText?.trim());
      const hasDetailedContext =
        words.length >= 6 &&
        Boolean(extracted.structuredDescription?.trim()) &&
        Boolean(extracted.subcategory || extracted.durationText?.trim() || extracted.urgencyReason?.trim());
      const hasAnyMissingFields = (extracted.missingFields?.length ?? 0) > 0;
      const hasImportantContext =
        hasCategory &&
        hasDetailedContext &&
        !hasAnyMissingFields &&
        (hasExplicitLocation || (Boolean(location?.address) && words.length >= 8));

      if (hasImportantContext) {
        setStage(4);
        return;
      }

      const fallbackClarificationQuestion = !hasExplicitLocation
        ? "Could you describe the exact problem and which street or landmark it is near?"
        : "Could you share a bit more detail about what exactly happened and how urgent or long-standing it is?";

      // Ask AI follow-up when context is incomplete (with 18s timeout)
      try {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 18000);
        const followupRes = await fetch("/api/followup", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            currentReport: extracted,
            conversationHistory: [{ role: "citizen", text: rawText }],
            questionsAsked: 0,
            traceId: activeTraceId,
          }),
          signal: controller.signal,
        });
        clearTimeout(timeoutId);

        const followupJson = await followupRes.json();
        if (followupRes.ok && followupJson.success) {
          const followUp: FollowUpResult = followupJson.data;
          const merged = mergeFollowUpReport(extracted, followUp.updatedReport);
          setReportData(merged);

          if (!followUp.isComplete && followUp.question) {
            setQuestionsAsked(1);
            appendMessage("assistant", followUp.question);
            setStage(3);
            return;
          }
        }
      } catch {
        // Fall through to deterministic fallback check below if critical context is still missing
      }

      if (!hasCategory || !hasExplicitLocation || words.length < 5 || hasAnyMissingFields) {
        setQuestionsAsked(1);
        appendMessage("assistant", fallbackClarificationQuestion);
        setStage(3);
        return;
      }

      setStage(4);
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") {
        setStatusError("Analysis timed out or was cancelled. Please try again.");
      } else {
        setStatusError(err instanceof Error ? err.message : "Something went wrong.");
      }
      setStage(1);
    } finally {
      extractAbortRef.current = null;
      setIsProcessingAI(false);
    }
  };

  // Stage 3: Follow-up answer
  const handleSendFollowUp = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const answer = `${followUpInput} ${interimTranscript}`.trim();
    if (!answer || isProcessingAI || !reportData) return;

    setStatusError(null);
    if (isListening) stopListening();
    resetTranscript();
    setFollowUpInput("");

    appendMessage("citizen", answer);
    setOriginalTexts((prev) => [...prev, answer]);

    const historyForApi = [
      ...messages.map((m) => ({ role: m.role, text: m.text })),
      { role: "citizen" as const, text: answer },
    ];

    setIsProcessingAI(true);
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 9000);
      const followupRes = await fetch("/api/followup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          currentReport: reportData,
          conversationHistory: historyForApi,
          questionsAsked,
          traceId,
        }),
        signal: controller.signal,
      });
      clearTimeout(timeoutId);

      const followupJson = await followupRes.json();
      if (followupRes.ok && followupJson.success) {
        const followUp: FollowUpResult = followupJson.data;
        const merged = mergeFollowUpReport(reportData, followUp.updatedReport);
        setReportData(merged);

        const nextCount = questionsAsked + 1;
        setQuestionsAsked(nextCount);

        if (!followUp.isComplete && followUp.question && nextCount <= 3) {
          appendMessage("assistant", followUp.question);
          return;
        }
      }
      setStage(4);
    } catch {
      setStage(4);
    } finally {
      setIsProcessingAI(false);
    }
  };

  const handleUseLocation = () => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setStatusError("Geolocation is not supported by your browser.");
      return;
    }

    setStatusError(null);
    setIsLocating(true);

    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const lat = pos.coords.latitude;
        const lng = pos.coords.longitude;
        let address = `${lat.toFixed(5)}, ${lng.toFixed(5)}`;

        try {
          const res = await fetch(`/api/geocode?lat=${lat}&lng=${lng}`);
          const json = await res.json();
          if (res.ok && json.success && json.data?.address) {
            address = json.data.address;
          }
        } catch {
          // Keep coordinate fallback
        }

        setLocation({ lat, lng, address });
        setReportData((prev) =>
          prev ? { ...prev, locationText: prev.locationText || address } : prev
        );
        setIsLocating(false);
      },
      (err) => {
        setIsLocating(false);
        if (err.code === err.PERMISSION_DENIED) {
          setStatusError("Location permission denied. You can enter a landmark manually below.");
        } else {
          setStatusError("Unable to detect current location. You can type the landmark below.");
        }
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  };

  const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;

    setStatusError(null);
    setPhotoUploadError(null);
    setIsUploadingPhoto(true);
    try {
      const uploadedUrls: string[] = [];
      for (const file of Array.from(files)) {
        const formData = new FormData();
        formData.append("file", file);

        let uploadedUrl: string | null = null;
        let lastErrorMessage = "Upload failed";

        for (let attempt = 0; attempt < 2; attempt++) {
          try {
            const res = await fetch("/api/upload", { method: "POST", body: formData });
            const rawText = await res.text();
            let json: { success?: boolean; error?: string; data?: { url: string } } | null = null;
            try {
              json = JSON.parse(rawText);
            } catch {
              json = null;
            }
            if (res.ok && json?.success && json.data?.url) {
              uploadedUrl = json.data.url;
              break;
            }
            lastErrorMessage =
              json?.error ||
              (res.status === 504
                ? "Photo upload timed out. Please try again."
                : "Upload failed");
            const isTransient = res.status === 502 || res.status === 503 || res.status === 504;
            if (!isTransient || attempt === 1) break;
          } catch (err) {
            lastErrorMessage = err instanceof Error ? err.message : "Failed to upload photo.";
            if (attempt === 1) break;
          }
          await new Promise((resolve) => setTimeout(resolve, 250));
        }

        if (!uploadedUrl) {
          throw new Error(lastErrorMessage);
        }
        uploadedUrls.push(uploadedUrl);
      }
      setPhotos((prev) => [...prev, ...uploadedUrls]);
      setPhotoUploadError(null);
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : "Failed to upload photo. Please re-upload a real camera photograph.";
      setPhotoUploadError(msg);
      setStatusError(null);
    } finally {
      setIsUploadingPhoto(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const handleSaveEdit = () => {
    const matchedCat = categories.find(
      (c) =>
        c.category === editDraft.category &&
        (!editDraft.subcategory || c.subcategory === editDraft.subcategory)
    );
    const resolvedLocation = editDraft.locationText.trim() || null;
    const resolvedSubcategory = editDraft.subcategory.trim() || null;
    const resolvedDuration = editDraft.durationText.trim() || null;

    setReportData((prev) => {
      const updatedMissing = (prev?.missingFields || []).filter((f) => {
        const lower = f.toLowerCase();
        if (lower.includes("location") && resolvedLocation) return false;
        if (lower.includes("category") && editDraft.category && editDraft.category !== "Uncategorized") return false;
        if (lower.includes("subcategory") && resolvedSubcategory) return false;
        if (lower.includes("duration") && resolvedDuration) return false;
        return true;
      });
      return {
        ...(prev || {}),
        categoryId: matchedCat?.category_id || editDraft.categoryId || prev?.categoryId || null,
        category: editDraft.category,
        subcategory: resolvedSubcategory,
        severity: editDraft.severity,
        urgencyReason: editDraft.urgencyReason.trim() || null,
        durationText: resolvedDuration,
        safetyRisk: editDraft.safetyRisk,
        locationText: resolvedLocation,
        structuredDescription: editDraft.structuredDescription.trim(),
        missingFields: updatedMissing,
      };
    });
    setIsEditingPreview(false);
  };

  const handleReadAloud = () => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) {
      setStatusError("Text-to-speech is not supported in this browser.");
      return;
    }
    if (isSpeakingTTS) {
      window.speechSynthesis.cancel();
      setIsSpeakingTTS(false);
      return;
    }
    const textToRead = reportData?.structuredDescription;
    if (!textToRead) return;

    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(textToRead);
    utterance.lang = detectedLanguage.speechLang;
    utterance.rate = 0.95;
    utterance.onend = () => setIsSpeakingTTS(false);
    utterance.onerror = () => setIsSpeakingTTS(false);
    setIsSpeakingTTS(true);
    window.speechSynthesis.speak(utterance);
  };

  const handleConfirmReport = async () => {
    if (!reportData || isSubmitting) return;
    if (photos.length === 0) {
      setStatusError("Please attach at least one photo before submitting.");
      setStage(4);
      return;
    }

    const missingRequired = schemaFields.filter((f) => {
      if (!f.required) return false;
      const val = customFields[f.fieldName];
      if (f.fieldType === "boolean") return typeof val !== "boolean";
      return typeof val !== "string" || val.trim().length === 0;
    });
    if (missingRequired.length > 0) {
      setStatusError(
        `Please fill required policy field(s): ${missingRequired
          .map((f) => f.fieldLabel)
          .join(", ")}.`
      );
      return;
    }

    setStatusError(null);
    setIsSubmitting(true);

    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
      setIsSpeakingTTS(false);
    }

    const combinedOriginal =
      originalTexts.join("\n").trim() || reportData.structuredDescription || "Civic issue report";

    if (!submissionKeyRef.current) {
      submissionKeyRef.current =
        typeof crypto !== "undefined" && crypto.randomUUID
          ? crypto.randomUUID()
          : `sub-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    }
    const idempotencyKey = submissionKeyRef.current;

    const payload = {
      idempotencyKey,
      originalText: combinedOriginal,
      originalLanguage:
        reportData.language ||
        detectIndianLanguage(combinedOriginal).code ||
        "en",
      translatedText: reportData.structuredDescription || null,
      categoryId: reportData.categoryId ?? null,
      category: reportData.category || distinctCategoryNames[0] || "Uncategorized",
      subcategory: reportData.subcategory ?? null,
      confidence: reportData.confidence,
      model: extractionModel,
      traceId,
      summary: reportData.citizenVoiceSummary || reportData.structuredDescription || null,
      structuredDescription: reportData.structuredDescription || combinedOriginal,
      structuredDescriptionHi: reportData.structuredDescriptionHi ?? null,
      structuredDescriptionMr: reportData.structuredDescriptionMr ?? null,
      citizenVoiceSummary: reportData.citizenVoiceSummary ?? null,
      locationText: reportData.locationText || location?.address || null,
      lat: location?.lat ?? null,
      lng: location?.lng ?? null,
      address: location?.address ?? null,
      durationText: reportData.durationText ?? null,
      severity: reportData.severity ?? 3,
      urgencyReason: reportData.urgencyReason ?? null,
      sentiment: reportData.sentiment ?? null,
      emotionTags: reportData.emotionTags ?? [],
      emotionIntensity: reportData.emotionIntensity ?? null,
      abusiveLanguage: reportData.abusiveLanguage ?? false,
      escalationFlag: reportData.escalationFlag ?? false,
      toneRewriteNote: reportData.toneRewriteNote ?? null,
      safetyRisk: reportData.safetyRisk ?? false,
      needsManualReview: reportData.needsManualReview ?? false,
      photoUrls: photos,
      customFields,
      keepAnonymous,
    };

    try {
      let res: Response | null = null;
      let json: { success?: boolean; error?: string; data?: { trackingRef: string } } | null = null;
      let lastFetchError: unknown = null;

      // Perform up to 2 automatic idempotent retries on transient errors/network hiccups
      // (safe against duplicates because payload.idempotencyKey is DB-unique)
      const retryDelays = [700, 1500];
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          lastFetchError = null;
          res = await fetch("/api/report", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
          });
          const rawText = await res.text();
          try {
            json = JSON.parse(rawText);
          } catch {
            json = null;
          }
          if (res.ok && json?.success && json.data?.trackingRef) {
            break;
          }
          const isTransient =
            res.status === 500 ||
            res.status === 502 ||
            res.status === 503 ||
            res.status === 504 ||
            (!json && !res.ok);
          if (!isTransient || attempt === 2) {
            break;
          }
        } catch (fetchErr) {
          lastFetchError = fetchErr;
          res = null;
          json = null;
          if (typeof navigator !== "undefined" && !navigator.onLine) {
            throw fetchErr;
          }
          if (attempt === 2) {
            throw fetchErr;
          }
        }
        await new Promise((resolve) => setTimeout(resolve, retryDelays[attempt] ?? 1000));
      }

      if (lastFetchError) {
        throw lastFetchError;
      }

      if (!res || !res.ok || !json?.success || !json.data?.trackingRef) {
        if (res?.status === 504 || (!json && res && !res.ok)) {
          throw new Error(
            "Submission timed out while contacting the server. Please check My Reports to verify if your report was saved before retrying."
          );
        }
        throw new Error(
          typeof json?.error === "string" && json.error.trim()
            ? json.error
            : "Failed to submit report. Please try again."
        );
      }

      setTrackingRef(json.data.trackingRef);
      submissionKeyRef.current = null;
      if (currentUserId) {
        void clearAccountDraft(currentUserId);
      }
      setSavedDraft(null);
      setStage(6);
    } catch (err) {
      // Save submission to offline queue on network/timeout errors so zero citizen work is lost
      if (currentUserId && (typeof navigator !== "undefined" && !navigator.onLine || err instanceof TypeError)) {
        const queuedItem: PendingSubmissionRecord = {
          idempotencyKey,
          userId: currentUserId,
          payload: payload as Record<string, unknown>,
          status: "PENDING",
          attempts: 1,
          lastError: err instanceof Error ? err.message : "Network unavailable",
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };
        await enqueuePendingSubmission(queuedItem).catch(() => {});
        setPendingQueue((prev) => [...prev.filter((p) => p.idempotencyKey !== idempotencyKey), queuedItem]);
        setStatusError(
          "Saved offline! Your report is queued and will submit automatically when connectivity returns."
        );
      } else {
        setStatusError(err instanceof Error ? err.message : "Failed to submit report.");
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleCopyTrackingRef = async () => {
    if (!trackingRef) return;
    try {
      await navigator.clipboard.writeText(trackingRef);
      setCopiedRef(true);
      setTimeout(() => setCopiedRef(false), 2500);
    } catch {
      setStatusError("Please copy the reference ID manually.");
    }
  };

  const handleResetAll = () => {
    stopListening();
    resetTranscript();
    setInitialInput("");
    setFollowUpInput("");
    setMessages([]);
    setOriginalTexts([]);
    setQuestionsAsked(0);
    setReportData(null);
    setPhotos([]);
    setLocation(null);
    setTrackingRef(null);
    setTraceId(null);
    setExtractionModel(null);
    submissionKeyRef.current = null;
    setCopiedRef(false);
    setIsEditingPreview(false);
    setKeepAnonymous(false);
    setStatusError(null);
    setStage(1);
  };

  const categoryKey = reportData?.category || "Uncategorized";
  const priorityMeta = getPriorityMeta(reportData?.severity ?? 3);
  const issueTitle = reportData
    ? reportData.subcategory
      ? `${getCategoryLabel(categoryKey)} — ${reportData.subcategory}`
      : getCategoryLabel(categoryKey)
    : "Civic Issue";

  const previewDiagnostics = useMemo(() => {
    if (!reportData) {
      return {
        confidencePct: 0,
        isLowConfidence: false,
        hasLocation: false,
        hasDuration: false,
        hasSubcategory: false,
        hasCategory: false,
        issues: [] as string[],
      };
    }
    const conf = reportData.confidence ?? 0.75;
    const confidencePct = Math.round(conf * 100);
    const isLowConfidence = conf < 0.7;
    const hasCategory = Boolean(reportData.category && reportData.category !== "Uncategorized");
    const hasSubcategory = Boolean(reportData.subcategory?.trim());
    const hasLocation = Boolean(reportData.locationText?.trim() || location?.address?.trim());
    const hasDuration = Boolean(reportData.durationText?.trim());

    const issues: string[] = [];
    if (!hasCategory || isLowConfidence) issues.push("Category uncertain");
    if (!hasSubcategory) issues.push("Subcategory missing");
    if (!hasLocation) issues.push("Location missing");
    if (!hasDuration) issues.push("Duration not specified");

    return {
      confidencePct,
      isLowConfidence,
      hasLocation,
      hasDuration,
      hasSubcategory,
      hasCategory,
      issues,
    };
  }, [reportData, location?.address]);

  return (
    <div className="min-h-screen bg-[#F1F5F4] flex flex-col">
      <Header />

      <main className="relative flex-1 overflow-hidden">
        <CivicWatermark variant="report" />

        <div className="relative z-10 max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-10 space-y-6">
          {(isOffline || savedDraft || pendingQueue.length > 0) && (
            <div className="space-y-2">
              {isOffline && (
                <div className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-2.5 text-xs font-medium text-amber-900">
                  Offline mode detected — your draft and submissions are saved locally on this device and will sync automatically when online.
                </div>
              )}
              {savedDraft && stage === 1 && (
                <div className="rounded-xl border border-[#087F83]/30 bg-[#EAF3FF] px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs text-[#102B4E]">
                  <span>
                    Saved draft found from{" "}
                    {new Date(savedDraft.updatedAt).toLocaleString("en-IN", { dateStyle: "short", timeStyle: "short" })}.
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => restoreDraftRecord(savedDraft)}
                      className="px-3 py-1 rounded-lg bg-[#102B4E] text-white font-semibold"
                    >
                      Resume Draft
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (currentUserId) void clearAccountDraft(currentUserId);
                        setSavedDraft(null);
                      }}
                      className="px-2.5 py-1 rounded-lg border border-gray-300 bg-white text-gray-700"
                    >
                      Discard
                    </button>
                  </div>
                </div>
              )}
              {pendingQueue.length > 0 && (
                <div className="rounded-xl border border-[#F28A35]/40 bg-[#F28A35]/10 px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs text-[#9A4E10]">
                  <span>
                    {pendingQueue.length} pending submission(s) waiting to sync.
                    {pendingQueue.some((p) => p.status === "AUTH_EXPIRED") ? " Please sign in again to finish syncing." : ""}
                  </span>
                  <button
                    type="button"
                    disabled={syncingQueue}
                    onClick={() => void flushPendingQueue()}
                    className="px-3 py-1 rounded-lg bg-[#F28A35] text-white font-semibold disabled:opacity-60"
                  >
                    {syncingQueue ? "Syncing..." : "Retry Now"}
                  </button>
                </div>
              )}
            </div>
          )}
          {/* Top Breadcrumb + Step Progress Indicator */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-center gap-4">
              <Link
                href="/"
                className="inline-flex items-center gap-1.5 text-sm font-medium text-gray-600 hover:text-brand-600 transition-colors"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>Back to Home</span>
              </Link>
            </div>

            {/* 6-Step Progress Bar */}
            <nav aria-label="Reporting progress" className="flex items-center gap-1.5 sm:gap-2 overflow-x-auto pb-1 scrollbar-hide">
              {JOURNEY_STEPS.map((s) => {
                const isDone = stage > s.step;
                const isCurrent = stage === s.step;
                return (
                  <div key={s.step} className="flex items-center gap-1.5 shrink-0">
                    <span
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold transition-all ${isCurrent
                        ? "bg-[#0F172A] text-white shadow-sm"
                        : isDone
                          ? "bg-[#ECFDF5] text-[#059669] border border-[#A7F3D0]"
                          : "bg-white text-[#64748B] border border-[#DCE3E1]"
                        }`}
                    >
                      {isDone ? (
                        <Check className="w-3 h-3" />
                      ) : (
                        <span>{s.step}</span>
                      )}
                      <span className={isCurrent ? "inline" : "hidden sm:inline"}>{s.label}</span>
                    </span>
                  </div>
                );
              })}
            </nav>
          </div>

          {/* Gentle banner for skipped/unverified phone */}
          {showPhoneBanner && (
            <div className="rounded-2xl bg-amber-50/90 border border-amber-200 px-4 py-2.5 text-xs sm:text-sm text-amber-900 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Smartphone className="w-4 h-4 text-amber-600 shrink-0" />
                <span>Add a verified phone number to get SMS updates.</span>
              </div>
              <div className="flex items-center gap-3">
                <Link
                  href="/onboarding/phone"
                  className="text-xs font-semibold text-brand-600 hover:text-brand-700 underline underline-offset-2"
                >
                  Verify phone
                </Link>
                <button
                  type="button"
                  onClick={() => setShowPhoneBanner(false)}
                  aria-label="Dismiss phone reminder"
                  className="text-amber-600 hover:text-amber-900"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}

          {/* Error Banner */}
          {(speechError || statusError) && (
            <div className="rounded-xl bg-red-50 border border-red-200 px-4 py-3 text-xs sm:text-sm text-red-700 flex items-center justify-between gap-2">
              <span>{statusError || speechError}</span>
              <button
                type="button"
                onClick={() => setStatusError(null)}
                className="text-red-500 hover:text-red-700"
                aria-label="Dismiss error"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {/* ====================================================== */}
          {/* STAGE 1: START REPORTING                               */}
          {/* ====================================================== */}
          {stage === 1 && (
            <section className="card p-6 sm:p-10 space-y-8 animate-fade-slide">
              <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
                <div>
                  <span className="text-xs font-mono uppercase tracking-widest text-brand-600 font-semibold">
                    Step 1 of 6 · Start Reporting
                  </span>
                  <h1 className="mt-1 text-3xl sm:text-4xl font-heading font-bold text-gray-900">
                    What&apos;s happening in your area?
                  </h1>
                  <p className="mt-1.5 text-sm text-gray-600">
                    Speak or type in any Indian language — our AI automatically detects your language and preserves your urgency.
                  </p>
                </div>

                <div
                  className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-white border border-[#DCE3E1] text-xs font-semibold text-[#0F172A] shrink-0 shadow-2xs"
                  aria-label="Automatic Indian language detection"
                >
                  <span className="w-2 h-2 rounded-full bg-emerald-500" />
                  <span>
                    {detectedLanguage.code === "auto"
                      ? "Auto-Detect · All Indian Languages"
                      : detectedLanguage.nativeName !== detectedLanguage.name
                        ? `Detected: ${detectedLanguage.name} (${detectedLanguage.nativeName})`
                        : `Detected: ${detectedLanguage.name}`}
                  </span>
                </div>
              </div>

              {/* Prominent Microphone Orb */}
              <div className="rounded-3xl bg-[#F1F5F9] border border-[#CBD5E1] p-6 sm:p-8 flex flex-col items-center text-center space-y-5 transition-colors duration-300">
                {/* Voice Language Selector Pill */}
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <span className="text-xs text-[#475569] font-medium">Mic Language:</span>
                  <select
                    value={speechLanguage}
                    onChange={(e) => setSpeechLanguage(e.target.value)}
                    className="text-xs font-semibold bg-white border border-[#DCE3E1] rounded-lg px-2.5 py-1 text-[#0F172A] focus:outline-none focus:ring-2 focus:ring-[#0F172A] shadow-sm cursor-pointer"
                    aria-label="Select speech input language"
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
                  {speechLanguage !== "auto" && (
                    <button
                      type="button"
                      onClick={() => setSpeechLanguage("auto")}
                      className="text-[11px] text-brand-600 hover:text-brand-700 underline font-medium"
                    >
                      Reset to Auto-Detect
                    </button>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => (isListening ? stopListening() : startListening())}
                  disabled={isTranscribing}
                  aria-label={isListening ? "Stop recording" : isTranscribing ? "Transcribing audio" : "Start voice recording"}
                  className={isListening ? "mic-button-active w-20 h-20" : "mic-button w-20 h-20 disabled:opacity-60"}
                >
                  {isTranscribing ? (
                    <Loader2 className="w-8 h-8 animate-spin" />
                  ) : isListening ? (
                    <Square className="w-7 h-7 fill-current" />
                  ) : (
                    <Mic className="w-8 h-8" />
                  )}
                </button>

                <div className="space-y-3 max-w-md mx-auto">
                  {isTranscribing ? (
                    <div className="py-1">
                      <VoiceLoader
                        size="md"
                        label="Transcribing your voice — your text will appear below in a moment..."
                      />
                    </div>
                  ) : isListening ? (
                    <div className="space-y-2.5">
                      <VoiceLoader size="md" />
                      <p className="text-sm font-semibold text-gray-900">
                        Listening in {detectedLanguage.nativeName}...
                      </p>
                      <p className="text-xs text-gray-600">
                        Speak naturally, then tap <span className="font-semibold text-gray-800">Pause</span> or{" "}
                        <span className="font-semibold text-gray-800">Stop</span> to transcribe your words into the box below.
                      </p>
                    </div>
                  ) : (
                    <p className="text-sm font-semibold text-gray-900">
                      {isSpeechSupported
                        ? "Tap the microphone & speak in Marathi, Hindi or English"
                        : "Microphone not supported in this browser — type your complaint below"}
                    </p>
                  )}

                  {interimTranscript && (
                    <p className="text-xs italic text-brand-700 bg-white/70 border border-orange-100 rounded-xl px-3 py-1.5 shadow-sm">
                      &ldquo;{interimTranscript}&rdquo;
                    </p>
                  )}

                  {speechError && (
                    <p className="text-xs text-red-600 font-medium bg-red-50 border border-red-200 rounded-lg p-2">
                      {speechError}
                    </p>
                  )}
                </div>

                {isListening && (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={pauseListening}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl border border-gray-300 bg-white text-xs font-medium text-gray-700 hover:bg-gray-50"
                    >
                      <Pause className="w-3.5 h-3.5" />
                      <span>Pause</span>
                    </button>
                    <button
                      type="button"
                      onClick={stopListening}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl border border-brand-300 bg-white text-xs font-medium text-brand-700 hover:bg-brand-50"
                    >
                      <Square className="w-3.5 h-3.5 fill-current" />
                      <span>Stop</span>
                    </button>
                  </div>
                )}

                {/* Desktop-only Keyboard Shortcuts Hint */}
                <div className="hidden md:flex flex-wrap items-center justify-center gap-x-4 gap-y-1.5 pt-2 text-[11px] text-gray-500">
                  <span className="inline-flex items-center gap-1">
                    <kbd className="px-1.5 py-0.5 rounded bg-white border border-gray-200 font-mono text-[10px] text-gray-700 shadow-2xs">
                      Ctrl + Space
                    </kbd>
                    <span>Start / Stop mic</span>
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <kbd className="px-1.5 py-0.5 rounded bg-white border border-gray-200 font-mono text-[10px] text-gray-700 shadow-2xs">
                      Ctrl + Shift + Space
                    </kbd>
                    <span>Pause</span>
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <kbd className="px-1.5 py-0.5 rounded bg-white border border-gray-200 font-mono text-[10px] text-gray-700 shadow-2xs">
                      Esc
                    </kbd>
                    <span>End recording</span>
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <kbd className="px-1.5 py-0.5 rounded bg-white border border-gray-200 font-mono text-[10px] text-gray-700 shadow-2xs">
                      Enter
                    </kbd>
                    <span>Send report</span>
                  </span>
                </div>
              </div>

              {/* Plain Textarea (Wispr Flow compatible, Enter to send, Shift+Enter for newline) */}
              <form onSubmit={handleStartAnalysis} className="space-y-4">
                <div>
                  <label htmlFor="initial-report-text" className="block text-xs font-semibold text-gray-600 mb-1.5">
                    Your Statement (editable)
                  </label>
                  <textarea
                    id="initial-report-text"
                    rows={4}
                    autoFocus
                    value={initialInput}
                    onChange={(e) => setInitialInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (
                        e.key === "Enter" &&
                        !e.shiftKey &&
                        !e.nativeEvent.isComposing
                      ) {
                        e.preventDefault();
                        if (
                          (initialInput.trim() || interimTranscript.trim()) &&
                          !isProcessingAI &&
                          !isTranscribing
                        ) {
                          void handleStartAnalysis();
                        }
                      }
                    }}
                    placeholder="Describe the civic issue, how long it has persisted, and the exact locality or landmark..."
                    className="input-field text-sm sm:text-base resize-none"
                  />
                </div>

                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={!initialInput.trim() && !interimTranscript.trim()}
                    className="btn-primary px-7 py-3 text-sm sm:text-base"
                  >
                    <span>Understand Issue</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </div>
              </form>
            </section>
          )}

          {/* ====================================================== */}
          {/* STAGE 2: UNDERSTANDING THE ISSUE                       */}
          {/* ====================================================== */}
          {stage === 2 && (
            <section className="card p-8 sm:p-12 text-center space-y-6 animate-fade-slide">
              <div className="max-w-xl mx-auto rounded-2xl bg-cream-100 border border-orange-100 p-4 text-left space-y-1.5">
                <span className="inline-flex items-center gap-1 text-[10px] font-mono uppercase tracking-wider text-brand-700 font-semibold">
                  <Quote className="w-3 h-3" />
                  Your Voice Captured
                </span>
                <p className="text-sm italic text-gray-800 leading-relaxed">
                  &ldquo;{originalTexts[0]}&rdquo;
                </p>
              </div>

              <div className="py-6">
                <VoiceLoader
                  size="lg"
                  label="Understanding category, location, urgency & preserving emotion..."
                />
              </div>

              <div>
                <button
                  type="button"
                  onClick={() => {
                    extractAbortRef.current?.abort();
                    extractAbortRef.current = null;
                    setIsProcessingAI(false);
                    setStage(1);
                  }}
                  className="btn-secondary text-sm px-4 py-2"
                >
                  ← Back to Edit
                </button>
              </div>
            </section>
          )}

          {/* ====================================================== */}
          {/* STAGE 3: COMPLETE MISSING DETAILS (CONVERSATIONAL)     */}
          {/* ====================================================== */}
          {stage === 3 && (
            <section className="card p-4 sm:p-8 space-y-6 animate-fade-slide">
              <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-gray-100">
                <div>
                  <span className="text-xs font-mono uppercase tracking-widest text-brand-600 font-semibold">
                    Step 3 of 6 · Quick Follow-Up
                  </span>
                  <h2 className="mt-1 text-2xl font-heading font-bold text-gray-900">
                    Just one quick detail
                  </h2>
                </div>
                <div className="flex items-center gap-3">
                  {detectedLanguage.code !== "auto" && (
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-orange-50 border border-orange-200 text-[11px] font-semibold text-brand-700">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                      Detected: {detectedLanguage.name}
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => setStage(4)}
                    className="text-xs font-semibold text-gray-500 hover:text-brand-600"
                  >
                    Skip to Location →
                  </button>
                </div>
              </div>

              {/* Conversation Thread */}
              <div className="space-y-3 max-h-[45dvh] sm:max-h-[300px] overflow-y-auto p-3 rounded-2xl bg-cream-50 border border-gray-100">
                {messages.map((msg) =>
                  msg.role === "citizen" ? (
                    <div key={msg.id} className="flex flex-col items-end">
                      <div className="chat-bubble-user bg-[#FFF3E6] text-sm">{msg.text}</div>
                      <span className="text-[10px] text-gray-400 mt-1">{msg.timestamp}</span>
                    </div>
                  ) : (
                    <div key={msg.id} className="flex items-start gap-2.5">
                      <span className="w-8 h-8 rounded-full bg-brand-500 text-white flex items-center justify-center shrink-0">
                        <Sparkles className="w-4 h-4" />
                      </span>
                      <div className="chat-bubble-ai text-sm">{msg.text}</div>
                    </div>
                  )
                )}
                {isProcessingAI && (
                  <div className="flex items-center gap-3 pl-2 py-2">
                    <VoiceLoader size="sm" />
                    <span className="text-xs text-gray-500">Updating details...</span>
                  </div>
                )}
                <div ref={chatEndRef} />
              </div>

              {/* Voice or Text Reply */}
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-xs">
                  <div className="flex items-center gap-1.5 text-gray-600">
                    <span>Mic:</span>
                    <select
                      value={speechLanguage}
                      onChange={(e) => setSpeechLanguage(e.target.value)}
                      className="text-xs font-medium bg-white border border-gray-200 rounded px-2 py-0.5 text-gray-800"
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
                  {isListening && (
                    <span className="text-xs text-brand-700 font-semibold flex items-center gap-1.5 animate-pulse">
                      <span className="w-1.5 h-1.5 rounded-full bg-red-500 animate-ping" />
                      Live: {detectedLanguage.name} ({detectedLanguage.nativeName})
                    </span>
                  )}
                </div>

                <form onSubmit={handleSendFollowUp} className="flex flex-col sm:flex-row gap-2.5">
                  <button
                    type="button"
                    onClick={() => (isListening ? stopListening() : startListening())}
                    disabled={isTranscribing || isProcessingAI}
                    aria-label="Voice reply"
                    className={`px-4 py-3 rounded-xl border text-sm font-medium inline-flex items-center justify-center gap-2 shrink-0 disabled:opacity-60 ${isListening
                      ? "bg-brand-500 text-white border-brand-500 animate-pulse"
                      : "bg-cream-100 text-gray-800 border-orange-200 hover:bg-cream-200"
                      }`}
                  >
                    {isTranscribing ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Mic className="w-4 h-4" />
                    )}
                    <span>
                      {isTranscribing
                        ? "Transcribing..."
                        : isListening
                          ? "Stop & Transcribe"
                          : "Speak Answer"}
                    </span>
                  </button>

                  <input
                    type="text"
                    value={followUpInput}
                    onChange={(e) => setFollowUpInput(e.target.value)}
                    placeholder={
                      isListening
                        ? `Listening in ${detectedLanguage.nativeName}... speak now`
                        : "Type or speak your answer..."
                    }
                    className="input-field flex-1 py-3 text-sm"
                    disabled={isProcessingAI}
                  />

                  <button
                    type="submit"
                    disabled={isProcessingAI || (!followUpInput.trim() && !interimTranscript.trim())}
                    className="btn-primary px-6 py-3 text-sm shrink-0"
                  >
                    <span>Send</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </form>
              </div>
            </section>
          )}

          {/* ====================================================== */}
          {/* STAGE 4: LOCATION & EVIDENCE                           */}
          {/* ====================================================== */}
          {stage === 4 && (
            <section className="card p-4 sm:p-8 space-y-6 animate-fade-slide">
              <div>
                <span className="text-xs font-mono uppercase tracking-widest text-brand-600 font-semibold">
                  Step 4 of 6 · Location &amp; Required Photo
                </span>
                <h2 className="mt-1 text-2xl sm:text-3xl font-heading font-bold text-gray-900">
                  Location &amp; Photo Evidence
                </h2>
                <p className="mt-1 text-sm text-gray-600">
                  Confirm where this happened and attach at least one photo of the issue.
                </p>
              </div>

              {/* Location Card */}
              <div className="rounded-2xl bg-cream-50 border border-orange-100 p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <MapPin className="w-4 h-4 text-brand-500" />
                    <span className="text-sm font-semibold text-gray-900">
                      Issue Location
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={handleUseLocation}
                    disabled={isLocating}
                    className="btn-secondary py-2 px-4 text-xs font-semibold inline-flex items-center gap-2"
                  >
                    {isLocating ? (
                      <>
                        <VoiceLoader size="sm" />
                        <span>Detecting GPS...</span>
                      </>
                    ) : (
                      <>
                        <MapPin className="w-3.5 h-3.5 text-brand-500" />
                        <span>Use My GPS Location</span>
                      </>
                    )}
                  </button>
                </div>

                <input
                  type="text"
                  value={reportData?.locationText || location?.address || ""}
                  onChange={(e) =>
                    setReportData((prev) => ({
                      ...(prev || {}),
                      locationText: e.target.value,
                    }))
                  }
                  placeholder="Enter street, square, or nearby landmark"
                  className="input-field py-2.5 text-sm"
                />

                {location && (
                  <p className="text-xs text-emerald-700 font-medium">
                    GPS Coordinates confirmed: {location.lat.toFixed(5)}, {location.lng.toFixed(5)}
                  </p>
                )}
              </div>

              {/* Photo Evidence Card */}
              <div className="rounded-2xl bg-cream-50 border border-orange-100 p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <Camera className="w-4 h-4 text-brand-500" />
                    <span className="text-sm font-semibold text-gray-900">
                      Photo Evidence <span className="text-red-500">*</span>{" "}
                      <span className="text-xs font-normal text-gray-500">(Required)</span>
                    </span>
                  </div>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*"
                    capture="environment"
                    multiple
                    onChange={handlePhotoUpload}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={isUploadingPhoto}
                    className="btn-secondary py-2 px-4 text-xs font-semibold inline-flex items-center gap-2"
                  >
                    {isUploadingPhoto ? (
                      <>
                        <VoiceLoader size="sm" />
                        <span>Uploading...</span>
                      </>
                    ) : (
                      <>
                        <Camera className="w-3.5 h-3.5 text-brand-500" />
                        <span>Attach Photo</span>
                      </>
                    )}
                  </button>
                </div>

                {photoUploadError && (
                  <div
                    role="alert"
                    className="rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-xs text-red-900 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="flex items-start gap-2.5">
                      <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                      <div className="space-y-0.5">
                        <p className="font-bold text-red-900">Image Rejected — Re-upload Required</p>
                        <p className="text-red-800 leading-relaxed">{photoUploadError}</p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white font-semibold transition-colors"
                      >
                        <Camera className="w-3.5 h-3.5" />
                        Re-upload Real Photo
                      </button>
                      <button
                        type="button"
                        onClick={() => setPhotoUploadError(null)}
                        aria-label="Dismiss image error"
                        className="p-1 text-red-600 hover:text-red-900"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                )}

                {photos.length === 0 ? (
                  <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200/80 rounded-xl px-3.5 py-2.5">
                    Please attach at least 1 photo to continue to review.
                  </p>
                ) : (
                  <div className="flex flex-wrap gap-3">
                    {photos.map((url, idx) => (
                      <div key={`${url}-${idx}`} className="relative group">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={url}
                          alt={`Evidence ${idx + 1}`}
                          onClick={() => setLightboxUrl(url)}
                          className="w-24 h-20 object-cover rounded-xl border border-gray-200 cursor-zoom-in hover:opacity-90 transition-opacity"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            setPhotos((prev) => prev.filter((_, i) => i !== idx))
                          }
                          aria-label="Remove photo"
                          className="absolute -top-2 -right-2 w-6 h-6 rounded-full bg-gray-900 text-white flex items-center justify-center text-xs shadow"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-between gap-2.5 sm:gap-4 pt-2">
                <button
                  type="button"
                  onClick={() => setStage(messages.length > 1 ? 3 : 1)}
                  className="btn-secondary px-5 py-2.5 text-sm w-full sm:w-auto"
                >
                  <ArrowLeft className="w-4 h-4" />
                  <span>Back</span>
                </button>
                <button
                  type="button"
                  onClick={() => setStage(5)}
                  disabled={photos.length === 0 || isUploadingPhoto}
                  className="btn-primary px-7 py-3 text-sm w-full sm:w-auto"
                >
                  <span>Review Report</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            </section>
          )}

          {/* ====================================================== */}
          {/* STAGE 5: REVIEW REPORT (ORIGINAL VS PROFESSIONAL)      */}
          {/* ====================================================== */}
          {stage === 5 && reportData && (
            <section className="card p-4 sm:p-8 space-y-6 animate-fade-slide">
              <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-gray-100">
                <div>
                  <span className="text-xs font-mono uppercase tracking-widest text-brand-600 font-semibold">
                    Step 5 of 6 · Final Review
                  </span>
                  <h2 className="mt-1 text-2xl sm:text-3xl font-heading font-bold text-gray-900">
                    Review Before Submitting
                  </h2>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {typeof reportData.confidence === "number" && (
                    <span
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border text-xs font-semibold ${previewDiagnostics.confidencePct >= 80
                        ? "bg-emerald-50 border-emerald-200 text-emerald-700"
                        : previewDiagnostics.confidencePct >= 65
                          ? "bg-amber-50 border-amber-200 text-amber-800"
                          : "bg-red-50 border-red-200 text-red-700"
                        }`}
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      Confidence {previewDiagnostics.confidencePct}%
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={handleReadAloud}
                    className="btn-secondary py-2 px-3.5 text-xs font-semibold"
                  >
                    {isSpeakingTTS ? (
                      <>
                        <Square className="w-3.5 h-3.5 fill-current text-brand-600" />
                        <span>Stop</span>
                      </>
                    ) : (
                      <>
                        <Volume2 className="w-3.5 h-3.5 text-brand-500" />
                        <span>Listen</span>
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsEditingPreview((p) => !p)}
                    className="btn-secondary py-2 px-3.5 text-xs font-semibold"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    <span>{isEditingPreview ? "Cancel" : "Edit"}</span>
                  </button>
                </div>
              </div>

              {isEditingPreview ? (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-semibold text-gray-600 mb-1">
                        Category
                      </label>
                      <select
                        value={editDraft.category}
                        onChange={(e) => {
                          const nextCategory = e.target.value;
                          const matchingRows = categories.filter(
                            (c) => c.category === nextCategory
                          );
                          const firstMatch = matchingRows[0];
                          setEditDraft((d) => ({
                            ...d,
                            category: nextCategory,
                            subcategory: firstMatch?.subcategory || "",
                            categoryId: firstMatch?.category_id || "",
                          }));
                        }}
                        className="input-field py-2 text-sm"
                      >
                        {distinctCategoryNames.map((catName) => (
                          <option key={catName} value={catName}>
                            {catName}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-gray-600 mb-1">
                        Subcategory
                      </label>
                      <select
                        value={editDraft.subcategory}
                        onChange={(e) => {
                          const nextSub = e.target.value;
                          const matched = categories.find(
                            (c) =>
                              c.category === editDraft.category &&
                              c.subcategory === nextSub
                          );
                          setEditDraft((d) => ({
                            ...d,
                            subcategory: nextSub,
                            categoryId: matched?.category_id || d.categoryId,
                          }));
                        }}
                        className="input-field py-2 text-sm"
                      >
                        <option value="">Select subcategory</option>
                        {subcategoriesForEditCategory.map((item) => (
                          <option key={item.category_id} value={item.subcategory}>
                            {item.subcategory}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-semibold text-gray-600 mb-1">
                        Priority / Severity ({editDraft.severity}/5)
                      </label>
                      <select
                        value={editDraft.severity}
                        onChange={(e) =>
                          setEditDraft((d) => ({ ...d, severity: Number(e.target.value) }))
                        }
                        className="input-field py-2 text-sm"
                      >
                        <option value={1}>1 — Low</option>
                        <option value={2}>2 — Low-Medium</option>
                        <option value={3}>3 — Medium</option>
                        <option value={4}>4 — High</option>
                        <option value={5}>5 — Critical</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-gray-600 mb-1">
                        Duration (How long?)
                      </label>
                      <input
                        type="text"
                        placeholder="e.g. 3 days, since last week"
                        value={editDraft.durationText}
                        onChange={(e) =>
                          setEditDraft((d) => ({ ...d, durationText: e.target.value }))
                        }
                        className="input-field py-2 text-sm"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-semibold text-gray-600 mb-1">
                        Location
                      </label>
                      <input
                        type="text"
                        value={editDraft.locationText}
                        onChange={(e) =>
                          setEditDraft((d) => ({ ...d, locationText: e.target.value }))
                        }
                        className="input-field py-2 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-gray-600 mb-1">
                        Urgency Reason
                      </label>
                      <input
                        type="text"
                        placeholder="Why is this urgent?"
                        value={editDraft.urgencyReason}
                        onChange={(e) =>
                          setEditDraft((d) => ({ ...d, urgencyReason: e.target.value }))
                        }
                        className="input-field py-2 text-sm"
                      />
                    </div>
                  </div>
                  <label className="inline-flex items-center gap-2 text-xs font-medium text-gray-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={editDraft.safetyRisk}
                      onChange={(e) =>
                        setEditDraft((d) => ({ ...d, safetyRisk: e.target.checked }))
                      }
                      className="rounded border-gray-300 text-brand-500 focus:ring-brand-500"
                    />
                    <span>This issue poses an immediate safety or accident risk</span>
                  </label>
                  <div>
                    <label className="block text-xs font-semibold text-gray-600 mb-1">
                      Official Description
                    </label>
                    <textarea
                      rows={4}
                      value={editDraft.structuredDescription}
                      onChange={(e) =>
                        setEditDraft((d) => ({
                          ...d,
                          structuredDescription: e.target.value,
                        }))
                      }
                      className="input-field py-2 text-sm"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={handleSaveEdit}
                    className="btn-primary py-2.5 px-6 text-sm"
                  >
                    Save Changes
                  </button>
                </div>
              ) : (
                <div className="space-y-5">
                  {/* Title & Priority */}
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <h3 className="text-xl font-bold text-gray-900 flex items-center gap-2">
                      <CategoryIcon category={categoryKey} className="w-5 h-5 text-brand-500" />
                      <span>{issueTitle}</span>
                    </h3>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={`${priorityMeta.badgeClass} inline-flex items-center gap-1`}>
                        <ArrowUp className="w-3 h-3" />
                        {priorityMeta.label} ({reportData.severity ?? 3}/5)
                      </span>
                      {reportData.safetyRisk && (
                        <span className="badge bg-red-50 text-red-700 border border-red-200 inline-flex items-center gap-1">
                          <AlertTriangle className="w-3.5 h-3.5" />
                          Safety Risk
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Unified Extracted Details Card */}
                  <dl className="rounded-2xl bg-cream-50/80 border border-gray-100 p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-6 gap-y-3.5">
                    <div>
                      <dt className="text-[10px] font-mono uppercase tracking-wider text-gray-500">
                        Category &amp; Department
                      </dt>
                      <dd
                        className={`mt-0.5 text-xs font-semibold ${!previewDiagnostics.hasCategory || previewDiagnostics.isLowConfidence
                          ? "text-amber-800"
                          : "text-gray-900"
                          }`}
                      >
                        {getCategoryLabel(categoryKey)}
                        <span className="block font-normal text-gray-500 truncate">
                          {getDepartmentForCategory(reportData.categoryId || categoryKey)}
                        </span>
                      </dd>
                    </div>

                    <div>
                      <dt className="text-[10px] font-mono uppercase tracking-wider text-gray-500">
                        Subcategory
                      </dt>
                      <dd
                        className={`mt-0.5 text-xs font-semibold ${!previewDiagnostics.hasSubcategory ? "text-amber-700" : "text-gray-900"
                          }`}
                      >
                        {reportData.subcategory || "Missing — tap Edit to select"}
                      </dd>
                    </div>

                    <div>
                      <dt className="text-[10px] font-mono uppercase tracking-wider text-gray-500">
                        Location
                      </dt>
                      <dd
                        className={`mt-0.5 text-xs font-semibold flex items-start gap-1 ${!previewDiagnostics.hasLocation ? "text-amber-700" : "text-gray-900"
                          }`}
                      >
                        <MapPin className="w-3.5 h-3.5 text-brand-500 shrink-0 mt-0.5" />
                        <span>
                          {reportData.locationText || location?.address || "Missing — tap Edit to add"}
                        </span>
                      </dd>
                    </div>

                    <div>
                      <dt className="text-[10px] font-mono uppercase tracking-wider text-gray-500">
                        Duration
                      </dt>
                      <dd
                        className={`mt-0.5 text-xs font-semibold ${!previewDiagnostics.hasDuration ? "text-amber-700" : "text-gray-900"
                          }`}
                      >
                        {reportData.durationText || "Not specified"}
                      </dd>
                    </div>

                    <div className="sm:col-span-2">
                      <dt className="text-[10px] font-mono uppercase tracking-wider text-gray-500">
                        Urgency Assessment
                      </dt>
                      <dd className="mt-0.5 text-xs font-medium text-gray-800">
                        {reportData.urgencyReason || `${priorityMeta.label} (${reportData.severity ?? 3}/5)`}
                      </dd>
                    </div>
                  </dl>

                  {/* Side-by-Side Original Voice vs Authority Version */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="rounded-2xl bg-cream-100 border border-orange-100 p-4 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[10px] font-mono uppercase tracking-wider text-brand-700 font-semibold">
                          Your Original Voice
                        </span>
                        {detectedLanguage.code !== "auto" && (
                          <span className="text-[10px] font-medium text-brand-700">
                            {detectedLanguage.name}
                          </span>
                        )}
                      </div>
                      <p className="text-sm italic text-gray-800 leading-relaxed">
                        &ldquo;{originalTexts.join(" ")}&rdquo;
                      </p>
                      {reportData.emotionTags && reportData.emotionTags.length > 0 && (
                        <div className="flex flex-wrap gap-1 pt-1">
                          {reportData.emotionTags.map((tag) => (
                            <span
                              key={tag}
                              className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-white border border-orange-200 text-brand-700"
                            >
                              {tag}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="rounded-2xl bg-white border border-gray-200 p-4 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[10px] font-mono uppercase tracking-wider text-gray-500 font-semibold">
                          Authority-Ready Summary
                        </span>
                        <span className="text-[10px] font-medium text-gray-500">
                          AI-generated
                        </span>
                      </div>
                      <p className="text-sm text-gray-800 leading-relaxed">
                        {reportData.structuredDescription}
                      </p>
                      {reportData.toneRewriteNote && (
                        <p className="text-[11px] text-gray-500 italic pt-1">
                          Note: {reportData.toneRewriteNote}
                        </p>
                      )}
                    </div>
                  </div>

                  {photos.length > 0 && (
                    <div className="flex flex-wrap gap-3">
                      {photos.map((url, idx) => (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          key={`${url}-${idx}`}
                          src={url}
                          alt={`Evidence ${idx + 1}`}
                          onClick={() => setLightboxUrl(url)}
                          className="w-28 h-24 object-cover rounded-xl border border-gray-200 cursor-zoom-in hover:opacity-90 transition-opacity"
                        />
                      ))}
                    </div>
                  )}
                </div>
              )}

              {schemaFields.length > 0 && (
                <div className="rounded-2xl border border-[#102B4E]/15 bg-[#EAF3FF]/60 p-4 sm:p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-sm font-semibold text-[#102B4E]">
                      <ShieldCheck className="w-4 h-4 text-[#087F83]" />
                      <span>Additional Policy Details</span>
                    </div>
                    {activePolicyTag && (
                      <span className="font-mono text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-white text-[#102B4E] border border-[#102B4E]/15">
                        Policy {activePolicyTag}
                      </span>
                    )}
                  </div>
                  {schemaLoading ? (
                    <div className="flex items-center gap-2 text-xs text-gray-600">
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-[#087F83]" />
                      <span>Loading category policy fields...</span>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      {schemaFields.map((field) => {
                        const rawVal = customFields[field.fieldName];
                        const strVal = typeof rawVal === "string" ? rawVal : "";
                        return (
                          <div
                            key={field.fieldName}
                            className={field.fieldType === "location" ? "sm:col-span-2" : ""}
                          >
                            <label className="block text-xs font-semibold text-[#102B4E] mb-1">
                              {field.fieldLabel}
                              {field.required && (
                                <span className="text-[#F28A35] ml-1">*</span>
                              )}
                            </label>
                            {field.fieldType === "dropdown" ? (
                              <select
                                value={strVal}
                                required={field.required}
                                onChange={(e) =>
                                  setCustomFields((prev) => ({
                                    ...prev,
                                    [field.fieldName]: e.target.value,
                                  }))
                                }
                                className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-[#087F83]/30 focus:border-[#087F83]"
                              >
                                <option value="">Select an option...</option>
                                {(field.validationRules?.options || []).map((opt) => (
                                  <option key={opt} value={opt}>
                                    {opt}
                                  </option>
                                ))}
                              </select>
                            ) : field.fieldType === "boolean" ? (
                              <label className="inline-flex items-center gap-2 text-sm text-gray-800 bg-white border border-gray-200 rounded-xl px-3 py-2 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={Boolean(rawVal)}
                                  onChange={(e) =>
                                    setCustomFields((prev) => ({
                                      ...prev,
                                      [field.fieldName]: e.target.checked,
                                    }))
                                  }
                                  className="rounded border-gray-300 text-[#087F83] focus:ring-[#087F83]"
                                />
                                <span>{Boolean(rawVal) ? "Yes" : "No"}</span>
                              </label>
                            ) : (
                              <input
                                type={
                                  field.fieldType === "number"
                                    ? "number"
                                    : field.fieldType === "date"
                                      ? "date"
                                      : "text"
                                }
                                value={strVal}
                                required={field.required}
                                min={field.validationRules?.min}
                                max={field.validationRules?.max}
                                placeholder={
                                  field.fieldType === "location"
                                    ? "e.g., Near City Hospital Gate 2"
                                    : field.helpText || `Enter ${field.fieldLabel.toLowerCase()}`
                                }
                                onChange={(e) =>
                                  setCustomFields((prev) => ({
                                    ...prev,
                                    [field.fieldName]: e.target.value,
                                  }))
                                }
                                className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-[#087F83]/30 focus:border-[#087F83]"
                              />
                            )}
                            {field.helpText && (
                              <p className="mt-1 text-[11px] text-gray-600">
                                {field.helpText}
                              </p>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {/* Keep Me Anonymous Option */}
              <div
                className={`rounded-2xl border p-4 transition-colors ${
                  keepAnonymous
                    ? "border-purple-300 bg-purple-50/70"
                    : "border-gray-200 bg-gray-50/70"
                }`}
              >
                <label className="flex items-start gap-3 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={keepAnonymous}
                    onChange={(e) => setKeepAnonymous(e.target.checked)}
                    className="mt-0.5 h-4 w-4 rounded border-gray-300 text-purple-700 focus:ring-purple-500"
                  />
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-semibold text-gray-900">
                        Keep Me Anonymous
                      </span>
                      {keepAnonymous && (
                        <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-purple-200/80 text-purple-900">
                          Anonymous Mode Enabled
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-gray-600 leading-relaxed">
                      Mask my name, email, and phone number so no officer, admin, superadmin, or audit log can view my personal details.
                    </p>
                  </div>
                </label>
              </div>

              {isSubmitting ? (
                <div className="pt-6 pb-2 border-t border-gray-100 flex flex-col items-center justify-center">
                  <VoiceLoader
                    size="lg"
                    label="Submitting report & routing to the responsible department..."
                  />
                </div>
              ) : (
                <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-between gap-2.5 sm:gap-4 pt-4 border-t border-gray-100">
                  <button
                    type="button"
                    onClick={() => setStage(4)}
                    className="btn-secondary px-5 py-2.5 text-sm w-full sm:w-auto"
                  >
                    <ArrowLeft className="w-4 h-4" />
                    <span>Back to Location</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleConfirmReport}
                    disabled={isSubmitting}
                    className="btn-primary px-7 py-3 text-sm sm:text-base w-full sm:w-auto"
                  >
                    Confirm &amp; Submit →
                  </button>
                </div>
              )}
            </section>
          )}

          {/* ====================================================== */}
          {/* STAGE 6: SUBMISSION SUCCESS                            */}
          {/* ====================================================== */}
          {stage === 6 && trackingRef && (
            <section className="card relative overflow-hidden p-5 sm:p-10 text-center space-y-6 animate-fade-slide">
              {/* Subtle warm ambient accent */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -top-24 left-1/2 -translate-x-1/2 w-80 h-44 rounded-full bg-brand-500/5 blur-3xl"
              />

              {/* Success Emblem with Animated Tick */}
              <div className="relative z-10 flex flex-col items-center">
                <div className="relative flex items-center justify-center">
                  <span
                    aria-hidden="true"
                    className="absolute inset-0 rounded-full bg-emerald-400/25 animate-tick-ring"
                  />
                  <div className="relative w-16 h-16 rounded-full bg-gradient-to-br from-emerald-50 to-emerald-100/90 text-emerald-600 flex items-center justify-center ring-8 ring-emerald-50/70 border border-emerald-200/80 shadow-sm animate-tick-pop">
                    <svg
                      viewBox="0 0 28 28"
                      fill="none"
                      className="w-8 h-8"
                      aria-hidden="true"
                    >
                      <path
                        d="M6.5 14.5L11.5 19.5L21.5 9"
                        stroke="currentColor"
                        strokeWidth="2.6"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        className="animate-tick-draw"
                      />
                    </svg>
                  </div>
                </div>

                {/* Subtle Voice-Wave Accent + Status Pill */}
                <div className="mt-4 inline-flex items-center gap-2.5">
                  <span className="hidden sm:inline-flex items-center gap-[2px] opacity-50" aria-hidden="true">
                    <span className="w-[2px] h-2 rounded-full bg-brand-400" />
                    <span className="w-[2px] h-3.5 rounded-full bg-brand-500" />
                    <span className="w-[2px] h-2.5 rounded-full bg-brand-400" />
                  </span>
                  <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-50/90 border border-emerald-200/80 text-[11px] font-medium text-emerald-700">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                    Logged &amp; Routed for Action
                  </span>
                  <span className="hidden sm:inline-flex items-center gap-[2px] opacity-50" aria-hidden="true">
                    <span className="w-[2px] h-2.5 rounded-full bg-brand-400" />
                    <span className="w-[2px] h-3.5 rounded-full bg-brand-500" />
                    <span className="w-[2px] h-2 rounded-full bg-brand-400" />
                  </span>
                </div>

                <h2 className="mt-3 text-2xl sm:text-3xl font-heading font-bold text-gray-900">
                  Report Submitted Successfully
                </h2>
                <p className="mt-1.5 text-sm text-gray-600 max-w-md mx-auto">
                  Thank you for speaking up. Your civic report is now queued with the{" "}
                  <span className="font-medium text-gray-800">
                    {getDepartmentForCategory(reportData?.categoryId || categoryKey)}
                  </span>
                  .
                </p>
              </div>

              {/* Editorial Dispatch Ticket */}
              <div className="relative z-10 max-w-lg mx-auto rounded-2xl bg-[#F8FAFC] border border-[#DCE3E1] shadow-sm">
                <div className="px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="text-left">
                    <p className="text-[10px] font-mono uppercase tracking-widest text-[#64748B]">
                      Tracking Reference
                    </p>
                    <p className="mt-0.5 text-xl sm:text-2xl font-mono font-bold text-[#0F172A] tracking-tight">
                      {trackingRef}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleCopyTrackingRef}
                    className="btn-secondary py-2 px-3.5 text-xs font-semibold bg-white shrink-0"
                  >
                    <Copy className="w-3.5 h-3.5 text-[#0F172A]" />
                    <span>{copiedRef ? "Copied!" : "Copy ID"}</span>
                  </button>
                </div>

                {/* Subtle Ticket Perforation with Side Notches + Mini Progress */}
                <div className="relative border-t border-dashed border-[#DCE3E1] bg-white rounded-b-2xl px-5 py-3 flex items-center justify-between text-[11px] text-[#475569]">
                  <span
                    aria-hidden="true"
                    className="absolute -left-2 -top-2 w-4 h-4 rounded-full bg-white border-r border-[#DCE3E1]"
                  />
                  <span
                    aria-hidden="true"
                    className="absolute -right-2 -top-2 w-4 h-4 rounded-full bg-white border-l border-[#DCE3E1]"
                  />
                  <span className="inline-flex items-center gap-1.5 font-medium text-[#059669]">
                    <Check className="w-3.5 h-3.5" />
                    Received
                  </span>
                  <span className="h-px flex-1 mx-2 bg-[#DCE3E1]" />
                  <span className="inline-flex items-center gap-1.5 font-medium text-[#0F172A]">
                    <span className="w-1.5 h-1.5 rounded-full bg-[#F97316]" />
                    Routed
                  </span>
                  <span className="h-px flex-1 mx-2 bg-[#E2E8F0]" />
                  <span className="text-[#94A3B8]">Target: 24–48h SLA</span>
                </div>
              </div>

              {reportData && (
                <div className="relative z-10 text-left bg-white/90 rounded-2xl p-4 sm:p-5 border border-gray-100 space-y-2.5 text-sm max-w-lg mx-auto">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 font-semibold text-gray-900">
                      <CategoryIcon category={categoryKey} className="w-4 h-4 text-brand-500" />
                      <span>{issueTitle}</span>
                    </span>
                    <span className={priorityMeta.badgeClass}>{priorityMeta.label}</span>
                  </div>
                  {(reportData.locationText || location?.address) && (
                    <p className="text-xs text-gray-500 flex items-center gap-1.5">
                      <MapPin className="w-3.5 h-3.5 text-brand-500 shrink-0" />
                      <span>{reportData.locationText || location?.address}</span>
                    </p>
                  )}
                  <p className="text-gray-700 text-xs sm:text-sm leading-relaxed">
                    {reportData.structuredDescription}
                  </p>
                  {photos.length > 0 && (
                    <div className="pt-2 flex flex-wrap gap-2">
                      {photos.map((url, idx) => (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          key={`${url}-${idx}`}
                          src={url}
                          alt={`Evidence ${idx + 1}`}
                          onClick={() => setLightboxUrl(url)}
                          className="w-20 h-16 object-cover rounded-lg border border-gray-200 cursor-zoom-in hover:opacity-90 transition-opacity"
                        />
                      ))}
                    </div>
                  )}
                </div>
              )}

              <div className="relative z-10 flex flex-wrap items-center justify-center gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setShowPrintReport(true)}
                  className="btn-secondary py-2.5 px-4 text-sm border-brand-200 text-brand-700 hover:bg-brand-50"
                >
                  <Printer className="w-4 h-4" />
                  <span>Print Report</span>
                </button>
                <Link href="/my-reports" className="btn-primary py-2.5 px-5 text-sm">
                  <span>My Reports</span>
                  <ArrowRight className="w-4 h-4" />
                </Link>
                <button
                  type="button"
                  onClick={handleResetAll}
                  className="btn-ghost py-2.5 px-4 text-sm"
                >
                  Report Another
                </button>
              </div>

              {showPrintReport && reportData && (
                <PrintableReportModal
                  onClose={() => setShowPrintReport(false)}
                  report={{
                    trackingRef,
                    category: reportData.category || "other",
                    subcategory: reportData.subcategory ?? null,
                    status: "RECEIVED",
                    severity: reportData.severity ?? 3,
                    locationText: reportData.locationText || location?.address || null,
                    durationText: reportData.durationText ?? null,
                    structuredDescription:
                      reportData.structuredDescription || originalTexts.join("\n"),
                    originalText: originalTexts.join("\n"),
                    emotionTags: reportData.emotionTags ?? [],
                    emotionIntensity: reportData.emotionIntensity ?? null,
                    urgencyReason: reportData.urgencyReason ?? null,
                    safetyRisk: reportData.safetyRisk ?? false,
                    abusiveLanguage: reportData.abusiveLanguage ?? false,
                    escalationFlag: reportData.escalationFlag ?? false,
                    photoUrls: photos,
                  }}
                />
              )}
            </section>
          )}
        </div>
      </main>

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
