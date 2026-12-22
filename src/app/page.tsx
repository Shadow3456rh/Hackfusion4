"use client";

import React, { useState, useEffect, useRef } from "react";
import Link from "next/link";
import Image from "next/image";
import {
  Mic,
  Sparkles,
  ShieldCheck,
  MapPin,
  ArrowRight,
  ArrowUp,
  AudioWaveform,
  Layers,
  Globe,
  Play,
  CheckCircle2,
  Check,
  X,
  TrendingUp,
  Radio,
  MessageSquare,
  Printer,
  Building2,
  Zap,
  Trash2,
  Droplets,
} from "lucide-react";
import Header from "@/components/layout/Header";
import { CivitasLogo } from "@/components/ui/CivitasLogo";

function HeroCivicIllustration() {
  return (
    <div className="relative flex items-center justify-center -my-4 lg:-my-6">
      <div className="animate-float w-full flex justify-center">
        <Image
          src="/images/hero-civic-hub.webp"
          alt="Civitas Lens isometric city illustration showing voice-first civic grievance reporting"
          width={985}
          height={1024}
          priority
          className="relative w-full max-w-[360px] sm:max-w-[420px] lg:max-w-[500px] xl:max-w-[540px] h-auto object-contain drop-shadow-sm select-none"
        />
      </div>
    </div>
  );
}

const howItWorksSteps = [
  {
    number: "01",
    id: 1,
    eyebrow: "Voice & Text",
    title: "Speak Naturally",
    description:
      "Speak or type in any Indian language or Hinglish. We automatically understand your language and how urgent your problem is.",
    icon: Mic,
  },
  {
    number: "02",
    id: 2,
    eyebrow: "Smart Check & Preview",
    title: "We Fill In the Details",
    description:
      "We find the issue type, location, and urgency for you—only asking a quick question if something is missing. You can check and edit everything before submitting.",
    icon: Sparkles,
  },
  {
    number: "03",
    id: 3,
    eyebrow: "Tracked Until Fixed",
    title: "Reviewed & Resolved",
    description:
      "Similar reports nearby are grouped together so they get fixed faster, sensitive complaints are checked by an officer, and deadlines are tracked until resolved.",
    icon: ShieldCheck,
  },
];

