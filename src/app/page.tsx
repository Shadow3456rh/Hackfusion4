"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import Image from "next/image";
import {
  Mic,
  Sparkles,
  ShieldCheck,
  MapPin,
  Clock,
  ArrowRight,
  AudioWaveform,
  Layers,
  Globe,
  Play,
  Users,
  CheckCircle2,
  Quote,
  Check,
  X,
  TrendingUp,
  Radio,
  MessageSquare,
  Printer,
  Building2,
} from "lucide-react";
import Header from "@/components/layout/Header";
import { CategoryIcon } from "@/components/ui/CategoryIcon";
import { CivitasLogo } from "@/components/ui/CivitasLogo";

function HeroCivicIllustration() {
  return (
    <div className="relative flex items-center justify-center py-2">
      <div
        aria-hidden="true"
        className="animate-soft-glow absolute inset-6 rounded-full bg-gradient-to-tr from-brand-200/35 via-amber-100/40 to-orange-50/20 blur-3xl pointer-events-none"
      />
      <div className="animate-float w-full flex justify-center">
        <Image
          src="/images/hero-civic.webp"
          alt="Civitas Lens isometric city illustration showing voice-first civic grievance reporting"
          width={1200}
          height={800}
          priority
          className="relative w-full max-w-[580px] h-auto object-contain drop-shadow-sm select-none"
        />
      </div>
    </div>
  );
}

const howItWorksSteps = [
  {
    number: "01",
    id: 1,
    eyebrow: "Voice-First Capture",
    title: "Speak Naturally",
    description:
      "Tap the mic and speak in any Indian language or Hinglish. Your language is auto-detected, and raw emotion and urgency are captured as signal.",
    icon: Mic,
  },
  {
    number: "02",
    id: 2,
    eyebrow: "Two-Layer Intelligence",
    title: "AI Structures & Preserves",
    description:
      "Civitas Lens extracts category, severity, and location into an authority-ready brief while keeping your verbatim words intact.",
    icon: Sparkles,
  },
  {
    number: "03",
    id: 3,
    eyebrow: "Collective Impact",
    title: "Clustered & Resolved",
    description:
      "Nearby reports within 150m auto-merge to amplify community urgency. Track every municipal milestone in real time.",
    icon: ShieldCheck,
  },
];

import { useCatalog } from "@/lib/hooks/useCatalog";

interface LandingReportCard {
  id: string;
  trackingRef: string;
  title: string;
  citizenQuote: string;
  emotionBadge: string;
  location: string;
  timestamp: string;
  category: string;
  categoryKey: string;
  severityColor: string;
  clusterCount: number;
  status: string;
  statusStyle: string;
  statusDot: string;
}

const FALLBACK_SAMPLE_REPORTS: LandingReportCard[] = [
  {
    id: "sample-1",
    trackingRef: "CL-2026-CIV-00001",
    title: "Civic infrastructure repair request near main market crossing",
    citizenQuote: "Teen hafte se dikkat aa rahi hai, jaldi theek karwaiye!",
    emotionBadge: "Urgency · Community Impact",
    location: "Main Market Crossing",
    timestamp: "Recent",
    category: "Civic Infrastructure",
    categoryKey: "all",
    severityColor: "bg-orange-500",
    clusterCount: 5,
    status: "In Progress",
    statusStyle: "bg-brand-50 text-brand-700 border border-brand-200",
    statusDot: "bg-brand-500",
  },
];

