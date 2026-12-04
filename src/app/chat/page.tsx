"use client";

import React, { useEffect, useRef, useState, FormEvent } from "react";
import Link from "next/link";
import {
  Mic,
  MicOff,
  Send,
  MapPin,
  CheckCircle2,
  RotateCcw,
  Sparkles,
  Search,
  FilePlus2,
  ShieldAlert,
  ArrowRight,
  Lock,
} from "lucide-react";
import Header from "@/components/layout/Header";
import { ResolutionFeedbackBar } from "@/components/ui/ResolutionFeedbackBar";
import { useSpeechRecognition } from "@/lib/voice/useSpeechRecognition";
import { useCatalog } from "@/lib/hooks/useCatalog";
import { addMyReportRef, getCurrentUser } from "@/lib/auth/auth";

type ChatMode = "auto" | "submit" | "track";

interface ExtractedDraft {
  language?: string;
  categoryId?: string | null;
  category: string;
  subcategory?: string | null;
  confidence?: number;
  locationText?: string | null;
  durationText?: string | null;
  severity?: number;
  urgencyReason?: string | null;
  safetyRisk?: boolean;
  needsManualReview?: boolean;
  sentiment?: string | null;
  emotionTags?: string[];
  emotionIntensity?: "low" | "medium" | "high" | null;
  abusiveLanguage?: boolean;
  escalationFlag?: boolean;
  toneRewriteNote?: string | null;
  summary?: string | null;
  structuredDescription: string;
  structuredDescriptionHi?: string | null;
  structuredDescriptionMr?: string | null;
  citizenVoiceSummary?: string | null;
  translatedText?: string | null;
}

interface TrackCardData {
  id?: string;
  trackingRef: string;
  status: string;
  category: string;
  locationText: string | null;
  structuredDescription: string;
  disputeCount?: number;
  sensitive?: boolean;
}

interface ChatMessageItem {
  id: string;
  role: "citizen" | "assistant";
  text: string;
  timestamp: string;
  trackCard?: TrackCardData;
  matches?: Array<{
    trackingRef: string;
    category: string;
    locationText: string | null;
    status: string;
  }>;
  receipt?: {
    trackingRef: string;
    policyDecision: string;
    policyReason: string;
    identityHidden: boolean;
  };
}

const LANGUAGE_OPTIONS = [
  { code: "mr-IN", label: "मराठी (Marathi)", short: "MR" },
  { code: "hi-IN", label: "हिन्दी (Hindi)", short: "HI" },
  { code: "en-IN", label: "English (India)", short: "EN" },
  { code: "auto", label: "Auto Detect", short: "AUTO" },
] as const;

const TRACKING_REGEX = /CL-\d{4}-[A-Z]{3}-\d{5}/i;

const QUICK_PROMPTS: Record<string, Array<{ label: string; text: string; mode: ChatMode }>> = {
  "mr-IN": [
    {
      label: "मराठी तक्रार (पाणी)",
      text: "आमच्या भागात गेल्या तीन दिवसांपासून पाणी पुरवठा बंद आहे, किनवट रोड.",
      mode: "submit",
    },
    {
      label: "मराठी तक्रार (पथदिवे)",
      text: "नांदेड मुख्य रस्त्यावर पथदिवे बंद आहेत आणि रात्री अपघाताचा धोका आहे.",
      mode: "submit",
    },
    {
      label: "तक्रार स्थिती तपासा",
      text: "माझ्या तक्रारीची सद्यस्थिती सांगा",
      mode: "track",
    },
  ],
  "hi-IN": [
    {
      label: "हिन्दी शिकायत (सड़क/पानी)",
      text: "हमारे इलाके में पिछले 4 दिनों से पीने के पानी की सप्लाई बंद है।",
      mode: "submit",
    },
    {
      label: "स्थिति जांचें",
      text: "मेरी शिकायत का स्टेटस बताएं",
      mode: "track",
    },
  ],
  "en-IN": [
    {
      label: "Report Civic Issue",
      text: "Water pipeline leaking near Hingna bus stop for 2 days, water wasting onto road.",
      mode: "submit",
    },
    {
      label: "Track Status",
      text: "Check status of my recent complaint",
      mode: "track",
    },
  ],
  auto: [
    {
      label: "मराठी आवाज उदाहरण",
      text: "अर्धपूर परिसरात कचरा गाडी आठवडाभरापासून आलेली नाही.",
      mode: "submit",
    },
    {
      label: "Track Grievance",
      text: "What is the status of my recent report?",
      mode: "track",
    },
  ],
};

