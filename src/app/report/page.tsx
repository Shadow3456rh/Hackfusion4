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
} from "lucide-react";
import Header from "@/components/layout/Header";
import { CategoryIcon } from "@/components/ui/CategoryIcon";
import { VoiceLoader } from "@/components/ui/VoiceLoader";
import { CivicWatermark } from "@/components/ui/CivicWatermark";
import { PrintableReportModal } from "@/components/ui/PrintableReport";
import { useSpeechRecognition } from "@/lib/voice/useSpeechRecognition";
import {
  getCurrentUser,
  getCitizenPreferences,
  addMyReportRef,
} from "@/lib/auth/auth";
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
  const { distinctCategoryNames, getCategoryLabel } = useCatalog();
  const [stage, setStage] = useState<Stage>(1);

  const [initialInput, setInitialInput] = useState("");
  const [followUpInput, setFollowUpInput] = useState("");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [originalTexts, setOriginalTexts] = useState<string[]>([]);
  const [questionsAsked, setQuestionsAsked] = useState(0);

  const [reportData, setReportData] = useState<ReportData | null>(null);
  const [photos, setPhotos] = useState<string[]>([]);
  const [location, setLocation] = useState<LocationState | null>(null);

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
  const [statusError, setStatusError] = useState<string | null>(null);

  const [editDraft, setEditDraft] = useState({
    categoryId: "",
    category: "",
    subcategory: "",
    severity: 3,
    locationText: "",
    structuredDescription: "",
  });

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const chatEndRef = useRef<HTMLDivElement | null>(null);

  // Auth & preference initialization
  useEffect(() => {
    const u = getCurrentUser();
    if (!u) {
      router.replace("/login");
      return;
    }
    if (u.role === "admin") {
      router.replace("/dashboard");
      return;
    }
    getCitizenPreferences();
  }, [router]);

  const {
    transcript,
    interimTranscript,
    isListening,
    isSupported: isSpeechSupported,
    error: speechError,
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

  useEffect(() => {
    if (reportData && !isEditingPreview) {
      setEditDraft({
        categoryId: reportData.categoryId || "",
        category: reportData.category || distinctCategoryNames[0] || "Uncategorized",
        subcategory: reportData.subcategory || "",
        severity: reportData.severity ?? 3,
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
      const extractRes = await fetch("/api/extract", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          transcript: rawText,
          lat: location?.lat,
          lng: location?.lng,
        }),
      });

      const extractJson = await extractRes.json();
      if (!extractRes.ok || !extractJson.success) {
        throw new Error("Could not analyze your report. Please try again.");
      }

      const extracted: ReportData = extractJson.data;
      const activeTraceId: string | null = extractJson.meta?.traceId ?? null;
      setTraceId(activeTraceId);
      setExtractionModel(extractJson.meta?.model ?? null);
      setReportData(extracted);

      // Check if follow-up details are genuinely missing (with 9s timeout)
      try {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 9000);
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
        // Proceed smoothly to Location & Evidence if follow-up times out
      }

      setStage(4);
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : "Something went wrong.");
      setStage(1);
    } finally {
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
    setIsUploadingPhoto(true);
    try {
      const uploadedUrls: string[] = [];
      for (const file of Array.from(files)) {
        const formData = new FormData();
        formData.append("file", file);
        const res = await fetch("/api/upload", { method: "POST", body: formData });
        const json = await res.json();
        if (!res.ok || !json.success) throw new Error(json.error || "Upload failed");
        uploadedUrls.push(json.data.url);
      }
      setPhotos((prev) => [...prev, ...uploadedUrls]);
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : "Failed to upload photo.");
    } finally {
      setIsUploadingPhoto(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const handleSaveEdit = () => {
    setReportData((prev) => ({
      ...(prev || {}),
      categoryId: editDraft.categoryId || prev?.categoryId || null,
      category: editDraft.category,
      subcategory: editDraft.subcategory.trim() || null,
      severity: editDraft.severity,
      locationText: editDraft.locationText.trim() || null,
      structuredDescription: editDraft.structuredDescription.trim(),
    }));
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
    setStatusError(null);
    setIsSubmitting(true);

    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
      setIsSpeakingTTS(false);
    }

    const combinedOriginal =
      originalTexts.join("\n").trim() || reportData.structuredDescription || "Civic issue report";

    const payload = {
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
    };

    try {
      const res = await fetch("/api/report", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error("Failed to submit report. Please try again.");
      }

      addMyReportRef(json.data.trackingRef);
      setTrackingRef(json.data.trackingRef);
      setStage(6);
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : "Failed to submit report.");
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
    setCopiedRef(false);
    setIsEditingPreview(false);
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

  return (
    <div className="min-h-screen bg-cream-100 flex flex-col">
      <Header />

      <main className="relative flex-1 overflow-hidden">
        <CivicWatermark variant="report" />

        <div className="relative z-10 max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-10 space-y-6">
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
              <Link
                href="/chat"
                className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-brand-50 text-brand-700 border border-brand-200 hover:bg-brand-100 transition-colors"
              >
                <span>Open Chat Portal →</span>
              </Link>
            </div>

            {/* 6-Step Progress Bar */}
            <nav aria-label="Reporting progress" className="flex items-center gap-1.5 sm:gap-2 overflow-x-auto pb-1">
              {JOURNEY_STEPS.map((s) => {
                const isDone = stage > s.step;
                const isCurrent = stage === s.step;
                return (
                  <div key={s.step} className="flex items-center gap-1.5 shrink-0">
                    <span
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold transition-all ${
                        isCurrent
                          ? "bg-brand-500 text-white shadow-sm"
                          : isDone
                          ? "bg-brand-50 text-brand-700 border border-brand-200"
                          : "bg-white/70 text-gray-400 border border-gray-200"
                      }`}
                    >
                      {isDone ? (
                        <Check className="w-3 h-3" />
                      ) : (
                        <span>{s.step}</span>
                      )}
                      <span className="hidden sm:inline">{s.label}</span>
                    </span>
                  </div>
                );
              })}
            </nav>
          </div>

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
                  className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-orange-50 border border-orange-200 text-xs font-semibold text-brand-700 shrink-0"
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
              <div className="rounded-3xl bg-cream-100/80 border border-orange-100 p-6 sm:p-8 flex flex-col items-center text-center space-y-5">
                {/* Voice Language Selector Pill */}
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <span className="text-xs text-gray-500 font-medium">Mic Language:</span>
                  <select
                    value={speechLanguage}
                    onChange={(e) => setSpeechLanguage(e.target.value)}
                    className="text-xs font-semibold bg-white border border-orange-200 rounded-lg px-2.5 py-1 text-gray-800 focus:outline-none focus:ring-2 focus:ring-brand-500 shadow-sm cursor-pointer"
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
                  aria-label={isListening ? "Stop recording" : "Start voice recording"}
                  className={isListening ? "mic-button-active w-20 h-20" : "mic-button w-20 h-20"}
                >
                  {isListening ? (
                    <Square className="w-7 h-7 fill-current" />
                  ) : (
                    <Mic className="w-8 h-8" />
                  )}
                </button>

                <div className="space-y-2 max-w-md mx-auto">
                  <p className="text-sm font-semibold text-gray-900">
                    {isListening
                      ? `Listening now... Speak in ${detectedLanguage.nativeName}`
                      : isSpeechSupported
                      ? "Tap the microphone & speak in any Indian language"
                      : "Voice works best in Chrome or Edge — type or use keyboard mic below"}
                  </p>

                  {/* Real-time Language Detection Badge While Speaking */}
                  {isListening && (
                    <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-brand-100 border border-brand-300 text-xs font-semibold text-brand-900 animate-pulse">
                      <span className="w-2 h-2 rounded-full bg-red-500 animate-ping" />
                      <span>
                        Live Language: <strong>{detectedLanguage.name}</strong> ({detectedLanguage.nativeName})
                        {detectedLanguage.confidence && detectedLanguage.confidence > 0.5
                          ? ` · ${Math.round(detectedLanguage.confidence * 100)}% match`
                          : ""}
                      </span>
                    </div>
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
              </div>

              {/* Plain Textarea (Wispr Flow compatible, no autosubmit) */}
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
            </section>
          )}

          {/* ====================================================== */}
          {/* STAGE 3: COMPLETE MISSING DETAILS (CONVERSATIONAL)     */}
          {/* ====================================================== */}
          {stage === 3 && (
            <section className="card p-6 sm:p-8 space-y-6 animate-fade-slide">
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
              <div className="space-y-3 max-h-[300px] overflow-y-auto p-3 rounded-2xl bg-cream-50 border border-gray-100">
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
                    aria-label="Voice reply"
                    className={`px-4 py-3 rounded-xl border text-sm font-medium inline-flex items-center justify-center gap-2 shrink-0 ${
                      isListening
                        ? "bg-brand-500 text-white border-brand-500 animate-pulse"
                        : "bg-cream-100 text-gray-800 border-orange-200 hover:bg-cream-200"
                    }`}
                  >
                    <Mic className="w-4 h-4" />
                    <span>{isListening ? "Listening..." : "Speak Answer"}</span>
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
            <section className="card p-6 sm:p-8 space-y-6 animate-fade-slide">
              <div>
                <span className="text-xs font-mono uppercase tracking-widest text-brand-600 font-semibold">
                  Step 4 of 6 · Optional Context
                </span>
                <h2 className="mt-1 text-2xl sm:text-3xl font-heading font-bold text-gray-900">
                  Location &amp; Photo Evidence
                </h2>
                <p className="mt-1 text-sm text-gray-600">
                  Confirm where this happened or attach a photo. Both are optional—skip anytime.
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
                    className="btn-secondary py-2 px-4 text-xs font-semibold"
                  >
                    <MapPin className="w-3.5 h-3.5 text-brand-500" />
                    <span>{isLocating ? "Detecting GPS..." : "Use My GPS Location"}</span>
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
                      Photo Evidence (Optional)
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
                    className="btn-secondary py-2 px-4 text-xs font-semibold"
                  >
                    <Camera className="w-3.5 h-3.5 text-brand-500" />
                    <span>{isUploadingPhoto ? "Uploading..." : "Attach Photo"}</span>
                  </button>
                </div>

                {photos.length > 0 && (
                  <div className="flex flex-wrap gap-3">
                    {photos.map((url, idx) => (
                      <div key={`${url}-${idx}`} className="relative group">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={url}
                          alt={`Evidence ${idx + 1}`}
                          className="w-24 h-20 object-cover rounded-xl border border-gray-200"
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

              <div className="flex items-center justify-between pt-2">
                <button
                  type="button"
                  onClick={() => setStage(messages.length > 1 ? 3 : 1)}
                  className="btn-secondary px-5 py-2.5 text-sm"
                >
                  <ArrowLeft className="w-4 h-4" />
                  <span>Back</span>
                </button>
                <button
                  type="button"
                  onClick={() => setStage(5)}
                  className="btn-primary px-7 py-3 text-sm"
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
            <section className="card p-6 sm:p-8 space-y-6 animate-fade-slide">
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
                  {detectedLanguage.code !== "auto" && (
                    <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-orange-50 border border-orange-200 text-xs font-semibold text-brand-700">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                      Detected: {detectedLanguage.name}
                      {detectedLanguage.nativeName !== detectedLanguage.name
                        ? ` (${detectedLanguage.nativeName})`
                        : ""}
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
                        <span>Stop Audio</span>
                      </>
                    ) : (
                      <>
                        <Volume2 className="w-3.5 h-3.5 text-brand-500" />
                        <span>Read Aloud</span>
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
                        onChange={(e) =>
                          setEditDraft((d) => ({ ...d, category: e.target.value }))
                        }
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
                        Priority ({editDraft.severity}/5)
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
                  </div>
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
                  {/* Title & Badges */}
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <h3 className="text-xl font-bold text-gray-900 flex items-center gap-2">
                      <CategoryIcon category={categoryKey} className="w-5 h-5 text-brand-500" />
                      <span>{issueTitle}</span>
                    </h3>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={`${priorityMeta.badgeClass} inline-flex items-center gap-1`}>
                        <ArrowUp className="w-3 h-3" />
                        {priorityMeta.label}
                      </span>
                      {reportData.safetyRisk && (
                        <span className="badge bg-red-50 text-red-700 border border-red-200 inline-flex items-center gap-1">
                          <AlertTriangle className="w-3.5 h-3.5" />
                          Safety Risk (AI-generated, unverified)
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Side-by-Side Original Voice vs Authority Version */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="rounded-2xl bg-cream-100 border border-orange-100 p-4 space-y-2">
                      <span className="text-[10px] font-mono uppercase tracking-wider text-brand-700 font-semibold">
                        Your Original Voice (Preserved)
                      </span>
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
                        <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200">
                          AI-generated, unverified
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

                  {/* Location & Photos */}
                  <div className="flex items-center gap-2 text-sm text-gray-700 bg-cream-50 rounded-xl px-4 py-2.5 border border-gray-100">
                    <MapPin className="w-4 h-4 text-brand-500 shrink-0" />
                    <span>
                      {reportData.locationText || location?.address || "Location not specified"}
                    </span>
                  </div>

                  {photos.length > 0 && (
                    <div className="flex flex-wrap gap-3">
                      {photos.map((url, idx) => (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          key={`${url}-${idx}`}
                          src={url}
                          alt={`Evidence ${idx + 1}`}
                          className="w-28 h-24 object-cover rounded-xl border border-gray-200"
                        />
                      ))}
                    </div>
                  )}
                </div>
              )}

              <div className="flex items-center justify-between pt-4 border-t border-gray-100">
                <button
                  type="button"
                  onClick={() => setStage(4)}
                  className="btn-secondary px-5 py-2.5 text-sm"
                >
                  <ArrowLeft className="w-4 h-4" />
                  <span>Back to Location</span>
                </button>
                <button
                  type="button"
                  onClick={handleConfirmReport}
                  disabled={isSubmitting}
                  className="btn-primary px-7 py-3 text-sm sm:text-base"
                >
                  {isSubmitting ? "Submitting Report..." : "Confirm & Submit →"}
                </button>
              </div>
            </section>
          )}

          {/* ====================================================== */}
          {/* STAGE 6: SUBMISSION SUCCESS                            */}
          {/* ====================================================== */}
          {stage === 6 && trackingRef && (
            <section className="card p-8 sm:p-10 text-center space-y-6 animate-fade-slide">
              <div className="w-16 h-16 mx-auto rounded-full bg-emerald-100 text-emerald-600 flex items-center justify-center">
                <Check className="w-8 h-8 stroke-[2.5]" />
              </div>

              <div>
                <h2 className="text-2xl sm:text-3xl font-heading font-bold text-gray-900">
                  Report Submitted Successfully
                </h2>
                <p className="mt-1.5 text-sm text-gray-600">
                  Your voice has been logged and routed for action.
                </p>
              </div>

              <div className="bg-cream-200 border border-brand-200 rounded-2xl p-5 max-w-md mx-auto">
                <p className="text-[11px] font-mono uppercase tracking-wider text-gray-500">
                  Tracking Reference
                </p>
                <div className="mt-2 flex items-center justify-center gap-3">
                  <span className="text-xl sm:text-2xl font-mono font-bold text-brand-700">
                    {trackingRef}
                  </span>
                  <button
                    type="button"
                    onClick={handleCopyTrackingRef}
                    className="btn-secondary py-1.5 px-3 text-xs"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    <span>{copiedRef ? "Copied!" : "Copy"}</span>
                  </button>
                </div>
              </div>

              {reportData && (
                <div className="text-left bg-cream-50 rounded-2xl p-4 border border-gray-100 space-y-2 text-sm max-w-xl mx-auto">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 font-semibold text-gray-900">
                      <CategoryIcon category={categoryKey} className="w-4 h-4 text-brand-500" />
                      <span>{issueTitle}</span>
                    </span>
                    <span className={priorityMeta.badgeClass}>{priorityMeta.label}</span>
                  </div>
                  <p className="text-gray-700 text-xs sm:text-sm">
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
                          className="w-24 h-20 object-cover rounded-lg border border-gray-200"
                        />
                      ))}
                    </div>
                  )}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setShowPrintReport(true)}
                  className="btn-secondary py-2.5 px-4 text-sm border-brand-200 text-brand-700 hover:bg-brand-50"
                >
                  <Printer className="w-4 h-4" />
                  <span>Print Report</span>
                </button>
                <Link
                  href={`/track?ref=${encodeURIComponent(trackingRef)}`}
                  className="btn-primary py-2.5 px-5 text-sm"
                >
                  <span>Track Report</span>
                  <ArrowRight className="w-4 h-4" />
                </Link>
                <Link href="/my-reports" className="btn-secondary py-2.5 px-4 text-sm">
                  My Reports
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
    </div>
  );
}