export default function HomePage() {
  const { distinctCategoryNames } = useCatalog();
  const [liveReports, setLiveReports] = useState<LandingReportCard[]>([]);
  const [activeStep, setActiveStep] = useState<number>(1);
  const [isStagePaused, setIsStagePaused] = useState<boolean>(false);
  const [reportFilter, setReportFilter] = useState<string>("all");
  const [impactLevel, setImpactLevel] = useState<1 | 2 | 3>(1);
  const [isImpactPaused, setIsImpactPaused] = useState<boolean>(false);
  const [heroParallax, setHeroParallax] = useState<number>(0);

  useEffect(() => {
    let active = true;
    fetch("/api/report")
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => {
        if (!active || !json?.success || !Array.isArray(json.data)) return;
        const mapped: LandingReportCard[] = json.data.slice(0, 12).map(
          (r: {
            id: string;
            trackingRef: string;
            structuredDescription: string;
            citizenVoiceSummary?: string | null;
            originalText: string;
            emotionIntensity?: string | null;
            locationText?: string | null;
            createdAt: string;
            category: string;
            severity: number;
            status: string;
            cluster?: { reportCount?: number } | null;
          }) => ({
            id: r.id,
            trackingRef: r.trackingRef,
            title: r.structuredDescription,
            citizenQuote: r.citizenVoiceSummary || r.originalText,
            emotionBadge: r.emotionIntensity
              ? `${r.emotionIntensity} intensity`
              : "Citizen Report",
            location: r.locationText || "District Area",
            timestamp: new Date(r.createdAt).toLocaleDateString("en-IN", {
              day: "numeric",
              month: "short",
            }),
            category: r.category,
            categoryKey: r.category,
            severityColor:
              r.severity >= 4 ? "bg-orange-500" : "bg-emerald-500",
            clusterCount: r.cluster?.reportCount ?? 1,
            status: r.status.replace("_", " "),
            statusStyle:
              r.status === "RESOLVED"
                ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                : "bg-brand-50 text-brand-700 border border-brand-200",
            statusDot:
              r.status === "RESOLVED" ? "bg-emerald-500" : "bg-brand-500",
          })
        );
        setLiveReports(mapped);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const reportFilters = [
    { key: "all", label: "All Issues" },
    ...distinctCategoryNames.slice(0, 6).map((cat) => ({
      key: cat,
      label: cat,
    })),
  ];

  // Auto-advance How It Works steps every 4 seconds unless hovered
  useEffect(() => {
    if (isStagePaused) return;
    const timer = setInterval(() => {
      setActiveStep((prev) => (prev >= 3 ? 1 : prev + 1));
    }, 4000);
    return () => clearInterval(timer);
  }, [isStagePaused]);

  // Auto-advance The Ripple Effect impact levels every 2.8 seconds
  useEffect(() => {
    if (isImpactPaused) {
      const resume = setTimeout(() => setIsImpactPaused(false), 6000);
      return () => clearTimeout(resume);
    }
    const timer = setInterval(() => {
      setImpactLevel((prev) => (prev >= 3 ? 1 : ((prev + 1) as 1 | 2 | 3)));
    }, 2800);
    return () => clearInterval(timer);
  }, [isImpactPaused]);

  // Scroll-reveal animation + subtle scroll-linked parallax
  useEffect(() => {
    const els = Array.from(document.querySelectorAll<HTMLElement>("[data-reveal]"));

    const checkScroll = () => {
      // Subtle hero parallax while scrolling (0 to ~36px)
      setHeroParallax(Math.min(40, Math.round(window.scrollY * 0.08)));

      els.forEach((el) => {
        if (el.classList.contains("is-visible")) return;
        const rect = el.getBoundingClientRect();
        // Reveal once the top of the section is clearly inside the viewport
        if (rect.top <= window.innerHeight * 0.9) {
          el.classList.add("is-visible");
        }
      });
    };

    checkScroll();

    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.add("is-visible");
            observer.unobserve(entry.target);
          }
        });
      },
      { threshold: 0.02, rootMargin: "0px 0px -40px 0px" }
    );
    els.forEach((el) => {
      if (!el.classList.contains("is-visible")) {
        observer.observe(el);
      }
    });

    window.addEventListener("scroll", checkScroll, { passive: true });
    return () => {
      observer.disconnect();
      window.removeEventListener("scroll", checkScroll);
    };
  }, []);

  const sourceReports =
    liveReports.length > 0 ? liveReports : FALLBACK_SAMPLE_REPORTS;
  const visibleReports = (
    reportFilter === "all"
      ? sourceReports
      : sourceReports.filter((r) => r.categoryKey === reportFilter)
  ).slice(0, 4);

  return (
    <>
      <Header />
      <main className="min-h-screen bg-cream-100 bg-watermark relative overflow-x-hidden">
        {/* Hero Section */}
        <section id="hero" className="relative z-10 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-10 pb-14 sm:pt-14 sm:pb-20 lg:pt-18 lg:pb-22">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-center">
            {/* Left Column: Copy, CTAs, Social Proof */}
            <div className="lg:col-span-6 space-y-6 sm:space-y-7">
              <h1 className="font-heading text-3xl sm:text-5xl lg:text-[3.4rem] font-bold tracking-tight text-gray-900 leading-[1.12]">
                Every citizen has a voice.{" "}
                <span className="block sm:inline text-brand-500 italic font-semibold">
                  Make yours heard.
                </span>
              </h1>

              <p className="font-body text-base sm:text-lg text-gray-600 leading-relaxed max-w-xl">
                Report local civic issues in your preferred language — simply by
                speaking naturally.
              </p>

              {/* CTA Buttons */}
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3.5 pt-1">
                <Link
                  href="/report"
                  prefetch={false}
                  className="btn-primary group px-6 py-3.5 text-base shadow-md shadow-brand-500/20 hover:shadow-lg hover:shadow-brand-500/25 hover:-translate-y-0.5"
                >
                  <Mic className="w-5 h-5 transition-transform duration-200 group-hover:scale-110" />
                  <span>Report an Issue</span>
                  <ArrowRight className="w-4 h-4 transition-transform duration-200 group-hover:translate-x-1" />
                </Link>

                <Link
                  href="/report?mode=text"
                  prefetch={false}
                  className="btn-secondary group px-6 py-3.5 text-base hover:border-brand-300 hover:bg-cream-50 hover:-translate-y-0.5 shadow-sm"
                >
                  <span className="w-6 h-6 rounded-full bg-brand-50 text-brand-500 flex items-center justify-center transition-colors duration-200 group-hover:bg-brand-100">
                    <Play className="w-3 h-3 fill-current ml-0.5" />
                  </span>
                  <span>Type a Report</span>
                </Link>
              </div>

              {/* Genuine Capability Note */}
              <div className="pt-1 text-sm text-gray-600">
                <span className="font-medium text-gray-800">
                  Auto-detect across all Indian languages
                </span>
              </div>
            </div>

            {/* Right Column: Theme Civic Illustration with subtle scroll parallax */}
            <div
              className="lg:col-span-6 transition-transform duration-150 ease-out"
              style={{ transform: `translateY(${heroParallax}px)` }}
            >
              <HeroCivicIllustration />
            </div>
          </div>
        </section>

        {/* Capability Highlights Strip (Dark Editorial Band) */}
        <section className="relative z-10 border-y border-gray-800 bg-gray-950 text-white">
          <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 py-5 sm:py-7 grid grid-cols-3 gap-2 sm:gap-6">
            <div className="flex flex-col sm:flex-row items-center sm:items-center text-center sm:text-left gap-2 sm:gap-3.5 px-1 sm:px-0">
              <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-brand-500/15 border border-brand-500/30 text-brand-400 flex items-center justify-center shrink-0">
                <AudioWaveform className="w-4 h-4 sm:w-5 sm:h-5" />
              </div>
              <div className="min-w-0">
                <p className="text-xs sm:text-sm font-semibold text-white leading-tight">
                  Emotion Preserved
                </p>
                <p className="hidden sm:block text-xs text-gray-400 mt-0.5">
                  Urgency kept as metadata, never silenced
                </p>
              </div>
            </div>
            <div className="flex flex-col sm:flex-row items-center sm:items-center text-center sm:text-left gap-2 sm:gap-3.5 px-1 sm:px-0 border-x border-gray-800/80 sm:border-x-0">
              <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-brand-500/15 border border-brand-500/30 text-brand-400 flex items-center justify-center shrink-0">
                <Layers className="w-4 h-4 sm:w-5 sm:h-5" />
              </div>
              <div className="min-w-0">
                <p className="text-xs sm:text-sm font-semibold text-white leading-tight">
                  150m Clustering
                </p>
                <p className="hidden sm:block text-xs text-gray-400 mt-0.5">
                  Duplicate neighbourhood reports auto-merge
                </p>
              </div>
            </div>
            <div className="flex flex-col sm:flex-row items-center sm:items-center text-center sm:text-left gap-2 sm:gap-3.5 px-1 sm:px-0">
              <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-brand-500/15 border border-brand-500/30 text-brand-400 flex items-center justify-center shrink-0">
                <Globe className="w-4 h-4 sm:w-5 sm:h-5" />
              </div>
              <div className="min-w-0">
                <p className="text-xs sm:text-sm font-semibold text-white leading-tight">
                  Auto-Detect Ready
                </p>
                <p className="hidden sm:block text-xs text-gray-400 mt-0.5">
                  All Indian languages &amp; code-mixed speech
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* ====================================================== */}
        {/* HOW IT WORKS — Awwwards-Style Interactive Split Stage  */}
        {/* ====================================================== */}
        <section
          id="process"
          data-reveal=""
          className="reveal-section relative z-10 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-16 sm:py-24"
        >
          {/* Editorial Header */}
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-6 pb-10 border-b border-orange-200/70">
            <div className="space-y-3 max-w-2xl">
              <span className="text-xs font-mono font-semibold uppercase tracking-[0.2em] text-brand-600">
                01 / The Process
              </span>
              <h2 className="font-heading text-4xl sm:text-5xl font-bold tracking-tight text-gray-900 leading-[1.08]">
                From raw emotion{" "}
                <span className="italic font-normal text-brand-500">
                  to civic action.
                </span>
              </h2>
            </div>
            <p className="font-body text-sm sm:text-base text-gray-600 max-w-sm leading-relaxed">
              No bureaucratic forms. Speak for 10 seconds and watch AI translate
              urgency into an actionable municipal ticket.
            </p>
          </div>

          {/* Asymmetric 12-Col Split */}
          <div
            className="mt-12 grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-center"
            onMouseEnter={() => setIsStagePaused(true)}
            onMouseLeave={() => setIsStagePaused(false)}
          >
            {/* Left: Editorial Numbered Index */}
            <div className="lg:col-span-5 divide-y divide-orange-200/70 border-y border-orange-200/70">
              {howItWorksSteps.map((step) => {
                const isSelected = activeStep === step.id;
                return (
                  <button
                    key={step.id}
                    type="button"
                    onClick={() => setActiveStep(step.id)}
                    onMouseEnter={() => setActiveStep(step.id)}
                    className={`w-full text-left py-7 px-3 sm:px-4 transition-all duration-300 group flex items-start gap-5 ${
                      isSelected ? "bg-white/80" : "hover:bg-white/40"
                    }`}
                  >
                    <span
                      className={`font-heading text-3xl sm:text-4xl font-bold leading-none transition-colors duration-300 ${
                        isSelected
                          ? "text-brand-500"
                          : "text-gray-300 group-hover:text-brand-300"
                      }`}
                    >
                      {step.number}
                    </span>

                    <div className="flex-1 space-y-1.5">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-mono uppercase tracking-widest text-gray-400">
                          {step.eyebrow}
                        </span>
                        <ArrowRight
                          className={`w-4 h-4 transition-all duration-300 ${
                            isSelected
                              ? "text-brand-500 translate-x-0 opacity-100"
                              : "text-gray-300 -translate-x-2 opacity-0 group-hover:opacity-60 group-hover:translate-x-0"
                          }`}
                        />
                      </div>
                      <h3
                        className={`font-heading text-xl sm:text-2xl font-bold transition-colors ${
                          isSelected ? "text-gray-900" : "text-gray-600 group-hover:text-gray-900"
                        }`}
                      >
                        {step.title}
                      </h3>
                      <p
                        className={`font-body text-sm leading-relaxed transition-all duration-300 ${
                          isSelected ? "text-gray-600" : "text-gray-500"
                        }`}
                      >
                        {step.description}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Right: Dark Editorial Interactive Stage (fixed uniform height) */}
            <div className="lg:col-span-7">
              <div className="relative rounded-[2rem] bg-gray-950 text-white p-6 sm:p-8 shadow-2xl border border-gray-800 overflow-hidden h-[470px] sm:h-[450px] flex flex-col justify-between">
                {/* Ambient Orange Spotlight */}
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute -top-24 -right-24 w-80 h-80 rounded-full bg-brand-500/20 blur-3xl"
                />
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute -bottom-24 -left-24 w-72 h-72 rounded-full bg-amber-500/10 blur-3xl"
                />

                {/* Stage Top Chrome */}
                <div className="relative z-10 flex items-center justify-between pb-6 border-b border-white/10">
                  <div className="flex items-center gap-2">
                    <span className="w-2.5 h-2.5 rounded-full bg-brand-500 animate-pulse" />
                    <span className="text-xs font-mono uppercase tracking-[0.18em] text-gray-400">
                      Stage 0{activeStep} · Live Simulation
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {[1, 2, 3].map((n) => (
                      <button
                        key={n}
                        type="button"
                        onClick={() => setActiveStep(n)}
                        aria-label={`View step ${n}`}
                        className={`h-1.5 rounded-full transition-all duration-300 ${
                          activeStep === n
                            ? "w-8 bg-brand-500"
                            : "w-2 bg-white/20 hover:bg-white/40"
                        }`}
                      />
                    ))}
                  </div>
                </div>

                {/* Stage 01: Voice Capture */}
                {activeStep === 1 && (
                  <div key="stage-1" className="relative z-10 my-auto py-2 space-y-4 animate-fade-slide">
                    <div className="flex items-center justify-between">
                      <span className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-brand-500/15 border border-brand-500/30 text-brand-300 text-xs font-medium">
                        <Mic className="w-3.5 h-3.5 animate-pulse" />
                        Auto-detecting Indian speech
                      </span>
                      <span className="px-2.5 py-0.5 rounded text-[10px] font-mono bg-white/5 border border-white/10 text-gray-300">
                        AUTO · IN
                      </span>
                    </div>

                    {/* High-Craft Multi-Bar Audio Visualizer */}
                    <div className="flex items-center justify-center gap-1.5 h-20 px-4 rounded-2xl bg-white/[0.03] border border-white/10">
                      {[
                        24, 48, 72, 36, 92, 60, 100, 44, 80, 32, 88, 56, 40, 96,
                        64, 76, 38, 84, 52, 68, 30, 62,
                      ].map((h, i) => (
                        <span
                          key={i}
                          className="w-1.5 rounded-full bg-gradient-to-t from-brand-600 via-brand-400 to-amber-300 animate-pulse"
                          style={{
                            height: `${h}%`,
                            animationDelay: `${i * 65}ms`,
                            animationDuration: `${680 + (i % 4) * 160}ms`,
                          }}
                        />
                      ))}
                    </div>

                    <div className="rounded-2xl bg-white/[0.04] border border-white/10 p-4">
                      <p className="font-heading italic text-base sm:text-lg text-gray-100 leading-relaxed">
                        &ldquo;Main Market Crossing ke paas teen hafte se samasya
                        hai, koi sun hi nahi raha, turant madad chahiye!&rdquo;
                      </p>
                    </div>
                  </div>
                )}

                {/* Stage 02: Two-Layer AI Rewrite */}
                {activeStep === 2 && (
                  <div key="stage-2" className="relative z-10 my-auto py-4 space-y-4 animate-fade-slide">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div className="rounded-2xl bg-white/[0.04] border border-white/10 p-4 space-y-3">
                        <span className="text-[10px] font-mono uppercase tracking-widest text-amber-400">
                          Layer 1 · Citizen Voice
                        </span>
                        <p className="text-xs text-gray-300 italic leading-relaxed">
                          &ldquo;3 hafte se bada gaddha hai, kisi ka accident ho jayega!&rdquo;
                        </p>
                        <div className="flex flex-wrap gap-1.5 pt-1">
                          <span className="px-2 py-0.5 rounded-full text-[10px] bg-red-500/20 text-red-300 border border-red-500/30">
                            Anger: High
                          </span>
                          <span className="px-2 py-0.5 rounded-full text-[10px] bg-amber-500/20 text-amber-300 border border-amber-500/30">
                            Safety Risk
                          </span>
                        </div>
                      </div>

                      <div className="rounded-2xl bg-brand-500/10 border border-brand-500/30 p-4 space-y-3">
                        <div className="flex items-center justify-between">
                          <span className="text-[10px] font-mono uppercase tracking-widest text-brand-300">
                            Layer 2 · Authority Brief
                          </span>
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-brand-500 text-white">
                            Sev 4/5
                          </span>
                        </div>
                        <p className="text-xs text-gray-100 leading-relaxed">
                          Urgent civic issue near Main Market Crossing unresolved for
                          ~3 weeks; citizen reports high safety risk.
                        </p>
                        <div className="flex items-center gap-1.5 text-[11px] text-gray-300 pt-1">
                          <MapPin className="w-3.5 h-3.5 text-brand-400" />
                          <span>Main Market Crossing</span>
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {/* Stage 03: Geo-Cluster & Resolution */}
                {activeStep === 3 && (
                  <div key="stage-3" className="relative z-10 my-auto py-4 space-y-5 animate-fade-slide">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-3">
                        <div className="relative w-12 h-12 rounded-full bg-brand-500/20 border border-brand-500/40 flex items-center justify-center">
                          <span className="absolute inset-0 rounded-full border border-brand-400/40 animate-ping" />
                          <Layers className="w-5 h-5 text-brand-400" />
                        </div>
                        <div>
                          <p className="text-sm font-semibold text-white">
                            7 Reports Merged (150m Radius)
                          </p>
                          <p className="text-xs text-gray-400">
                            Severity × Urgency × Pop Score · Priority Escalated
                          </p>
                        </div>
                      </div>
                      <span className="px-3 py-1 rounded-full bg-emerald-500/20 border border-emerald-500/30 text-emerald-300 text-xs font-semibold">
                        Resolved
                      </span>
                    </div>

                    <div className="rounded-2xl bg-white/[0.04] border border-white/10 p-4 space-y-3">
                      <div className="flex justify-between text-xs text-gray-400 font-mono">
                        <span>CL-2026-CIV-00001</span>
                        <span className="text-emerald-400">100% Complete</span>
                      </div>
                      <div className="w-full h-2 rounded-full bg-white/10 overflow-hidden">
                        <div className="h-full w-full rounded-full bg-brand-500 transition-all duration-500" />
                      </div>
                      <div className="grid grid-cols-4 text-[10px] text-gray-400">
                        <span>Received</span>
                        <span className="text-center">Acknowledged</span>
                        <span className="text-center">In Progress</span>
                        <span className="text-right text-emerald-400 font-semibold">
                          Resolved
                        </span>
                      </div>
                    </div>
                  </div>
                )}

                {/* Stage Bottom Footer */}
                <div className="relative z-10 pt-5 border-t border-white/10 flex items-center justify-between text-xs text-gray-400">
                  <span>Hover or click any step on the left to inspect</span>
                  <Link
                    href="/report"
                    className="inline-flex items-center gap-1.5 text-brand-400 hover:text-brand-300 font-semibold"
                  >
                    <span>Try it live</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </Link>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* ====================================================== */}
        {/* RECENT COMMUNITY REPORTS — Editorial Bento Grid        */}
        {/* ====================================================== */}
        <section
          id="pulse"
          data-reveal=""
          className="reveal-section relative z-10 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-16 sm:py-20"
        >
          {/* Editorial Header + Minimal Filter Tabs */}
          <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6 pb-8 border-b border-orange-200/70 mb-10">
            <div className="space-y-3">
              <span className="text-xs font-mono font-semibold uppercase tracking-[0.2em] text-brand-600">
                02 / Live Neighborhood Pulse
              </span>
              <h2 className="font-heading text-4xl sm:text-5xl font-bold tracking-tight text-gray-900 leading-[1.08]">
                Voices across{" "}
                <span className="italic font-normal text-brand-500">the city.</span>
              </h2>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {reportFilters.map((f) => {
                const active = reportFilter === f.key;
                return (
                  <button
                    key={f.key}
                    type="button"
                    onClick={() => setReportFilter(f.key)}
                    className={`px-4 py-2 rounded-full text-xs font-semibold transition-all duration-200 border ${
                      active
                        ? "bg-gray-900 text-white border-gray-900 shadow-sm"
                        : "bg-white/80 text-gray-600 border-orange-200/80 hover:border-brand-400 hover:text-gray-900"
                    }`}
                  >
                    {f.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Editorial Bento Grid: First Card Featured (spans 2 cols on lg), Rest Compact */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {visibleReports.map((report, index) => {
              const isFeatured = index === 0 && visibleReports.length > 1;
              return (
                <Link
                  key={report.id}
                  href={`/track?ref=${report.trackingRef}`}
                  className={`group relative overflow-hidden rounded-[1.75rem] border transition-all duration-300 hover:-translate-y-1 flex flex-col justify-between ${
                    isFeatured
                      ? "lg:col-span-12 bg-gray-950 text-white border-gray-800 p-7 sm:p-10 shadow-2xl"
                      : "lg:col-span-4 bg-white border-orange-100 p-6 shadow-card hover:shadow-card-hover hover:border-brand-300"
                  }`}
                >
                  {isFeatured && (
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute -top-24 -right-24 w-96 h-96 rounded-full bg-brand-500/15 blur-3xl"
                    />
                  )}

                  <div className="relative z-10 space-y-5">
                    {/* Top Meta Bar */}
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-center gap-3">
                        <span
                          className={`w-10 h-10 rounded-xl flex items-center justify-center ${
                            isFeatured
                              ? "bg-brand-500/20 border border-brand-500/30"
                              : "bg-cream-200 border border-orange-100 group-hover:bg-brand-50"
                          }`}
                        >
                          <CategoryIcon
                            category={report.categoryKey}
                            className={`w-5 h-5 ${
                              isFeatured ? "text-brand-400" : "text-brand-500"
                            }`}
                          />
                        </span>
                        <div>
                          <span
                            className={`text-xs font-semibold block ${
                              isFeatured ? "text-white" : "text-gray-900"
                            }`}
                          >
                            {report.category}
                          </span>
                          <span
                            className={`text-[11px] font-mono ${
                              isFeatured ? "text-gray-400" : "text-gray-400"
                            }`}
                          >
                            {report.trackingRef}
                          </span>
                        </div>
                      </div>

                      <span
                        className={`badge ${
                          isFeatured
                            ? "bg-brand-500/20 text-brand-300 border border-brand-500/30"
                            : report.statusStyle
                        }`}
                      >
                        <span
                          className={`w-1.5 h-1.5 rounded-full ${report.statusDot}`}
                        />
                        {report.status}
                      </span>
                    </div>

                    {/* Title & Two-Layer Citizen Quote */}
                    <div
                      className={
                        isFeatured
                          ? "grid grid-cols-1 lg:grid-cols-12 gap-6 items-center"
                          : "space-y-4"
                      }
                    >
                      <div className={isFeatured ? "lg:col-span-7 space-y-2" : ""}>
                        {isFeatured && (
                          <span className="text-[11px] font-mono uppercase tracking-[0.2em] text-brand-400">
                            Featured Cluster · {report.clusterCount} Reports Merged
                          </span>
                        )}
                        <h3
                          className={`font-heading font-bold leading-snug transition-colors ${
                            isFeatured
                              ? "text-2xl sm:text-3xl text-white group-hover:text-brand-300"
                              : "text-xl text-gray-900 group-hover:text-brand-600"
                          }`}
                        >
                          {report.title}
                        </h3>
                      </div>

                      <div
                        className={`rounded-2xl p-4 border space-y-1.5 ${
                          isFeatured
                            ? "lg:col-span-5 bg-white/[0.04] border-white/10"
                            : "bg-cream-100/90 border-orange-100/80"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className={`inline-flex items-center gap-1 text-[10px] font-mono uppercase tracking-wider ${
                              isFeatured ? "text-brand-300" : "text-brand-700"
                            }`}
                          >
                            <Quote className="w-3 h-3" />
                            Citizen Voice
                          </span>
                          <span
                            className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${
                              isFeatured
                                ? "bg-amber-500/20 text-amber-300"
                                : "bg-amber-100 text-amber-800"
                            }`}
                          >
                            {report.emotionBadge}
                          </span>
                        </div>
                        <p
                          className={`text-xs sm:text-sm italic leading-relaxed ${
                            isFeatured ? "text-gray-200" : "text-gray-700 line-clamp-2"
                          }`}
                        >
                          &ldquo;{report.citizenQuote}&rdquo;
                        </p>
                      </div>
                    </div>
                  </div>

                  {/* Bottom Meta Row */}
                  <div
                    className={`relative z-10 mt-6 pt-4 border-t flex items-center justify-between gap-3 text-xs ${
                      isFeatured
                        ? "border-white/10 text-gray-400"
                        : "border-gray-100 text-gray-500"
                    }`}
                  >
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 min-w-0">
                      <span className="inline-flex items-center gap-1.5 truncate">
                        <MapPin className="w-3.5 h-3.5 text-brand-500 shrink-0" />
                        <span className="truncate">{report.location}</span>
                      </span>
                      <span className="inline-flex items-center gap-1.5 shrink-0">
                        <Clock className="w-3.5 h-3.5 shrink-0" />
                        <span>{report.timestamp}</span>
                      </span>
                    </div>

                    <div className="flex items-center gap-2.5 shrink-0">
                      <span
                        className={`inline-flex items-center gap-1.5 font-semibold px-3 py-1 rounded-full ${
                          isFeatured
                            ? "bg-white/10 text-white"
                            : "bg-cream-100 text-gray-700 border border-cream-300"
                        }`}
                      >
                        <Users className="w-3.5 h-3.5 text-brand-500" />
                        {report.clusterCount}
                      </span>
                      <span
                        className={`w-9 h-9 rounded-full flex items-center justify-center transition-all duration-200 ${
                          isFeatured
                            ? "bg-brand-500 text-white group-hover:bg-brand-400"
                            : "bg-cream-200 text-gray-700 group-hover:bg-brand-500 group-hover:text-white"
                        }`}
                      >
                        <ArrowRight className="w-4 h-4 transition-transform duration-200 group-hover:translate-x-0.5" />
                      </span>
                    </div>
                  </div>
                </Link>
              );
            })}
          </div>
        </section>

        {/* ============================================================== */}
        {/* 03 / WHY CIVITAS LENS — Full-Width Dark Comparison Table       */}
        {/* ============================================================== */}
        <section
          id="compare"
          data-reveal=""
          className="reveal-section relative z-10 w-full bg-gray-950 text-white py-20 sm:py-24 border-y border-gray-800 overflow-hidden"
        >
          {/* Subtle Corner Glows */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -top-24 -left-24 w-96 h-96 rounded-full bg-brand-500/15 blur-3xl"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -bottom-24 -right-24 w-96 h-96 rounded-full bg-amber-500/10 blur-3xl"
          />

          <div className="relative z-10 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-6 pb-8 border-b border-white/10 mb-12">
              <div className="space-y-3 max-w-2xl">
                <span className="text-xs font-mono font-semibold uppercase tracking-[0.2em] text-brand-400">
                  03 / Why Civitas Lens
                </span>
                <h2 className="font-heading text-4xl sm:text-5xl font-bold tracking-tight text-white leading-[1.08]">
                  Built for voices,{" "}
                  <span className="italic font-normal text-brand-400">
                    not just forms.
                  </span>
                </h2>
              </div>
              <p className="font-body text-sm sm:text-base text-gray-400 max-w-sm leading-relaxed">
                A direct capability comparison between Civitas Lens and
                traditional government grievance portals.
              </p>
            </div>

            {/* Clean Bordered 2-Column Comparison Table */}
            <div className="rounded-2xl border border-white/10 bg-white/[0.02] backdrop-blur-sm overflow-hidden shadow-2xl">
              <div className="w-full">
                <table className="w-full text-left border-collapse table-fixed sm:table-auto">
                  <thead>
                    <tr className="border-b border-white/10">
                      <th className="py-4 px-3 sm:py-5 sm:px-6 text-[11px] sm:text-xs font-mono uppercase tracking-wider text-gray-400 w-1/2">
                        Platform Capability
                      </th>
                      <th className="py-4 px-2 sm:py-5 sm:px-6 text-center bg-brand-500/[0.09] border-x border-brand-500/30 w-1/4">
                        <div className="inline-flex flex-col items-center gap-1.5">
                          <CivitasLogo showText={false} size="sm" />
                          <span className="text-[11px] sm:text-xs font-bold text-white tracking-tight">
                            Civitas Lens
                          </span>
                        </div>
                      </th>
                      <th className="py-4 px-2 sm:py-5 sm:px-6 text-center w-1/4">
                        <div className="inline-flex flex-col items-center gap-1.5">
                          <span className="w-7 h-7 rounded-lg bg-white/5 border border-white/10 flex items-center justify-center text-gray-300">
                            <Building2 className="w-4 h-4" />
                          </span>
                          <span className="text-[11px] sm:text-xs font-semibold text-gray-300">
                            Gov Portals
                          </span>
                        </div>
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/10 text-sm">
                    {[
                      {
                        label: "Voice-first reporting (no long forms)",
                        icon: Mic,
                        civitas: true,
                        gov: false,
                      },
                      {
                        label: "Auto-detects all Indian languages & code-mixed speech",
                        icon: Globe,
                        civitas: true,
                        gov: false,
                      },
                      {
                        label: "Preserves emotion & urgency as priority signal",
                        icon: AudioWaveform,
                        civitas: true,
                        gov: false,
                      },
                      {
                        label: "150m geo-clustering & AI incident summaries",
                        icon: Layers,
                        civitas: true,
                        gov: false,
                      },
                      {
                        label: "Photo evidence & GPS pin attachment",
                        icon: MapPin,
                        civitas: true,
                        gov: true,
                      },
                      {
                        label: "Conversational AI status tracking",
                        icon: MessageSquare,
                        civitas: true,
                        gov: false,
                      },
                      {
                        label: "1-click printable official A4 report",
                        icon: Printer,
                        civitas: true,
                        gov: true,
                      },
                    ].map((row) => {
                      const Icon = row.icon;
                      return (
                        <tr
                          key={row.label}
                          className="hover:bg-white/[0.02] transition-colors"
                        >
                          <td className="py-4 px-6">
                            <div className="flex items-center gap-3">
                              <Icon className="w-4 h-4 text-brand-400 shrink-0" />
                              <span className="text-xs sm:text-sm font-medium text-gray-200">
                                {row.label}
                              </span>
                            </div>
                          </td>
                          <td className="py-4 px-6 text-center bg-brand-500/[0.09] border-x border-brand-500/30">
                            <span className="inline-flex w-6 h-6 rounded-full bg-emerald-500 text-white items-center justify-center shadow-sm">
                              <Check className="w-3.5 h-3.5 stroke-[2.5]" />
                            </span>
                          </td>
                          <td className="py-4 px-6 text-center">
                            {row.gov ? (
                              <span className="inline-flex w-6 h-6 rounded-full bg-emerald-500/90 text-white items-center justify-center">
                                <Check className="w-3.5 h-3.5 stroke-[2.5]" />
                              </span>
                            ) : (
                              <span className="inline-flex w-6 h-6 rounded-full border border-gray-700 text-gray-500 items-center justify-center">
                                <X className="w-3 h-3" />
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </section>

        {/* ====================================================== */}
        {/* 04 / THE RIPPLE EFFECT — Interactive Impact Simulator  */}
        {/* ====================================================== */}
        <section
          id="impact"
          data-reveal=""
          className="reveal-section relative z-10 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-16 sm:py-20"
        >
          <div className="rounded-[2.25rem] bg-gradient-to-br from-cream-200 via-white to-orange-50/80 border border-orange-200/80 p-7 sm:p-12 shadow-card overflow-hidden">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
              {/* Left: Auto-Animated Ripple Ring Visual */}
              <div className="lg:col-span-5 flex flex-col items-center justify-center py-6">
                <div className="relative w-64 h-64 sm:w-72 sm:h-72 flex items-center justify-center">
                  {/* Continuous Expanding Radar Pulse */}
                  <span
                    aria-hidden="true"
                    className="absolute inset-4 rounded-full border border-brand-400/50 animate-ping"
                    style={{ animationDuration: "2.8s" }}
                  />
                  <span
                    aria-hidden="true"
                    className="absolute inset-12 rounded-full border border-brand-500/40 animate-ping"
                    style={{ animationDuration: "2.8s", animationDelay: "0.9s" }}
                  />

                  {/* Outer Ring (Active at Level 3) */}
                  <div
                    className={`absolute inset-0 rounded-full border-2 border-dashed transition-all duration-700 ${
                      impactLevel === 3
                        ? "border-brand-500/75 bg-brand-500/5 scale-100 opacity-100"
                        : "border-orange-200/60 scale-90 opacity-40"
                    }`}
                  />
                  {/* Middle Ring (Active at Level 2+) */}
                  <div
                    className={`absolute inset-7 rounded-full border-2 transition-all duration-700 ${
                      impactLevel >= 2
                        ? "border-brand-500/85 bg-brand-500/10 scale-100 opacity-100"
                        : "border-orange-200/60 scale-90 opacity-45"
                    }`}
                  />
                  {/* Inner Core (Always Active) */}
                  <div
                    key={impactLevel}
                    className="relative z-10 w-32 h-32 rounded-full bg-gray-950 text-white shadow-2xl border-4 border-brand-500 flex flex-col items-center justify-center text-center p-3 animate-fade-slide"
                  >
                    <Radio className="w-5 h-5 text-brand-400 mb-1 animate-pulse" />
                    <span className="font-heading text-2xl font-bold leading-none">
                      {impactLevel === 1 ? "1" : impactLevel === 2 ? "3" : "7+"}
                    </span>
                    <span className="text-[10px] font-mono uppercase tracking-wider text-gray-300 mt-1">
                      {impactLevel === 1
                        ? "Voice"
                        : impactLevel === 2
                        ? "Neighbours"
                        : "Cluster"}
                    </span>
                  </div>
                </div>

                {/* Interactive Level Selector */}
                <div className="mt-4 inline-flex items-center gap-1.5 p-1.5 rounded-full bg-white border border-orange-200 shadow-sm">
                  {[
                    { lvl: 1 as const, label: "1 Report" },
                    { lvl: 2 as const, label: "3 Neighbours" },
                    { lvl: 3 as const, label: "7+ Cluster" },
                  ].map((opt) => (
                    <button
                      key={opt.lvl}
                      type="button"
                      onClick={() => {
                        setImpactLevel(opt.lvl);
                        setIsImpactPaused(true);
                      }}
                      className={`px-3.5 py-1.5 rounded-full text-xs font-semibold transition-all ${
                        impactLevel === opt.lvl
                          ? "bg-brand-500 text-white shadow-sm"
                          : "text-gray-600 hover:text-gray-900"
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Right: Impact Breakdown */}
              <div className="lg:col-span-7 space-y-6">
                <div className="space-y-2.5">
                  <span className="text-xs font-mono font-semibold uppercase tracking-[0.2em] text-brand-600">
                    04 / The Ripple Effect
                  </span>
                  <h2 className="font-heading text-3xl sm:text-4xl lg:text-5xl font-bold text-gray-900 leading-[1.1]">
                    One report.{" "}
                    <span className="italic font-normal text-brand-500">
                      Exponential impact.
                    </span>
                  </h2>
                  <p className="text-sm sm:text-base text-gray-600 leading-relaxed max-w-xl">
                    Every voice note doesn&apos;t just sit in a queue—it strengthens the
                    signal for your entire street.
                  </p>
                </div>

                {/* 3 Impact Tiers */}
                <div className="space-y-3">
                  {[
                    {
                      lvl: 1 as const,
                      title: "Individual Signal Logged",
                      badge: "Structured in 5s",
                      desc: "Your voice is transcribed, tone-translated into an official brief, and assigned a verifiable tracking ID.",
                    },
                    {
                      lvl: 2 as const,
                      title: "150m Proximity Cluster Formed",
                      badge: "3x Priority Multiplier",
                      desc: "When neighbours report nearby, Civitas Lens merges them into a single Incident and raises its Community Impact Score.",
                    },
                    {
                      lvl: 3 as const,
                      title: "Ward-Level Priority Escalation",
                      badge: "Rapid Dispatch",
                      desc: "AI summarizes collective safety risks across all voices, surfacing the cluster at the top of the Authority Ops Console.",
                    },
                  ].map((tier) => {
                    const active = impactLevel === tier.lvl;
                    return (
                      <button
                        key={tier.lvl}
                        type="button"
                        onClick={() => {
                          setImpactLevel(tier.lvl);
                          setIsImpactPaused(true);
                        }}
                        className={`w-full text-left rounded-2xl p-4 border transition-all duration-300 flex items-start gap-3.5 ${
                          active
                            ? "bg-white border-brand-400 shadow-card-hover ring-2 ring-brand-500/15"
                            : "bg-white/60 border-orange-100 hover:bg-white"
                        }`}
                      >
                        <span
                          className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 mt-0.5 transition-colors ${
                            active
                              ? "bg-brand-500 text-white"
                              : "bg-cream-200 text-brand-600"
                          }`}
                        >
                          <TrendingUp className="w-4 h-4" />
                        </span>
                        <div className="flex-1 min-w-0">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <p className="text-sm font-bold text-gray-900">
                              {tier.title}
                            </p>
                            <span
                              className={`text-[10px] font-semibold px-2.5 py-0.5 rounded-full ${
                                active
                                  ? "bg-brand-50 text-brand-700 border border-brand-200"
                                  : "bg-gray-100 text-gray-600"
                              }`}
                            >
                              {tier.badge}
                            </span>
                          </div>
                          <p className="text-xs text-gray-600 mt-1 leading-relaxed">
                            {tier.desc}
                          </p>
                        </div>
                      </button>
                    );
                  })}
                </div>

                <div className="pt-1">
                  <Link href="/report" className="btn-primary text-sm">
                    <Mic className="w-4 h-4" />
                    <span>Start Your Impact</span>
                    <ArrowRight className="w-4 h-4" />
                  </Link>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Modern Editorial Footer */}
        <footer className="relative z-10 bg-gray-950 text-gray-300 mt-12">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-12 pb-8 space-y-10">
            {/* Top CTA Banner */}
            <div className="rounded-3xl bg-gradient-to-r from-brand-600 to-brand-500 p-6 sm:p-8 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-6 shadow-xl">
              <div className="space-y-1.5">
                <h3 className="font-heading text-2xl sm:text-3xl font-bold text-white">
                  Spot something broken nearby?
                </h3>
                <p className="text-sm text-orange-100">
                  Speak naturally in your language — takes less than 15 seconds.
                </p>
              </div>
              <Link
                href="/report"
                className="inline-flex items-center gap-2 px-6 py-3.5 rounded-xl bg-white text-brand-600 font-semibold text-sm hover:bg-cream-100 transition-colors shrink-0 shadow-sm"
              >
                <Mic className="w-4 h-4" />
                <span>Start Voice Report</span>
                <ArrowRight className="w-4 h-4" />
              </Link>
            </div>

            {/* Footer Grid */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-8 pb-8 border-b border-gray-800">
              <div className="space-y-3">
                <div className="inline-flex items-center gap-2.5">
                  <CivitasLogo showText={false} size="sm" />
                  <span className="font-heading text-xl font-bold text-white">
                    Civitas Lens
                  </span>
                </div>
                <p className="text-xs text-gray-400 leading-relaxed">
                  Speak naturally. Be understood better. Voice-first, multilingual
                  civic incident reporting that preserves citizen urgency.
                </p>
              </div>

              <div className="space-y-3">
                <h4 className="text-xs font-semibold uppercase tracking-wider text-gray-400">
                  Citizen Portal
                </h4>
                <ul className="space-y-2 text-sm">
                  <li>
                    <Link href="/" className="hover:text-brand-400 transition-colors">
                      Home
                    </Link>
                  </li>
                  <li>
                    <Link href="/report" className="hover:text-brand-400 transition-colors">
                      Report an Issue
                    </Link>
                  </li>
                  <li>
                    <Link href="/track" className="hover:text-brand-400 transition-colors">
                      Track Report
                    </Link>
                  </li>
                  <li>
                    <Link href="/login" className="hover:text-brand-400 transition-colors">
                      Sign In
                    </Link>
                  </li>
                </ul>
              </div>

              <div className="space-y-3">
                <h4 className="text-xs font-semibold uppercase tracking-wider text-gray-400">
                  Voice Recognition
                </h4>
                <ul className="space-y-2 text-sm text-gray-400">
                  <li>Auto-Detect Enabled</li>
                  <li>All Indian Languages</li>
                  <li>Code-Mixed &amp; Hinglish</li>
                  <li>English (India)</li>
                </ul>
              </div>
            </div>

            {/* Bottom Copyright Bar */}
            <div className="flex flex-row items-center justify-between gap-3 text-[11px] sm:text-xs text-gray-500">
              <p>© {new Date().getFullYear()} Civitas Lens. All rights reserved.</p>
              <p className="text-right">Built for the Scaler × Wispr Hackathon</p>
            </div>

            {/* Oversized Editorial Footer Wordmark (Solid Theme Colors) */}
            <div className="pt-4 w-full overflow-hidden select-none" aria-hidden="true">
              <p className="w-full font-body font-semibold tracking-[-0.02em] text-center leading-[0.88] whitespace-nowrap text-[clamp(3.1rem,13.8vw,10.5rem)]">
                <span className="text-cream-100/20">CIVITAS </span>
                <span className="text-brand-500/35">LENS</span>
              </p>
            </div>
          </div>
        </footer>
      </main>
    </>
  );
}