function looksLikeTrackIntent(text: string): boolean {
  if (TRACKING_REGEX.test(text)) return true;
  const lower = text.toLowerCase();
  const trackKeywords = [
    "track",
    "status",
    "update",
    "what happened",
    "stithi",
    "स्थिती",
    "सद्यस्थिती",
    "स्टेटस",
    "स्थिति",
    "तपासा",
    "जांचें",
  ];
  return trackKeywords.some((kw) => lower.includes(kw));
}

export default function ChatPortalPage() {
  const { categories, getCategoryLabel } = useCatalog();
  const [mode, setMode] = useState<ChatMode>("auto");
  const [inputText, setInputText] = useState("");
  const [messages, setMessages] = useState<ChatMessageItem[]>([
    {
      id: "welcome",
      role: "assistant",
      text: "नमस्कार / नमस्ते / Welcome to Civitas Lens Chat. Speak in मराठी, हिन्दी, or English to file a new grievance or track an existing one.",
      timestamp: new Date().toLocaleTimeString([], {
        hour: "2-digit",
        minute: "2-digit",
      }),
    },
  ]);

  const [originalTexts, setOriginalTexts] = useState<string[]>([]);
  const [draft, setDraft] = useState<ExtractedDraft | null>(null);
  const [traceId, setTraceId] = useState<string | null>(null);
  const [extractionModel, setExtractionModel] = useState<string | null>(null);
  const [questionsAsked, setQuestionsAsked] = useState(0);
  const [awaitingFollowUp, setAwaitingFollowUp] = useState(false);
  const [awaitingConfirmation, setAwaitingConfirmation] = useState(false);
  const [location, setLocation] = useState<{
    lat: number;
    lng: number;
    address: string | null;
  } | null>(null);
  const [locating, setLocating] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const chatEndRef = useRef<HTMLDivElement | null>(null);

  const {
    transcript,
    interimTranscript,
    isListening,
    isSupported: speechSupported,
    error: speechError,
    selectedLanguage,
    setSelectedLanguage,
    startListening,
    stopListening,
    resetTranscript,
  } = useSpeechRecognition({
    language: "mr-IN",
    continuous: false,
    autoAdapt: true,
  });

  useEffect(() => {
    if (transcript) {
      setInputText(transcript);
    }
  }, [transcript]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, awaitingConfirmation, processing]);

  const combinedInput = `${inputText}${interimTranscript ? ` ${interimTranscript}` : ""}`.trim();

  function appendMessage(msg: Omit<ChatMessageItem, "id" | "timestamp">) {
    setMessages((prev) => [
      ...prev,
      {
        ...msg,
        id: `m-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        timestamp: new Date().toLocaleTimeString([], {
          hour: "2-digit",
          minute: "2-digit",
        }),
      },
    ]);
  }

  function handlePinLocation() {
    if (!navigator.geolocation) {
      setErrorMsg("Geolocation is not supported in this browser.");
      return;
    }
    setLocating(true);
    setErrorMsg(null);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const lat = pos.coords.latitude;
        const lng = pos.coords.longitude;
        let address: string | null = null;
        try {
          const geoRes = await fetch(`/api/geocode?lat=${lat}&lng=${lng}`);
          const geoJson = await geoRes.json();
          if (geoRes.ok && geoJson.success) {
            address = geoJson.data?.address ?? null;
          }
        } catch {
          // Optional reverse geocode
        }
        setLocation({ lat, lng, address });
        setLocating(false);
        appendMessage({
          role: "assistant",
          text: address
            ? `Location pinned: ${address}`
            : `GPS coordinates pinned (${lat.toFixed(4)}, ${lng.toFixed(4)}).`,
        });
      },
      () => {
        setLocating(false);
        setErrorMsg("Could not read GPS location. You can type your area instead.");
      },
      { timeout: 8000 }
    );
  }

  async function runTrackQuery(text: string) {
    setProcessing(true);
    setErrorMsg(null);
    try {
      const res = await fetch("/api/status", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query: text }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || "Status lookup failed.");
      }

      if (json.data?.multipleMatches && Array.isArray(json.data.matches)) {
        appendMessage({
          role: "assistant",
          text: json.data.message || "Multiple matching reports found:",
          matches: json.data.matches,
        });
        return;
      }

      if (json.data?.found && json.data.report) {
        appendMessage({
          role: "assistant",
          text: json.data.response || `Status for ${json.data.report.trackingRef}:`,
          trackCard: json.data.report,
        });
      } else {
        appendMessage({
          role: "assistant",
          text:
            json.data?.response ||
            "No matching report was found. Share your CL-2026-... tracking ID or switch to Report Issue mode.",
        });
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to track status.");
    } finally {
      setProcessing(false);
    }
  }

  async function runSubmitTurn(text: string) {
    setProcessing(true);
    setErrorMsg(null);

    try {
      if (!draft || !awaitingFollowUp) {
        setOriginalTexts([text]);
        const extractRes = await fetch("/api/extract", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            transcript: text,
            lat: location?.lat,
            lng: location?.lng,
          }),
        });
        const extractJson = await extractRes.json();
        if (!extractRes.ok || !extractJson.success) {
          throw new Error(extractJson.error || "Could not analyze grievance.");
        }

        const extracted: ExtractedDraft = extractJson.data;
        const activeTraceId: string | null = extractJson.meta?.traceId ?? null;
        setTraceId(activeTraceId);
        setExtractionModel(extractJson.meta?.model ?? null);
        setDraft(extracted);

        // Follow-up check using the exact /api/followup endpoint
        const followupRes = await fetch("/api/followup", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            currentReport: extracted,
            conversationHistory: [{ role: "citizen", text }],
            questionsAsked: 0,
            traceId: activeTraceId,
          }),
        });
        const followupJson = await followupRes.json();

        if (followupRes.ok && followupJson.success && followupJson.data) {
          const updated: ExtractedDraft = {
            ...extracted,
            ...(followupJson.data.updatedReport || {}),
          };
          setDraft(updated);

          if (!followupJson.data.isComplete && followupJson.data.question) {
            setQuestionsAsked(1);
            setAwaitingFollowUp(true);
            setAwaitingConfirmation(false);
            appendMessage({
              role: "assistant",
              text: followupJson.data.question,
            });
            return;
          }
        }

        setAwaitingFollowUp(false);
        setAwaitingConfirmation(true);
        appendMessage({
          role: "assistant",
          text:
            extracted.language === "mr"
              ? "तुमची तक्रार विश्लेषित केली आहे. कृपया खालील तपशील तपासून 'Confirm & Submit' वर क्लिक करा."
              : extracted.language === "hi"
                ? "आपकी शिकायत का विवरण तैयार है। कृपया नीचे पुष्टि करके सबमिट करें।"
                : "Your grievance details are ready below. Please review and confirm submission.",
        });
        return;
      }

      // Follow-up answer turn
      const nextOriginals = [...originalTexts, text];
      setOriginalTexts(nextOriginals);

      const history = [
        ...messages.map((m) => ({
          role: m.role === "citizen" ? ("citizen" as const) : ("assistant" as const),
          text: m.text,
        })),
        { role: "citizen" as const, text },
      ];

      const followupRes = await fetch("/api/followup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          currentReport: draft,
          conversationHistory: history,
          questionsAsked,
          traceId,
        }),
      });
      const followupJson = await followupRes.json();
      if (followupRes.ok && followupJson.success && followupJson.data) {
        const updated: ExtractedDraft = {
          ...draft,
          ...(followupJson.data.updatedReport || {}),
        };
        setDraft(updated);

        if (
          !followupJson.data.isComplete &&
          followupJson.data.question &&
          questionsAsked < 2
        ) {
          setQuestionsAsked((q) => q + 1);
          appendMessage({
            role: "assistant",
            text: followupJson.data.question,
          });
          return;
        }
      }

      setAwaitingFollowUp(false);
      setAwaitingConfirmation(true);
      appendMessage({
        role: "assistant",
        text: "Thank you! Please confirm the extracted summary below to submit your grievance.",
      });
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to process message."
      );
    } finally {
      setProcessing(false);
    }
  }

  async function handleSend(e?: FormEvent, forcedText?: string, forcedMode?: ChatMode) {
    e?.preventDefault();
    const text = (forcedText ?? combinedInput).trim();
    if (!text || processing || submitting) return;

    if (isListening) stopListening();
    resetTranscript();
    setInputText("");
    setErrorMsg(null);

    appendMessage({ role: "citizen", text });

    const effectiveMode =
      forcedMode ??
      (awaitingFollowUp
        ? "submit"
        : mode === "track" || (mode === "auto" && looksLikeTrackIntent(text))
          ? "track"
          : "submit");

    if (effectiveMode === "track") {
      await runTrackQuery(text);
    } else {
      await runSubmitTurn(text);
    }
  }

  async function handleConfirmSubmit() {
    if (!draft || submitting) return;
    setSubmitting(true);
    setErrorMsg(null);

    try {
      const currentUser = getCurrentUser();
      const matchedCatalog = categories.find(
        (c) => c.category_id === draft.categoryId || c.category === draft.category
      );

      const res = await fetch("/api/report", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          originalText: originalTexts.join("\n\n") || draft.structuredDescription,
          originalLanguage: draft.language || "en",
          translatedText: draft.translatedText ?? null,
          categoryId: draft.categoryId ?? matchedCatalog?.category_id ?? null,
          category: draft.category || matchedCatalog?.category || "Uncategorized",
          subcategory: draft.subcategory ?? matchedCatalog?.subcategory ?? null,
          confidence: draft.confidence ?? 0.8,
          model: extractionModel ?? "gemini-chat-portal",
          traceId,
          summary: draft.summary ?? null,
          structuredDescription: draft.structuredDescription,
          structuredDescriptionHi: draft.structuredDescriptionHi ?? null,
          structuredDescriptionMr: draft.structuredDescriptionMr ?? null,
          citizenVoiceSummary:
            draft.citizenVoiceSummary || originalTexts.join(" "),
          locationText: draft.locationText || location?.address || null,
          lat: location?.lat ?? null,
          lng: location?.lng ?? null,
          address: location?.address ?? null,
          durationText: draft.durationText ?? null,
          severity: draft.severity ?? 3,
          urgencyReason: draft.urgencyReason ?? null,
          sentiment: draft.sentiment ?? null,
          emotionTags: draft.emotionTags ?? [],
          emotionIntensity: draft.emotionIntensity ?? null,
          abusiveLanguage: draft.abusiveLanguage ?? false,
          escalationFlag: draft.escalationFlag ?? false,
          toneRewriteNote: draft.toneRewriteNote ?? null,
          safetyRisk: draft.safetyRisk ?? false,
          needsManualReview: draft.needsManualReview ?? false,
          photoUrls: [],
          citizenIdentity: currentUser
            ? {
                name: currentUser.name,
                phone: null,
                email: currentUser.email,
              }
            : undefined,
        }),
      });

      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || "Failed to submit report.");
      }

      addMyReportRef(json.data.trackingRef);
      setAwaitingConfirmation(false);
      setAwaitingFollowUp(false);
      setDraft(null);
      setOriginalTexts([]);
      setQuestionsAsked(0);

      appendMessage({
        role: "assistant",
        text: `Report submitted through the verified pipeline! Tracking Reference: ${json.data.trackingRef}`,
        receipt: {
          trackingRef: json.data.trackingRef,
          policyDecision: json.data.policyDecision,
          policyReason: json.data.policyReason,
          identityHidden: Boolean(json.data.identityHidden),
        },
      });
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Could not submit grievance."
      );
    } finally {
      setSubmitting(false);
    }
  }

  function handleResetConversation() {
    if (isListening) stopListening();
    resetTranscript();
    setDraft(null);
    setOriginalTexts([]);
    setTraceId(null);
    setAwaitingFollowUp(false);
    setAwaitingConfirmation(false);
    setQuestionsAsked(0);
    setErrorMsg(null);
  }

  const activeCategoryMeta = draft
    ? categories.find(
        (c) => c.category_id === draft.categoryId || c.category === draft.category
      )
    : undefined;

  const quickChips = QUICK_PROMPTS[selectedLanguage] || QUICK_PROMPTS.auto;

  return (
    <div className="min-h-screen bg-cream-100 flex flex-col">
      <Header />

      <main className="flex-1 max-w-4xl w-full mx-auto px-4 sm:px-6 py-6 sm:py-8 flex flex-col gap-4">
        {/* Top Bar: Title, Mode Toggle, Language Selector & Wizard Link */}
        <div className="bg-white rounded-2xl shadow-card border border-gray-100 p-4 sm:p-5 flex flex-col gap-4">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <h1 className="font-heading text-2xl font-bold text-gray-900">
                  Citizen Grievance Chat Portal
                </h1>
                <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-brand-50 text-brand-700 border border-brand-200">
                  Submit &amp; Track
                </span>
              </div>
              <p className="text-xs text-gray-600 mt-0.5">
                Voice &amp; chat interface in Marathi, Hindi, and English backed by the
                same extraction, policy &amp; tracking pipeline.
              </p>
            </div>

            <Link
              href="/report"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-gray-200 bg-cream-50 hover:bg-cream-200 text-xs font-semibold text-gray-800 self-start"
            >
              <span>6-Step Wizard</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-gray-100">
            {/* Intent Mode */}
            <div className="flex items-center gap-1.5">
              {(
                [
                  { id: "auto", label: "Auto Detect", icon: Sparkles },
                  { id: "submit", label: "Report Issue", icon: FilePlus2 },
                  { id: "track", label: "Track Status", icon: Search },
                ] as const
              ).map((m) => {
                const Icon = m.icon;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setMode(m.id)}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition-colors ${
                      mode === m.id
                        ? "bg-brand-500 text-white"
                        : "bg-cream-100 text-gray-700 hover:bg-cream-200"
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    <span>{m.label}</span>
                  </button>
                );
              })}
            </div>

            {/* Speech Recognition Language Selector */}
            <div className="flex items-center gap-2">
              <label
                htmlFor="chat-voice-lang"
                className="text-[11px] font-semibold text-gray-600"
              >
                Voice Language:
              </label>
              <select
                id="chat-voice-lang"
                value={selectedLanguage}
                onChange={(e) => setSelectedLanguage(e.target.value)}
                className="px-3 py-1.5 rounded-xl border border-gray-200 bg-cream-50 text-xs font-semibold text-gray-800 focus:outline-none focus:ring-2 focus:ring-brand-500"
              >
                {LANGUAGE_OPTIONS.map((opt) => (
                  <option key={opt.code} value={opt.code}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Quick Prompt Chips */}
          <div className="flex flex-wrap gap-2">
            {quickChips.map((chip) => (
              <button
                key={chip.label}
                type="button"
                onClick={() => void handleSend(undefined, chip.text, chip.mode)}
                className="text-[11px] px-3 py-1.5 rounded-full bg-cream-100 hover:bg-brand-50 text-gray-700 hover:text-brand-700 border border-gray-200 transition-colors"
              >
                {chip.label}
              </button>
            ))}
          </div>
        </div>

        {/* Chat Stream */}
        <div className="flex-1 bg-white rounded-2xl shadow-card border border-gray-100 p-4 sm:p-6 flex flex-col gap-4 min-h-[380px] max-h-[60vh] overflow-y-auto">
          {messages.map((msg) => (
            <div
              key={msg.id}
              className={`flex flex-col ${
                msg.role === "citizen" ? "items-end" : "items-start"
              } gap-2`}
            >
              <div
                className={`max-w-[85%] rounded-2xl px-4 py-3 text-sm leading-relaxed ${
                  msg.role === "citizen"
                    ? "bg-brand-500 text-white rounded-br-sm"
                    : "bg-cream-100 text-gray-900 border border-cream-300 rounded-bl-sm"
                }`}
              >
                <p>{msg.text}</p>
                <span
                  className={`block text-[10px] mt-1 ${
                    msg.role === "citizen" ? "text-white/80" : "text-gray-400"
                  }`}
                >
                  {msg.timestamp}
                </span>
              </div>

              {/* Multiple matches disambiguation */}
              {msg.matches && msg.matches.length > 0 && (
                <div className="flex flex-wrap gap-2 max-w-[90%]">
                  {msg.matches.map((m) => (
                    <button
                      key={m.trackingRef}
                      type="button"
                      onClick={() =>
                        void handleSend(undefined, m.trackingRef, "track")
                      }
                      className="px-3 py-1.5 rounded-xl border border-brand-200 bg-brand-50 hover:bg-brand-100 text-xs font-semibold text-brand-800"
                    >
                      {m.trackingRef} • {m.category} ({m.status})
                    </button>
                  ))}
                </div>
              )}

              {/* Inline Track Status Card + Confirm/Dispute */}
              {msg.trackCard && (
                <div className="w-full max-w-xl rounded-2xl border border-gray-200 bg-cream-50 p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono text-xs font-bold px-2.5 py-1 rounded-lg bg-white border border-gray-200 text-gray-900">
                      {msg.trackCard.trackingRef}
                    </span>
                    <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-brand-50 text-brand-700 border border-brand-200">
                      {msg.trackCard.status}
                    </span>
                  </div>
                  <p className="text-xs font-semibold text-gray-800">
                    {getCategoryLabel(msg.trackCard.category)}
                    {msg.trackCard.locationText
                      ? ` • ${msg.trackCard.locationText}`
                      : ""}
                  </p>
                  <p className="text-xs text-gray-700">
                    {msg.trackCard.structuredDescription}
                  </p>
                  <ResolutionFeedbackBar
                    reportIdOrRef={msg.trackCard.id || msg.trackCard.trackingRef}
                    status={msg.trackCard.status}
                    disputeCount={msg.trackCard.disputeCount ?? 0}
                    sensitive={Boolean(msg.trackCard.sensitive)}
                    compact
                    onUpdated={(res) => {
                      setMessages((prev) =>
                        prev.map((m) =>
                          m.id === msg.id && m.trackCard
                            ? {
                                ...m,
                                trackCard: {
                                  ...m.trackCard,
                                  status: res.status,
                                  disputeCount:
                                    res.disputeCount ?? m.trackCard.disputeCount,
                                },
                              }
                            : m
                        )
                      );
                    }}
                  />
                  <Link
                    href={`/track?ref=${encodeURIComponent(msg.trackCard.trackingRef)}`}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-brand-600 hover:text-brand-700"
                  >
                    Open full timeline on /track <ArrowRight className="w-3 h-3" />
                  </Link>
                </div>
              )}

              {/* Submission Receipt */}
              {msg.receipt && (
                <div className="w-full max-w-xl rounded-2xl border border-emerald-200 bg-emerald-50 p-4 space-y-2 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 font-bold text-emerald-900">
                      <CheckCircle2 className="w-4 h-4" />
                      Submitted Successfully
                    </span>
                    <span className="font-mono font-bold px-2.5 py-1 rounded-lg bg-white border border-emerald-200 text-emerald-900">
                      {msg.receipt.trackingRef}
                    </span>
                  </div>
                  <p className="text-emerald-800">
                    Policy Outcome: <strong>{msg.receipt.policyDecision}</strong> (
                    {msg.receipt.policyReason})
                    {msg.receipt.identityHidden
                      ? " • Identity-hiding active (contact details masked)."
                      : ""}
                  </p>
                  <Link
                    href={`/track?ref=${encodeURIComponent(msg.receipt.trackingRef)}`}
                    className="inline-flex items-center gap-1 font-semibold text-emerald-800 underline"
                  >
                    Track Live Status <ArrowRight className="w-3 h-3" />
                  </Link>
                </div>
              )}
            </div>
          ))}

          {/* Citizen Confirmation Gate inside Chat */}
          {awaitingConfirmation && draft && (
            <div className="rounded-2xl border-2 border-brand-300 bg-cream-50 p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-brand-700">
                  <ShieldAlert className="w-4 h-4" />
                  Citizen Confirmation Gate
                </span>
                <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200">
                  AI-generated, unverified
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                <div className="bg-white rounded-xl p-3 border border-gray-200">
                  <span className="text-[10px] uppercase text-gray-500 font-semibold">
                    Category
                  </span>
                  <p className="font-semibold text-gray-900 mt-0.5">
                    {getCategoryLabel(draft.category)}
                    {draft.subcategory ? ` — ${draft.subcategory}` : ""}
                  </p>
                </div>
                <div className="bg-white rounded-xl p-3 border border-gray-200">
                  <span className="text-[10px] uppercase text-gray-500 font-semibold">
                    Location &amp; Severity
                  </span>
                  <p className="font-semibold text-gray-900 mt-0.5">
                    {draft.locationText || location?.address || "Not pinned"} •{" "}
                    Severity {draft.severity ?? 3}/5
                  </p>
                </div>
              </div>

              <div className="bg-white rounded-xl p-3 border border-gray-200 text-xs text-gray-800">
                <span className="block text-[10px] uppercase text-gray-500 font-semibold mb-1">
                  Structured Summary
                </span>
                {draft.structuredDescription}
              </div>

              {activeCategoryMeta?.identity_hiding && (
                <div className="flex items-center gap-2 text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2">
                  <Lock className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    Identity-hiding category: your name, phone, and email will be
                    masked in officer queues, notifications, and webhooks.
                  </span>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={handleConfirmSubmit}
                  className="btn-primary px-5 py-2.5 text-xs inline-flex items-center gap-1.5"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>
                    {submitting ? "Submitting Pipeline..." : "Confirm & Submit Report"}
                  </span>
                </button>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={handleResetConversation}
                  className="px-4 py-2.5 rounded-xl border border-gray-300 bg-white hover:bg-gray-50 text-xs font-semibold text-gray-700 inline-flex items-center gap-1.5"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Cancel / Start Over</span>
                </button>
              </div>
            </div>
          )}

          {processing && (
            <div className="text-xs text-gray-500 italic">
              Analyzing your message...
            </div>
          )}
          <div ref={chatEndRef} />
        </div>

        {/* Error / Speech Notice */}
        {(errorMsg || speechError) && (
          <div className="px-4 py-2.5 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700">
            {errorMsg || speechError}
          </div>
        )}

        {/* Composer with Voice Input & GPS Pin */}
        <form
          onSubmit={(e) => void handleSend(e)}
          className="bg-white rounded-2xl shadow-card border border-gray-200 p-3 flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5"
        >
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={!speechSupported || processing || submitting}
              onClick={() => {
                if (isListening) {
                  stopListening();
                } else {
                  resetTranscript();
                  startListening();
                }
              }}
              title={
                speechSupported
                  ? "Speak your grievance or tracking query"
                  : "Speech recognition unavailable in this browser"
              }
              className={`p-3 rounded-xl border transition-colors ${
                isListening
                  ? "bg-red-600 text-white border-red-600 animate-pulse"
                  : "bg-cream-100 hover:bg-brand-50 text-gray-800 border-gray-200 disabled:opacity-50"
              }`}
              aria-label={isListening ? "Stop voice input" : "Start voice input"}
            >
              {isListening ? (
                <MicOff className="w-4 h-4" />
              ) : (
                <Mic className="w-4 h-4" />
              )}
            </button>

            <button
              type="button"
              onClick={handlePinLocation}
              disabled={locating}
              className={`p-3 rounded-xl border transition-colors ${
                location
                  ? "bg-emerald-50 border-emerald-300 text-emerald-700"
                  : "bg-cream-100 hover:bg-cream-200 border-gray-200 text-gray-700"
              }`}
              title="Pin GPS coordinates"
              aria-label="Pin GPS coordinates"
            >
              <MapPin className="w-4 h-4" />
            </button>
          </div>

          <input
            type="text"
            value={combinedInput}
            onChange={(e) => setInputText(e.target.value)}
            placeholder={
              awaitingFollowUp
                ? "Reply to follow-up question..."
                : selectedLanguage === "mr-IN"
                  ? "मराठीत बोला किंवा तक्रार / ट्रॅकिंग आयडी टाइप करा..."
                  : selectedLanguage === "hi-IN"
                    ? "हिन्दी में बोलें या शिकायत / ट्रैकिंग नंबर लिखें..."
                    : "Type or speak a complaint, or enter CL-2026-... to track..."
            }
            className="flex-1 px-3.5 py-2.5 rounded-xl bg-cream-50 border border-gray-200 text-sm text-gray-900 placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-brand-500"
          />

          <button
            type="submit"
            disabled={!combinedInput || processing || submitting}
            className="btn-primary px-5 py-2.5 text-sm inline-flex items-center justify-center gap-2 disabled:opacity-50"
          >
            <Send className="w-4 h-4" />
            <span>Send</span>
          </button>
        </form>
      </main>
    </div>
  );
}