export default function HomePage() {
  const [activeStep, setActiveStep] = useState<number>(1);
  const processSectionRef = useRef<HTMLDivElement | null>(null);
  const [impactLevel, setImpactLevel] = useState<1 | 2 | 3>(1);
  const [isImpactPaused, setIsImpactPaused] = useState<boolean>(false);
  const [heroParallax, setHeroParallax] = useState<number>(0);
  const [heroLangIdx, setHeroLangIdx] = useState<number>(0);

  const HERO_LANG_PROMPTS = [
    { native: "हिंदी में बोलें", label: "Hindi" },
    { native: "मराठीत बोला", label: "Marathi" },
    { native: "தமிழில் பேசுங்கள்", label: "Tamil" },
    { native: "বাংলায় বলুন", label: "Bengali" },
    { native: "Speak naturally", label: "English" },
  ];

  const [footerWaveIdx, setFooterWaveIdx] = useState<number | null>(null);

  useEffect(() => {
    const timer = setInterval(() => {
      setHeroLangIdx((prev) => (prev + 1) % 5);
    }, 2600);
    return () => clearInterval(timer);
  }, []);

  const scrollToProcessStep = (stepId: number) => {
    setActiveStep(stepId);
    if (typeof window === "undefined" || window.innerWidth < 1024 || !processSectionRef.current) {
      return;
    }
    const rect = processSectionRef.current.getBoundingClientRect();
    const scrollable = rect.height - window.innerHeight;
    if (scrollable <= 0) return;
    const sectionTop = window.scrollY + rect.top;
    const ratio = stepId === 1 ? 0.05 : stepId === 2 ? 0.5 : 0.9;
    window.scrollTo({
      top: sectionTop - 64 + ratio * scrollable,
      behavior: "smooth",
    });
  };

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

      // Lock & advance desktop #process steps on scroll
      if (window.innerWidth >= 1024 && processSectionRef.current) {
        const pRect = processSectionRef.current.getBoundingClientRect();
        const scrollable = pRect.height - window.innerHeight;
        if (scrollable > 0 && pRect.top <= 64) {
          const scrolled = Math.max(0, Math.min(scrollable, 64 - pRect.top));
          const progress = scrolled / scrollable;
          const nextStep = progress < 0.34 ? 1 : progress < 0.68 ? 2 : 3;
          setActiveStep(nextStep);
        } else if (pRect.top > 64) {
          setActiveStep(1);
        }
      }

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

  const renderProcessImage = (stepId: number) => {
    const map: Record<number, { src: string; alt: string; w: number; h: number }> = {
      1: {
        src: "/images/process-step-1.webp",
        alt: "Speak naturally in your language using voice reporting",
        w: 985,
        h: 1024,
      },
      2: {
        src: "/images/process-step-2.webp",
        alt: "AI structures your grievance with location and evidence",
        w: 985,
        h: 1024,
      },
      3: {
        src: "/images/process-step-3.webp",
        alt: "Municipal action and verified resolution",
        w: 1024,
        h: 682,
      },
    };
    const img = map[stepId] ?? map[1];
    return (
      <div key={`process-img-${stepId}`} className="w-full flex items-center justify-center animate-fade-slide">
        <Image
          src={img.src}
          alt={img.alt}
          width={img.w}
          height={img.h}
          className="w-full max-w-[260px] sm:max-w-[320px] lg:max-w-[600px] xl:max-w-[640px] lg:max-h-[500px] h-auto object-contain drop-shadow-sm select-none"
        />
      </div>
    );
  };

  return (
    <>
      <Header />
      <main className="min-h-screen bg-[#F1F5F4] bg-watermark relative overflow-x-clip">
        {/* Hero Section */}
        <section id="hero" className="relative z-10 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-4 pb-12 sm:pt-6 sm:pb-16 lg:pt-4 lg:pb-16">
          <div className="w-full grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 items-center">
            {/* Left Column: Copy, CTAs, Social Proof */}
            <div className="lg:col-span-6 space-y-6 sm:space-y-7">
              <h1 className="font-heading text-4xl sm:text-5xl lg:text-[3.6rem] font-extrabold tracking-tight text-[#0F172A] leading-[1.08]">
                Where every voice{" "}
                <span className="block sm:inline text-[#F97316] italic font-extrabold">
                  shapes the city.
                </span>
              </h1>

              <p className="font-body text-base sm:text-lg text-[#475569] leading-relaxed max-w-xl">
                Report local civic issues in your preferred language — simply by
                speaking naturally.
              </p>

              {/* Mobile-only Hero Image between subheading and buttons */}
              <div className="lg:hidden py-1 w-full max-w-[440px] sm:max-w-[540px] mx-auto">
                <HeroCivicIllustration />
              </div>

              {/* CTA Buttons + Subtle Multilingual Voice Pill */}
              <div className="flex flex-wrap items-center gap-3 pt-1">
                <Link
                  href="/report"
                  prefetch={false}
                  className="btn-primary group px-6 py-3.5 text-sm sm:text-base rounded-full shadow-sm hover:shadow-md hover:-translate-y-0.5"
                >
                  <Mic className="w-4.5 h-4.5 text-[#F97316] transition-transform duration-200 group-hover:scale-110" />
                  <span>Report an Issue</span>
                  <ArrowRight className="w-4 h-4 transition-transform duration-200 group-hover:translate-x-1" />
                </Link>

                <a
                  href="#process"
                  className="inline-flex items-center gap-2 px-5 py-3.5 rounded-full bg-white hover:bg-[#FAFCFB] border border-[#DCE3E1] text-sm font-semibold text-[#0F172A] shadow-2xs transition-all"
                >
                  <span className="w-5 h-5 rounded-full bg-[#F1F5F9] text-[#0F172A] flex items-center justify-center">
                    <Play className="w-2.5 h-2.5 fill-current ml-0.5" />
                  </span>
                  <span>Watch How It Works</span>
                </a>
              </div>

              {/* Subtle Multilingual Voice Preview */}
              <div className="flex flex-wrap items-center gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => setHeroLangIdx((prev) => (prev + 1) % HERO_LANG_PROMPTS.length)}
                  title="Click to preview supported Indian languages"
                  className="inline-flex items-center gap-2.5 px-3.5 py-2 rounded-full bg-white/90 hover:bg-white border border-[#DCE3E1] text-xs text-[#475569] shadow-2xs transition-all cursor-pointer select-none"
                >
                  <span className="inline-flex items-center gap-[2.5px] h-3.5" aria-hidden="true">
                    <span className="w-[2.5px] h-2 rounded-full bg-[#334155] animate-voice-wave" />
                    <span
                      className="w-[2.5px] h-3.5 rounded-full bg-[#F97316] animate-voice-wave"
                      style={{ animationDelay: "150ms" }}
                    />
                    <span
                      className="w-[2.5px] h-2.5 rounded-full bg-[#0F172A] animate-voice-wave"
                      style={{ animationDelay: "300ms" }}
                    />
                    <span
                      className="w-[2.5px] h-2 rounded-full bg-[#334155] animate-voice-wave"
                      style={{ animationDelay: "450ms" }}
                    />
                  </span>
                  <span key={heroLangIdx} className="font-medium text-[#0F172A] animate-fade-slide">
                    &ldquo;{HERO_LANG_PROMPTS[heroLangIdx].native}&rdquo;
                  </span>
                  <span className="text-[10px] font-mono uppercase tracking-wider text-[#475569]">
                    {HERO_LANG_PROMPTS[heroLangIdx].label}
                  </span>
                </button>
                <span className="text-xs text-[#475569]">
                  Auto-detect across all Indian languages
                </span>
              </div>
            </div>

            {/* Right Column: Theme Civic Illustration with subtle scroll parallax (Desktop) */}
            <div
              className="hidden lg:block lg:col-span-6 transition-transform duration-150 ease-out"
              style={{ transform: `translateY(${heroParallax}px)` }}
            >
              <HeroCivicIllustration />
            </div>
          </div>
        </section>

        {/* 4-Card Quick Features + 2-Card Split Showcase (Reference Layout) */}
        <section className="relative z-10 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pb-10 space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {[
              {
                href: "/report",
                title: "Speak in Any Language",
                desc: "Report in your language or code-mixed Hinglish.",
                icon: Mic,
                iconBg: "bg-[#F1F5F9] text-[#0F172A]",
              },
              {
                href: "/my-reports",
                title: "Track Your Grievance",
                desc: "Get real-time updates on your complaint.",
                icon: MapPin,
                iconBg: "bg-[#ECFDF5] text-[#059669]",
              },
              {
                href: "#process",
                title: "Faster Resolution",
                desc: "Help your city become better, together.",
                icon: Zap,
                iconBg: "bg-[#FFF7ED] text-[#F97316]",
              },
              {
                href: "#impact",
                title: "Be a Responsible Citizen",
                desc: "Together for a cleaner, greener city.",
                icon: ShieldCheck,
                iconBg: "bg-[#F1F5F9] text-[#334155]",
              },
            ].map((card) => {
              const Icon = card.icon;
              return (
                <Link
                  key={card.title}
                  href={card.href}
                  className="group bg-white rounded-2xl border border-[#DCE3E1] p-4 sm:p-5 shadow-2xs hover:shadow-card-hover hover:-translate-y-0.5 transition-all flex items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-3.5 min-w-0">
                    <span
                      className={`w-11 h-11 rounded-full flex items-center justify-center shrink-0 ${card.iconBg}`}
                    >
                      <Icon className="w-5 h-5" />
                    </span>
                    <div className="min-w-0">
                      <h3 className="text-sm font-bold text-[#0F172A] leading-snug">
                        {card.title}
                      </h3>
                      <p className="text-xs text-[#475569] mt-0.5 line-clamp-2">
                        {card.desc}
                      </p>
                    </div>
                  </div>
                  <ArrowRight className="w-4 h-4 text-[#475569] group-hover:text-[#0F172A] group-hover:translate-x-0.5 transition-all shrink-0" />
                </Link>
              );
            })}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Left Split Card: Report Issues Like */}
            <div className="lg:col-span-6 bg-white rounded-3xl border border-[#DCE3E1] p-6 sm:p-8 shadow-2xs flex flex-col sm:flex-row items-start sm:items-center justify-between gap-6">
              <div className="space-y-3 max-w-sm">
                <div className="inline-flex items-center gap-2 text-xs font-semibold text-[#475569]">
                  <span className="w-4 h-0.5 bg-[#F97316] rounded-full" />
                  <span>Report Issues Like...</span>
                </div>
                <h2 className="font-heading text-2xl sm:text-3xl font-extrabold text-[#0F172A] leading-tight">
                  Garbage, Potholes, Drains &amp; More
                </h2>
                <p className="text-xs sm:text-sm text-[#475569] leading-relaxed">
                  From potholes to street lights — no issue is too small when it comes to your city.
                </p>
                <div className="pt-1">
                  <Link
                    href="/report"
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-[#0F172A] hover:bg-[#1E293B] text-white text-xs font-semibold transition-colors"
                  >
                    <span>Report This Issue</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </Link>
                </div>
              </div>

              <div className="flex items-center gap-3 self-center sm:self-auto shrink-0">
                <div className="w-16 h-16 rounded-2xl bg-[#F1F5F9] border border-[#CBD5E1] flex items-center justify-center text-[#0F172A] -rotate-3 shadow-2xs">
                  <Trash2 className="w-7 h-7" />
                </div>
                <div className="w-16 h-16 rounded-2xl bg-[#F1F5F4] border border-[#DCE3E1] flex items-center justify-center text-[#0F172A] translate-y-1 shadow-2xs">
                  <MapPin className="w-7 h-7 text-[#334155]" />
                </div>
                <div className="w-16 h-16 rounded-2xl bg-[#FFF7ED] border border-[#FED7AA] flex items-center justify-center text-[#F97316] rotate-3 shadow-2xs">
                  <Droplets className="w-7 h-7" />
                </div>
              </div>
            </div>

            {/* Right Split Card: Citizen Safeguards (unique info not shown elsewhere) */}
            <div className="lg:col-span-6 rounded-3xl bg-[#0F172A] text-white p-6 sm:p-8 border border-white/10 shadow-md flex flex-col justify-between gap-5">
              <div className="space-y-2">
                <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/10 border border-white/15 text-xs font-medium text-[#E2E8F0]">
                  <span className="w-2 h-2 rounded-full bg-[#059669]" />
                  <span>Built-In Safeguards</span>
                </div>
                <h2 className="font-heading text-xl sm:text-2xl font-bold text-white tracking-tight">
                  Private, two-way &amp; accountable.
                </h2>
              </div>

              <div className="divide-y divide-white/10">
                {[
                  {
                    icon: ShieldCheck,
                    title: "Masked Identity & Sensitive Review",
                    detail: "Contact details stay masked; sensitive reports always route to human review.",
                  },
                  {
                    icon: MessageSquare,
                    title: "Direct Officer Clarifications",
                    detail: "Reply right inside your report thread if municipal teams need extra details.",
                  },
                  {
                    icon: Radio,
                    title: "Dispute & Reopen Guarantee",
                    detail: "If field work isn't resolved properly, dispute and reopen with one tap.",
                  },
                ].map((item) => {
                  const ItemIcon = item.icon;
                  return (
                    <div
                      key={item.title}
                      className="py-3 first:pt-1 last:pb-1 flex items-start gap-3.5"
                    >
                      <span className="w-8 h-8 rounded-xl bg-white/[0.07] border border-white/10 flex items-center justify-center shrink-0 text-[#F97316] mt-0.5">
                        <ItemIcon className="w-4 h-4" />
                      </span>
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-white leading-snug">
                          {item.title}
                        </p>
                        <p className="text-xs text-[#94A3B8] mt-0.5 leading-relaxed">
                          {item.detail}
                        </p>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </section>

        {/* ====================================================== */}
        {/* HOW IT WORKS — Interactive Split Stage                 */}
        {/* ====================================================== */}
        <section
          id="process"
          data-reveal=""
          className="reveal-section relative z-10 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-16 sm:py-24 lg:pt-20 lg:pb-0 lg:mb-28"
        >
          {/* Editorial Header */}
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-6 pb-10 border-b border-[#DCE3E1]">
            <div className="space-y-3 max-w-2xl">
              <span className="text-xs font-mono font-semibold uppercase tracking-[0.2em] text-[#475569]">
                01 / The Process
              </span>
              <h2 className="font-heading text-4xl sm:text-5xl font-bold tracking-tight text-[#0F172A] leading-[1.08]">
                From raw emotion{" "}
                <span className="italic font-normal text-[#F97316]">
                  to civic action.
                </span>
              </h2>
            </div>
            <p className="font-body text-sm sm:text-base text-[#475569] max-w-sm leading-relaxed">
              No bureaucratic forms. Speak for 10 seconds and watch AI translate
              urgency into an actionable municipal ticket.
            </p>
          </div>

          {/* Mobile Layout: Step Content -> Step Visual stacked for each step */}
          <div className="mt-8 space-y-8 lg:hidden">
            {howItWorksSteps.map((step) => (
              <div key={step.id} className="space-y-4">
                <div className="rounded-2xl bg-white border border-[#DCE3E1] p-5 flex items-start gap-4">
                  <span className="font-heading text-2xl font-bold leading-none text-brand-500">
                    {step.number}
                  </span>
                  <div className="flex-1 space-y-1">
                    <span className="text-[11px] font-mono uppercase tracking-widest text-gray-400">
                      {step.eyebrow}
                    </span>
                    <h3 className="font-heading text-lg font-bold text-gray-900">
                      {step.title}
                    </h3>
                    <p className="font-body text-sm leading-relaxed text-gray-600">
                      {step.description}
                    </p>
                  </div>
                </div>

                <div className="py-2 flex items-center justify-center">
                  {renderProcessImage(step.id)}
                </div>
              </div>
            ))}
          </div>

          {/* Desktop Layout: Scroll-Locked Centered Split Stage */}
          <div ref={processSectionRef} className="hidden lg:block relative h-[200vh]">
            <div className="sticky top-16 h-[calc(100vh-4rem)] flex items-center">
              <div className="w-full grid lg:grid-cols-12 gap-12 items-center">
            {/* Left: Stacked Numbered Steps */}
            <div className="lg:col-span-5 flex flex-col divide-y divide-[#DCE3E1] border-y border-[#DCE3E1]">
              {howItWorksSteps.map((step) => {
                const isSelected = activeStep === step.id;
                return (
                  <button
                    key={step.id}
                    type="button"
                    onClick={() => scrollToProcessStep(step.id)}
                    className={`w-full text-left py-6 px-4 transition-all duration-300 group flex items-start gap-5 ${isSelected
                        ? "bg-gradient-to-r from-transparent via-white/95 to-transparent"
                        : "hover:bg-gradient-to-r hover:from-transparent hover:via-white/50 hover:to-transparent"
                      }`}
                  >
                    <span
                      className={`font-heading text-3xl font-bold leading-none transition-colors duration-300 ${isSelected
                        ? "text-brand-500"
                        : "text-gray-300 group-hover:text-brand-300"
                        }`}
                    >
                      {step.number}
                    </span>

                    <div className="flex-1 space-y-1">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-mono uppercase tracking-widest text-gray-400">
                          {step.eyebrow}
                        </span>
                        <ArrowRight
                          className={`w-4 h-4 transition-all duration-300 ${isSelected
                            ? "text-brand-500 translate-x-0 opacity-100"
                            : "text-gray-300 -translate-x-2 opacity-0 group-hover:opacity-60 group-hover:translate-x-0"
                            }`}
                        />
                      </div>
                      <h3
                        className={`font-heading text-xl font-bold transition-colors ${isSelected ? "text-gray-900" : "text-gray-600 group-hover:text-gray-900"
                          }`}
                      >
                        {step.title}
                      </h3>
                      <p
                        className={`font-body text-sm leading-relaxed transition-all duration-300 ${isSelected ? "text-gray-600" : "text-gray-500"
                          }`}
                      >
                        {step.description}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Right: Clean Step Illustration (no box) */}
            <div className="lg:col-span-7 flex items-center justify-center min-h-[380px]">
              {renderProcessImage(activeStep)}
            </div>
              </div>
            </div>
          </div>
        </section>

        {/* ============================================================== */}
        {/* 02 / WHY CIVITAS LENS — Dark Slate Comparison Table            */}
        {/* ============================================================== */}
        <section
          id="compare"
          data-reveal=""
          className="reveal-section relative z-10 w-full bg-[#0F172A] text-white py-20 sm:py-24 border-y border-white/10 overflow-hidden"
        >
          <div className="relative z-10 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-6 pb-8 border-b border-white/10 mb-12">
              <div className="space-y-3 max-w-2xl">
                <span className="text-xs font-mono font-semibold uppercase tracking-[0.2em] text-[#F97316]">
                  02 / Why Civitas Lens
                </span>
                <h2 className="font-heading text-4xl sm:text-5xl font-bold tracking-tight text-white leading-[1.08]">
                  Built for voices,{" "}
                  <span className="italic font-normal text-[#F97316]">
                    not just forms.
                  </span>
                </h2>
              </div>
              <p className="font-body text-sm sm:text-base text-[#94A3B8] max-w-sm leading-relaxed">
                A direct capability comparison between Civitas Lens and
                traditional government grievance portals.
              </p>
            </div>

            {/* Clean Bordered 2-Column Comparison Table */}
            <div className="rounded-3xl border border-white/10 bg-[#1E293B]/60 overflow-hidden shadow-xl">
              <div className="w-full">
                <table className="w-full text-left border-collapse table-fixed sm:table-auto">
                  <thead>
                    <tr className="border-b border-white/10 bg-[#0F172A]/80">
                      <th className="py-4 px-3 sm:py-5 sm:px-6 text-[11px] sm:text-xs font-mono uppercase tracking-wider text-[#94A3B8] w-1/2">
                        Platform Capability
                      </th>
                      <th className="py-4 px-2 sm:py-5 sm:px-6 text-center bg-white/[0.06] border-x border-white/10 w-1/4">
                        <div className="inline-flex flex-col items-center gap-1.5">
                          <CivitasLogo showText={false} size="sm" />
                          <span className="text-[11px] sm:text-xs font-bold text-white tracking-tight">
                            Civitas Lens
                          </span>
                        </div>
                      </th>
                      <th className="py-4 px-2 sm:py-5 sm:px-6 text-center w-1/4">
                        <div className="inline-flex flex-col items-center gap-1.5">
                          <span className="w-7 h-7 rounded-lg bg-white/10 border border-white/10 flex items-center justify-center text-[#CBD5E1]">
                            <Building2 className="w-4 h-4" />
                          </span>
                          <span className="text-[11px] sm:text-xs font-semibold text-[#94A3B8]">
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
                          className="hover:bg-white/[0.03] transition-colors"
                        >
                          <td className="py-4 px-6">
                            <div className="flex items-center gap-3">
                              <Icon className="w-4 h-4 text-[#F97316] shrink-0" />
                              <span className="text-xs sm:text-sm font-medium text-[#E2E8F0]">
                                {row.label}
                              </span>
                            </div>
                          </td>
                          <td className="py-4 px-6 text-center bg-white/[0.04] border-x border-white/10">
                            <span className="inline-flex w-6 h-6 rounded-full bg-[#059669] text-white items-center justify-center shadow-2xs">
                              <Check className="w-3.5 h-3.5 stroke-[2.5]" />
                            </span>
                          </td>
                          <td className="py-4 px-6 text-center">
                            {row.gov ? (
                              <span className="inline-flex w-6 h-6 rounded-full bg-[#059669]/90 text-white items-center justify-center">
                                <Check className="w-3.5 h-3.5 stroke-[2.5]" />
                              </span>
                            ) : (
                              <span className="inline-flex w-6 h-6 rounded-full border border-white/20 text-[#64748B] items-center justify-center">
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
                    className={`absolute inset-0 rounded-full border-2 border-dashed transition-all duration-700 ${impactLevel === 3
                      ? "border-brand-500/75 bg-brand-500/5 scale-100 opacity-100"
                      : "border-orange-200/60 scale-90 opacity-40"
                      }`}
                  />
                  {/* Middle Ring (Active at Level 2+) */}
                  <div
                    className={`absolute inset-7 rounded-full border-2 transition-all duration-700 ${impactLevel >= 2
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
              </div>

              {/* Right: Impact Breakdown */}
              <div className="lg:col-span-7 space-y-6">
                <div className="space-y-2.5">
                  <h2 className="font-heading text-3xl sm:text-4xl lg:text-5xl font-bold text-gray-900 leading-[1.1]">
                    One report.{" "}
                    <span className="italic font-normal text-brand-500">
                      Faster city action.
                    </span>
                  </h2>
                  <p className="text-sm sm:text-base text-gray-600 leading-relaxed max-w-xl">
                    When neighbours report the same street issue, their voices combine automatically to raise priority.
                  </p>
                </div>

                {/* 3 Impact Tiers */}
                <div className="space-y-3">
                  {[
                    {
                      lvl: 1 as const,
                      title: "You Report",
                      badge: "5 sec",
                      desc: "Speak in your language and get an instant tracking ID.",
                    },
                    {
                      lvl: 2 as const,
                      title: "Neighbours Join (150m)",
                      badge: "3x Priority",
                      desc: "Nearby reports merge into one shared incident so nothing gets lost.",
                    },
                    {
                      lvl: 3 as const,
                      title: "Priority Dispatch",
                      badge: "Fast Track",
                      desc: "Combined urgency moves your street to the top of the officer queue.",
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
                        className={`w-full text-left rounded-2xl p-4 border transition-all duration-300 flex items-start gap-3.5 ${active
                          ? "bg-white border-brand-400 shadow-card-hover ring-2 ring-brand-500/15"
                          : "bg-white/60 border-orange-100 hover:bg-white"
                          }`}
                      >
                        <span
                          className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 mt-0.5 transition-colors ${active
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
                              className={`text-[10px] font-semibold px-2.5 py-0.5 rounded-full ${active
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

        {/* Subtle Single-Line Vision Section (matching Overview tab header) */}
        <section
          id="vision"
          data-reveal=""
          className="reveal-section relative z-10 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pb-10 pt-2"
        >
          <div className="relative overflow-hidden rounded-2xl bg-gradient-to-r from-[#F1F5F9] via-white to-[#F8FAFC] border border-[#DCE3E1] px-6 py-8 sm:px-10 sm:py-12 md:min-h-[220px] lg:min-h-[250px] flex flex-col justify-center">
            <div className="relative z-10 max-w-2xl md:pr-24 space-y-2.5">
              <span className="inline-flex items-center gap-2 text-xs font-mono font-semibold uppercase tracking-[0.2em] text-[#475569]">
                <span className="w-1.5 h-1.5 rounded-full bg-[#F97316]" />
                Our Vision
              </span>
              <p className="font-heading text-3xl sm:text-4xl lg:text-[2.5rem] font-bold text-[#0F172A] tracking-tight leading-[1.14]">
                A city where every street voice is{" "}
                <span className="italic font-semibold text-[#F97316]">
                  heard, prioritized, and resolved.
                </span>
              </p>
            </div>

            <div className="mt-4 -mr-8 -mb-8 self-end w-[110%] max-w-[380px] md:mt-0 md:mr-0 md:mb-0 md:w-[400px] lg:w-[480px] xl:w-[520px] md:max-w-none md:absolute md:-right-12 md:-bottom-10 lg:-right-14 lg:-bottom-12 pointer-events-none">
              <Image
                src="/images/overview-civic-campus.webp"
                alt="Civitas Lens civic campus vision"
                width={973}
                height={474}
                className="w-full h-auto object-contain select-none drop-shadow-sm"
              />
            </div>
          </div>
        </section>

        {/* Minimal Relevant Footer with Interactive Visualizer, Scroll-to-Top & Big Wordmark */}
        <footer className="relative z-10 bg-[#0F172A] text-[#CBD5E1] mt-4">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-10 pb-6 space-y-6">
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-6 gap-y-8">
              <div className="col-span-2 sm:col-span-1 space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <div className="inline-flex items-center gap-2.5">
                    <CivitasLogo showText={false} size="sm" />
                    <span className="font-heading text-lg font-bold text-white">
                      Civitas Lens
                    </span>
                  </div>

                  {/* Mobile-only Creative Orbital Scroll-to-Top Icon Button */}
                  <button
                    type="button"
                    onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}
                    aria-label="Scroll to top"
                    title="Back to top"
                    className="sm:hidden group relative inline-flex items-center justify-center w-11 h-11 rounded-2xl bg-white/[0.05] border border-white/15 hover:border-[#F97316]/60 hover:bg-[#F97316] transition-all duration-300"
                  >
                    <span
                      aria-hidden="true"
                      className="absolute -inset-1 rounded-[18px] border border-dashed border-[#F97316]/35 group-hover:rotate-90 group-hover:border-[#F97316]/70 transition-all duration-700"
                    />
                    <span className="relative w-4 h-4 overflow-hidden flex items-center justify-center">
                      <ArrowUp className="w-4 h-4 text-[#F97316] group-hover:text-white transition-all duration-300 group-hover:-translate-y-5" />
                      <ArrowUp className="w-4 h-4 text-white absolute translate-y-5 transition-all duration-300 group-hover:translate-y-0" />
                    </span>
                  </button>
                </div>
                <p className="text-xs text-[#94A3B8] leading-relaxed max-w-xs">
                  Where every voice shapes the city. Multilingual, voice-first civic issue reporting and transparent ward tracking.
                </p>
              </div>

              <div className="space-y-2.5">
                <h4 className="text-[11px] font-semibold uppercase tracking-wider text-[#94A3B8]">
                  Citizen Portal
                </h4>
                <ul className="space-y-1.5 text-xs text-[#CBD5E1]">
                  <li>
                    <Link href="/" className="hover:text-[#F97316] transition-colors">
                      Home
                    </Link>
                  </li>
                  <li>
                    <Link href="/report" className="hover:text-[#F97316] transition-colors">
                      Report an Issue
                    </Link>
                  </li>
                  <li>
                    <Link href="/my-reports" className="hover:text-[#F97316] transition-colors">
                      My Reports &amp; Tracking
                    </Link>
                  </li>
                  <li>
                    <Link href="/profile" className="hover:text-[#F97316] transition-colors">
                      Profile &amp; Preferences
                    </Link>
                  </li>
                </ul>
              </div>

              <div className="flex items-start justify-between gap-4">
                <div className="space-y-2.5">
                  <h4 className="text-[11px] font-semibold uppercase tracking-wider text-[#94A3B8]">
                    Capabilities
                  </h4>
                  <ul className="space-y-1.5 text-xs text-[#94A3B8]">
                    <li>Auto-Detect Indian Languages</li>
                    <li>150m Geo-Clustering &amp; Priority</li>
                    <li>Evidence Photos &amp; GPS Pin</li>
                    <li>Printable Official A4 Summary</li>
                  </ul>
                </div>

                {/* Desktop Creative Orbital Scroll-to-Top Icon Button */}
                <button
                  type="button"
                  onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}
                  aria-label="Scroll to top"
                  title="Back to top"
                  className="hidden sm:inline-flex group relative flex-col items-center justify-center w-12 h-14 rounded-2xl bg-white/[0.05] border border-white/15 hover:border-[#F97316]/70 hover:bg-[#F97316] hover:shadow-[0_0_24px_rgba(249,115,22,0.35)] transition-all duration-300 shrink-0"
                >
                  <span
                    aria-hidden="true"
                    className="absolute -inset-1 rounded-[20px] border border-dashed border-[#F97316]/30 group-hover:border-[#F97316]/70 group-hover:scale-105 transition-all duration-500"
                  />
                  <span className="relative w-4 h-4 overflow-hidden flex items-center justify-center">
                    <ArrowUp className="w-4 h-4 text-[#F97316] transition-all duration-300 group-hover:-translate-y-5" />
                    <ArrowUp className="w-4 h-4 text-white absolute translate-y-5 transition-all duration-300 group-hover:translate-y-0" />
                  </span>
                  <span className="mt-1 text-[9px] font-mono font-bold tracking-widest text-[#94A3B8] group-hover:text-white transition-colors">
                    TOP
                  </span>
                </button>
              </div>
            </div>

            {/* Subtle Interactive Continuous Voice Visualizer (above divider line) */}
            <div
              className="py-4 flex items-center justify-between gap-[2px] sm:gap-[3px] h-[72px] cursor-pointer select-none"
              aria-hidden="true"
              onMouseLeave={() => setFooterWaveIdx(null)}
              onMouseMove={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
                setFooterWaveIdx(Math.round(ratio * 71));
              }}
            >
              {Array.from({ length: 72 }, (_, i) => {
                const baseHeights = [22, 34, 48, 28, 62, 40, 74, 32, 54, 42, 68, 30, 50, 78, 38, 58, 26, 46, 66, 36];
                const base = baseHeights[i % baseHeights.length];
                const dist = footerWaveIdx === null ? 99 : Math.abs(footerWaveIdx - i);
                const hoverBoost = dist === 0 ? 46 : dist <= 2 ? 32 : dist <= 4 ? 18 : dist <= 6 ? 8 : 0;
                const heightPct = Math.min(100, base + hoverBoost);
                const isHot = dist <= 3;

                return (
                  <span
                    key={i}
                    className={`flex-1 max-w-[3px] rounded-full transition-all duration-200 ease-out animate-voice-wave ${
                      isHot
                        ? "bg-[#F97316] shadow-[0_0_8px_rgba(249,115,22,0.55)]"
                        : "bg-white/15"
                    }`}
                    style={{
                      height: `${heightPct}%`,
                      animationDelay: `${(i % 12) * 120}ms`,
                      animationDuration: isHot ? "0.9s" : "1.8s",
                    }}
                  />
                );
              })}
            </div>

            {/* Compact Bottom Copyright & Tagline Bar */}
            <div className="pt-5 border-t border-white/10 flex flex-row items-center justify-between gap-2 text-[10px] sm:text-xs text-[#94A3B8]">
              <p>© {new Date().getFullYear()} Civitas Lens. All rights reserved.</p>
              <p className="italic text-[#CBD5E1] text-right">Where every voice shapes the city.</p>
            </div>

            {/* Oversized Editorial Footer Wordmark */}
            <div className="pt-1 w-full overflow-hidden select-none" aria-hidden="true">
              <p className="w-full font-heading font-extrabold tracking-[-0.02em] text-center leading-[0.88] whitespace-nowrap text-[clamp(2.5rem,13.4vw,10.5rem)]">
                <span className="text-white/15">CIVITAS </span>
                <span className="text-[#F97316]/35">LENS</span>
              </p>
            </div>
          </div>
        </footer>
      </main>
    </>
  );
}
