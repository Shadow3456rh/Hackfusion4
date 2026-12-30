"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState, useEffect, useLayoutEffect, useRef } from "react";
import {
  LogOut,
  LogIn,
  User,
  Settings,
  Menu,
  X,
  Home,
  Mic,
  FileText,
  Bell,
  MessageSquareMore,
  ArrowRight,
} from "lucide-react";
import { CivitasLogo } from "@/components/ui/CivitasLogo";
import { UserAvatar } from "@/components/ui/UserAvatar";
import { SignOutConfirmModal } from "@/components/ui/SignOutConfirmModal";
import {
  extractOfficerInfoRequest,
  type InfoRequestReportInput,
} from "@/components/ui/OfficerInfoRequestCard";
import {
  AUTH_CHANGE_EVENT,
  getClientAuthUser,
  signOutSupabase,
  type ClientAuthUser,
} from "@/lib/auth/client-auth";
import {
  getDefaultHomeForRole,
  getRoleDisplayLabel,
  isOfficerRole,
  isStaffRole,
} from "@/lib/auth/roles";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";

const citizenNavLinks = [
  { href: "/", label: "Home", icon: Home },
  { href: "/report", label: "Report Issue", icon: Mic },
  { href: "/my-reports", label: "My Reports", icon: FileText },
];

const AUDIO_PILL_HEIGHTS = [
  38, 62, 85, 48, 100, 72, 42, 90, 60, 96, 50, 80, 44, 68,
  54, 88, 40, 92, 64, 76, 46, 98, 58, 82, 36, 70, 52, 64,
];

function ScrollAudioPill({
  progress,
  wide = false,
}: {
  progress: number;
  wide?: boolean;
}) {
  return (
    <div
      className={`hidden min-[400px]:inline-flex items-center justify-between gap-[1px] sm:gap-[3.5px] px-2 sm:px-5 py-1.5 sm:py-2 rounded-full bg-[#E1EFEC] border border-[#DCE3E1] shadow-2xs h-7 sm:h-9 shrink-0 ${
        wide ? "w-24 sm:w-64" : "w-24 sm:w-48"
      }`}
      title={`Scroll progress: ${progress}%`}
      aria-label={`Page scroll progress ${progress}%`}
    >
      {AUDIO_PILL_HEIGHTS.map((height, idx) => {
        const threshold = ((idx + 1) / AUDIO_PILL_HEIGHTS.length) * 100;
        const isFilled = progress >= threshold - 2.5;
        const isLeading =
          progress > 0 && Math.abs(progress - threshold) <= 5;

        return (
          <span
            key={idx}
            className={`w-[1.5px] sm:w-[2.5px] rounded-full transition-all duration-300 ease-out ${
              isLeading
                ? "bg-[#F97316] scale-y-110 animate-pulse"
                : isFilled
                ? "bg-[#0F172A]"
                : "bg-[#94A3B8]/65"
            }`}
            style={{
              height: `${isFilled ? Math.max(40, height) : Math.max(32, Math.round(height * 0.72))}%`,
            }}
          />
        );
      })}
    </div>
  );
}

interface PendingInfoAlert {
  reportId: string;
  trackingRef: string;
  category: string;
  question: string;
  requestedAt: string;
}

export default function Header() {
  const pathname = usePathname();
  const router = useRouter();
  const [user, setUser] = useState<ClientAuthUser | null>(null);
  const [showProfileMenu, setShowProfileMenu] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [showSignOutConfirm, setShowSignOutConfirm] = useState(false);
  const [scrollProgress, setScrollProgress] = useState(0);
  const [pendingInfoRequests, setPendingInfoRequests] = useState<PendingInfoAlert[]>([]);
  const [showInfoPopup, setShowInfoPopup] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const navLinkRefs = useRef<(HTMLAnchorElement | null)[]>([]);
  const [navIndicator, setNavIndicator] = useState<{
    left: number;
    width: number;
    visible: boolean;
  }>({ left: 0, width: 0, visible: false });

  useLayoutEffect(() => {
    const storageKey = "civitas_nav_pill_rect";
    let rafId: number | null = null;

    const updateIndicator = (animateFromPrevious: boolean) => {
      if (user?.role !== "citizen") {
        setNavIndicator((prev) => (prev.visible ? { ...prev, visible: false } : prev));
        return;
      }
      const activeIdx = citizenNavLinks.findIndex((l) => l.href === pathname);
      const activeEl = activeIdx >= 0 ? navLinkRefs.current[activeIdx] : null;
      if (!activeEl) {
        setNavIndicator((prev) => (prev.visible ? { ...prev, visible: false } : prev));
        return;
      }

      const nextRect = {
        left: activeEl.offsetLeft,
        width: activeEl.offsetWidth,
      };

      let prevRect: { left: number; width: number } | null = null;
      if (animateFromPrevious && typeof window !== "undefined") {
        try {
          const raw = window.sessionStorage.getItem(storageKey);
          if (raw) {
            const parsed = JSON.parse(raw) as { left?: number; width?: number };
            if (typeof parsed.left === "number" && typeof parsed.width === "number") {
              prevRect = { left: parsed.left, width: parsed.width };
            }
          }
          window.sessionStorage.setItem(storageKey, JSON.stringify(nextRect));
        } catch {
          // Ignore storage access errors
        }
      }

      if (
        prevRect &&
        (prevRect.left !== nextRect.left || prevRect.width !== nextRect.width)
      ) {
        setNavIndicator({ ...prevRect, visible: true });
        rafId = window.requestAnimationFrame(() => {
          setNavIndicator({ ...nextRect, visible: true });
        });
      } else {
        setNavIndicator({ ...nextRect, visible: true });
      }
    };

    updateIndicator(true);
    const onResize = () => updateIndicator(false);
    window.addEventListener("resize", onResize);
    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      window.removeEventListener("resize", onResize);
    };
  }, [pathname, user?.role, pendingInfoRequests.length]);

  useEffect(() => {
    const handleScroll = () => {
      const doc = document.documentElement;
      const scrollTop = window.scrollY || doc.scrollTop;
      const scrollHeight = doc.scrollHeight - doc.clientHeight;
      if (scrollHeight > 0) {
        setScrollProgress(
          Math.min(100, Math.max(0, Math.round((scrollTop / scrollHeight) * 100)))
        );
      } else {
        setScrollProgress(0);
      }
    };
    handleScroll();
    window.addEventListener("scroll", handleScroll, { passive: true });
    return () => window.removeEventListener("scroll", handleScroll);
  }, [pathname]);

  useEffect(() => {
    const handleOutsideClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setShowProfileMenu(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setShowProfileMenu(false);
        setMobileMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", handleOutsideClick);
    window.addEventListener("keydown", handleEsc);
    return () => {
      document.removeEventListener("mousedown", handleOutsideClick);
      window.removeEventListener("keydown", handleEsc);
    };
  }, []);

  useEffect(() => {
    let active = true;
    const syncAuth = async () => {
      const supaUser = await getClientAuthUser();
      if (!active) return;
      setUser(supaUser);
      if (
        supaUser &&
        isStaffRole(supaUser.role) &&
        !pathname?.startsWith("/dashboard") &&
        !pathname?.startsWith("/officer")
      ) {
        router.replace("/dashboard");
      }
    };
    void syncAuth();
    window.addEventListener(AUTH_CHANGE_EVENT, syncAuth);

    let unsubscribeAuth: (() => void) | undefined;
    if (
      process.env.NEXT_PUBLIC_SUPABASE_URL &&
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
    ) {
      try {
        const supabase = createSupabaseBrowserClient();
        const {
          data: { subscription },
        } = supabase.auth.onAuthStateChange(() => {
          void syncAuth();
        });
        unsubscribeAuth = () => subscription.unsubscribe();
      } catch {
        // Ignore if client env missing
      }
    }

    return () => {
      active = false;
      window.removeEventListener(AUTH_CHANGE_EVENT, syncAuth);
      unsubscribeAuth?.();
    };
  }, [pathname, router]);

  useEffect(() => {
    setMobileMenuOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (user?.role !== "citizen") {
      setPendingInfoRequests([]);
      setShowInfoPopup(false);
      return;
    }

    let active = true;
    const checkPendingRequests = async () => {
      try {
        const res = await fetch("/api/report", { cache: "no-store" });
        if (!res.ok) return;
        const json = await res.json().catch(() => null);
        if (!active || !json?.success || !Array.isArray(json.data)) return;

        const alerts: PendingInfoAlert[] = [];
        for (const item of json.data as Array<
          InfoRequestReportInput & { trackingRef?: string; category?: string }
        >) {
          const info = extractOfficerInfoRequest(item);
          if (info?.awaitingReply) {
            alerts.push({
              reportId: item.id,
              trackingRef: item.trackingRef || item.id,
              category: item.category || "Grievance",
              question: info.question,
              requestedAt: info.requestedAt,
            });
          }
        }

        setPendingInfoRequests(alerts);
        if (alerts.length > 0 && typeof window !== "undefined") {
          const fingerprint = alerts
            .map((a) => `${a.reportId}:${a.requestedAt}`)
            .sort()
            .join("|");
          try {
            const dismissed = window.sessionStorage.getItem(
              "civitas_dismissed_info_popup"
            );
            setShowInfoPopup(dismissed !== fingerprint);
          } catch {
            setShowInfoPopup(true);
          }
        } else {
          setShowInfoPopup(false);
        }
      } catch {
        // Silent background check
      }
    };

    void checkPendingRequests();
    window.addEventListener("civitas:reports-updated", checkPendingRequests);
    return () => {
      active = false;
      window.removeEventListener("civitas:reports-updated", checkPendingRequests);
    };
  }, [user?.role, pathname]);

  useEffect(() => {
    if (mobileMenuOpen) {
      document.body.style.overflow = "hidden";
    } else {
      document.body.style.overflow = "";
    }
    return () => {
      document.body.style.overflow = "";
    };
  }, [mobileMenuOpen]);

  const isDashboard = pathname?.startsWith("/dashboard");
  const isLogin = pathname?.startsWith("/login");
  const isAuthPage = pathname?.startsWith("/auth/");
  const isOnboarding = pathname?.startsWith("/onboarding");
  if (isDashboard || isLogin || isAuthPage || isOnboarding) return null;

  const handleConfirmLogout = async () => {
    await signOutSupabase();
    setShowSignOutConfirm(false);
    setShowProfileMenu(false);
    window.location.assign("/login");
  };

  const dismissInfoPopup = () => {
    setShowInfoPopup(false);
    if (typeof window !== "undefined" && pendingInfoRequests.length > 0) {
      const fingerprint = pendingInfoRequests
        .map((a) => `${a.reportId}:${a.requestedAt}`)
        .sort()
        .join("|");
      try {
        window.sessionStorage.setItem("civitas_dismissed_info_popup", fingerprint);
      } catch {
        // Ignore storage errors
      }
    }
  };

  const leadInfoAlert = pendingInfoRequests[0] ?? null;

  return (
    <>
    <header className="sticky top-0 z-50 bg-transparent">
      {/* Ultra-smooth glassmorphism layer that fades invisibly into the page */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-28 bg-gradient-to-b from-[#F1F5F4]/85 via-[#F1F5F4]/45 to-transparent backdrop-blur-md"
        style={{
          maskImage:
            "linear-gradient(to bottom, rgba(0,0,0,1) 0%, rgba(0,0,0,0.68) 38%, rgba(0,0,0,0.28) 65%, rgba(0,0,0,0.08) 85%, rgba(0,0,0,0) 100%)",
          WebkitMaskImage:
            "linear-gradient(to bottom, rgba(0,0,0,1) 0%, rgba(0,0,0,0.68) 38%, rgba(0,0,0,0.28) 65%, rgba(0,0,0,0.08) 85%, rgba(0,0,0,0) 100%)",
        }}
      />
      <div className="relative z-10 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex items-center justify-between gap-2 h-16">
          {/* Logo */}
          <Link href="/" className="flex items-center shrink-0">
            <CivitasLogo size="md" />
          </Link>

          {/* Center: Citizen Nav Pill when signed in as citizen, OR Audio Scroll Pill when signed out */}
          {user?.role === "citizen" ? (
            <nav
              aria-label="Citizen navigation"
              className="hidden md:inline-flex items-center gap-2 relative p-[3px] rounded-full bg-white border border-[#DCE3E1] shadow-2xs"
            >
              {navIndicator.visible && (
                <span
                  aria-hidden="true"
                  className="absolute top-[3px] bottom-[3px] rounded-full bg-[#0F172A] shadow-sm transition-all duration-300 ease-out pointer-events-none"
                  style={{
                    left: `${navIndicator.left}px`,
                    width: `${navIndicator.width}px`,
                  }}
                />
              )}
              {citizenNavLinks.map((link, idx) => {
                const isActive = pathname === link.href;
                const hasInfoAlert =
                  link.href === "/my-reports" && pendingInfoRequests.length > 0;
                return (
                  <Link
                    key={link.href}
                    ref={(el) => {
                      navLinkRefs.current[idx] = el;
                    }}
                    href={link.href}
                    prefetch={false}
                    className={`relative z-10 inline-flex items-center gap-1.5 px-4 py-1 rounded-full text-[13px] font-medium transition-colors duration-200 ${
                      isActive
                        ? "text-white font-semibold"
                        : "text-[#475569] hover:text-[#0F172A]"
                    }`}
                  >
                    <span>{link.label}</span>
                    {hasInfoAlert && (
                      <span
                        className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full text-[10px] font-bold leading-none ${
                          isActive
                            ? "bg-white text-[#0F172A]"
                            : "bg-[#F97316] text-white"
                        }`}
                        title={`${pendingInfoRequests.length} clarification request(s)`}
                      >
                        <Bell className="w-2.5 h-2.5 animate-pulse" />
                        <span>{pendingInfoRequests.length}</span>
                      </span>
                    )}
                  </Link>
                );
              })}
            </nav>
          ) : (
            <div className="flex items-center justify-center">
              <ScrollAudioPill progress={scrollProgress} wide />
            </div>
          )}

          {/* Right side: Audio Pill beside profile icon (if signed in) + Profile or Sign In */}
          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            {user?.role === "citizen" && (
              <div className="flex items-center">
                <ScrollAudioPill progress={scrollProgress} />
              </div>
            )}

            {user ? (
              <div className="flex items-center gap-1.5">
                <div className="relative" ref={menuRef}>
                  <button
                    type="button"
                    onClick={() => setShowProfileMenu((prev) => !prev)}
                    aria-label="Account menu"
                    className="flex items-center gap-2.5 rounded-full py-1 pl-1 pr-1 sm:pr-2.5 hover:bg-white/60 transition-colors"
                  >
                    <UserAvatar
                      name={user.name}
                      initial={user.initial}
                      avatarUrl={user.avatarUrl}
                      size="sm"
                      className="ring-2 ring-white/80 shadow-sm"
                    />
                    <div className="hidden sm:flex flex-col items-start leading-tight">
                      <span className="text-sm font-medium text-gray-800">
                        {user.name}
                      </span>
                      <span className="text-[10px] font-semibold uppercase tracking-wider text-brand-600">
                        {getRoleDisplayLabel(user.role)}
                      </span>
                    </div>
                  </button>

                  {showProfileMenu && (
                    <div className="absolute right-0 mt-2 w-60 bg-white/95 backdrop-blur-xl rounded-2xl shadow-lg border border-[#DCE3E1] py-2 z-50">
                      <div className="px-4 py-2.5 border-b border-[#DCE3E1]/70 flex items-center gap-2.5">
                        <UserAvatar
                          name={user.name}
                          initial={user.initial}
                          avatarUrl={user.avatarUrl}
                          size="sm"
                        />
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-[#0F172A] truncate">{user.name}</p>
                          <p className="text-xs text-[#475569] truncate">{user.email}</p>
                          <span className="inline-flex items-center gap-1 mt-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-[#F1F5F9] text-[#0F172A]">
                            <User className="w-3 h-3" />
                            {isStaffRole(user.role)
                              ? `${getRoleDisplayLabel(user.role)} Account`
                              : "Citizen Account"}
                          </span>
                        </div>
                      </div>
                      <Link
                        href={isStaffRole(user.role) ? getDefaultHomeForRole(user.role) : "/profile"}
                        onClick={() => setShowProfileMenu(false)}
                        className="w-full flex items-center gap-2 px-4 py-2.5 text-sm text-gray-700 hover:bg-cream-200 transition-colors"
                      >
                        <Settings className="w-4 h-4 text-gray-500" />
                        <span>
                          {isOfficerRole(user.role)
                            ? "Officer Portal"
                            : isStaffRole(user.role)
                              ? "Authority Dashboard"
                              : "Profile & Settings"}
                        </span>
                      </Link>
                      <button
                        type="button"
                        onClick={() => {
                          setShowProfileMenu(false);
                          setShowSignOutConfirm(true);
                        }}
                        className="w-full flex items-center gap-2 px-4 py-2.5 text-sm text-red-600 hover:bg-red-50 transition-colors"
                      >
                        <LogOut className="w-4 h-4" />
                        <span>Sign Out</span>
                      </button>
                    </div>
                  )}
                </div>

                {/* Mobile Hamburger Menu Button for signed-in citizen */}
                {user.role === "citizen" && (
                  <button
                    type="button"
                    onClick={() => setMobileMenuOpen((prev) => !prev)}
                    aria-label={mobileMenuOpen ? "Close navigation menu" : "Open navigation menu"}
                    aria-expanded={mobileMenuOpen}
                    className="md:hidden min-w-[44px] min-h-[44px] inline-flex items-center justify-center rounded-xl text-gray-700 hover:bg-cream-200 transition-colors"
                  >
                    {mobileMenuOpen ? (
                      <X className="w-5 h-5" />
                    ) : (
                      <Menu className="w-5 h-5" />
                    )}
                  </button>
                )}
              </div>
            ) : (
              <Link
                href="/login"
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-gray-900 text-white text-sm font-medium hover:bg-gray-800 transition-colors"
              >
                <LogIn className="w-4 h-4" />
                <span>Sign In</span>
              </Link>
            )}
          </div>
        </div>
      </div>
    </header>

      {/* Full-Screen Mobile Citizen Navigation Menu in Civitas Lens theme */}
      {user?.role === "citizen" && (
        <div
          aria-hidden={!mobileMenuOpen}
          className={`md:hidden fixed inset-0 h-dvh z-[60] bg-[#F1F5F4]/95 backdrop-blur-2xl bg-watermark flex flex-col pb-safe transition-opacity duration-500 ease-out overflow-hidden ${
            mobileMenuOpen
              ? "opacity-100 pointer-events-auto"
              : "opacity-0 pointer-events-none"
          }`}
        >
          {/* Subtle Nordic ambient glow */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -top-24 -right-24 w-72 h-72 rounded-full bg-[#0F172A]/10 blur-3xl"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -bottom-24 -left-24 w-72 h-72 rounded-full bg-brand-500/10 blur-3xl"
          />

          {/* Top Bar inside Full-Screen Menu with ultra-smooth faded glassmorphism */}
          <div className="relative z-10 shrink-0">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 top-0 h-28 bg-gradient-to-b from-[#F1F5F4]/70 via-[#F1F5F4]/30 to-transparent backdrop-blur-md"
              style={{
                maskImage:
                  "linear-gradient(to bottom, rgba(0,0,0,1) 0%, rgba(0,0,0,0.68) 38%, rgba(0,0,0,0.28) 65%, rgba(0,0,0,0.08) 85%, rgba(0,0,0,0) 100%)",
                WebkitMaskImage:
                  "linear-gradient(to bottom, rgba(0,0,0,1) 0%, rgba(0,0,0,0.68) 38%, rgba(0,0,0,0.28) 65%, rgba(0,0,0,0.08) 85%, rgba(0,0,0,0) 100%)",
              }}
            />
            <div className="relative z-10 h-16 px-4 flex items-center justify-between">
              <Link
                href="/"
                onClick={() => setMobileMenuOpen(false)}
                className="flex items-center"
              >
                <CivitasLogo size="md" />
              </Link>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                aria-label="Close navigation menu"
                className="p-2 rounded-xl bg-white/70 backdrop-blur-md text-gray-800 hover:bg-brand-500 hover:text-white transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>

          {/* Navigation Links */}
          <nav
            aria-label="Mobile citizen navigation"
            className="relative z-10 flex-1 overflow-y-auto px-5 py-6 flex flex-col justify-between gap-6"
          >
            <div className="space-y-2.5">
              <div className="px-1 pb-2">
                <p className="text-[11px] font-mono uppercase tracking-[0.18em] text-brand-600 font-semibold">
                  Citizen Portal
                </p>
                <h2 className="font-heading text-2xl font-bold text-gray-900 mt-0.5">
                  Where to <span className="italic text-brand-500 font-semibold">next?</span>
                </h2>
              </div>

              {citizenNavLinks.map((link) => {
                const Icon = link.icon;
                const isActive = pathname === link.href;
                return (
                  <Link
                    key={link.href}
                    href={link.href}
                    prefetch={false}
                    onClick={() => setMobileMenuOpen(false)}
                    className={`flex items-center justify-between px-4 py-3.5 rounded-2xl text-base font-medium transition-opacity duration-500 ease-out ${
                      mobileMenuOpen ? "opacity-100" : "opacity-0"
                    } ${
                      isActive
                        ? "bg-[#0F172A] text-white shadow-md font-semibold"
                        : "bg-white text-[#0F172A] hover:bg-[#F1F5F9] border border-[#DCE3E1] shadow-2xs"
                    }`}
                  >
                    <span className="flex items-center gap-3.5">
                      <span
                        className={`w-9 h-9 rounded-xl flex items-center justify-center ${
                          isActive
                            ? "bg-white/20 text-white"
                            : "bg-[#F1F5F9] text-[#0F172A]"
                        }`}
                      >
                        <Icon className="w-4.5 h-4.5" />
                      </span>
                      <span>{link.label}</span>
                      {link.href === "/my-reports" && pendingInfoRequests.length > 0 && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 border border-amber-300 text-[10px] font-bold">
                          <Bell className="w-3 h-3 animate-pulse" />
                          <span>{pendingInfoRequests.length}</span>
                        </span>
                      )}
                    </span>
                    <span
                      className={`text-xs ${
                        isActive ? "text-white/90" : "text-gray-400"
                      }`}
                    >
                      →
                    </span>
                  </Link>
                );
              })}
            </div>

            {/* Bottom Account Card + Editorial Tagline */}
            <div className="space-y-3">
              <div className="bg-[#0F172A] text-white rounded-2xl p-4 shadow-lg border border-white/10 space-y-3">
                <div className="flex items-center gap-3 pb-3 border-b border-gray-800">
                  <div className="w-10 h-10 rounded-full bg-brand-500 text-white flex items-center justify-center text-sm font-bold shrink-0">
                    {user.initial}
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-white truncate">
                      {user.name}
                    </p>
                    <p className="text-xs text-gray-400 truncate">{user.email}</p>
                  </div>
                </div>
                <div className="flex items-center gap-2.5">
                  <Link
                    href="/profile"
                    onClick={() => setMobileMenuOpen(false)}
                    className="flex-1 flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-xl bg-white/10 text-sm font-medium text-white hover:bg-white/15 transition-colors"
                  >
                    <Settings className="w-4 h-4 text-brand-400" />
                    <span>Profile</span>
                  </Link>
                  <button
                    type="button"
                    onClick={() => {
                      setMobileMenuOpen(false);
                      setShowSignOutConfirm(true);
                    }}
                    className="flex-1 flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-xl bg-red-500/15 text-sm font-medium text-red-300 hover:bg-red-500/25 transition-colors"
                  >
                    <LogOut className="w-4 h-4" />
                    <span>Sign Out</span>
                  </button>
                </div>
              </div>
              <p className="text-center font-heading italic text-xs text-gray-500">
                Where every voice shapes the city.
              </p>
            </div>
          </nav>
        </div>
      )}

      {user?.role === "citizen" && showInfoPopup && leadInfoAlert && (
        <div
          role="dialog"
          aria-live="polite"
          aria-label="Officer clarification request"
          className="fixed bottom-4 right-4 left-4 sm:left-auto sm:w-96 z-[70] rounded-2xl bg-white border border-[#DCE3E1] shadow-[0_20px_50px_-12px_rgba(15,23,42,0.25)] p-4 space-y-3 animate-fadeIn"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-[#FFF7ED] border border-[#FED7AA] text-[#F97316] flex items-center justify-center shrink-0">
                <MessageSquareMore className="w-4.5 h-4.5" />
              </div>
              <div>
                <p className="text-[10px] font-mono uppercase tracking-wider font-bold text-[#F97316]">
                  Officer Needs More Details
                </p>
                <p className="text-xs font-bold text-[#0F172A]">
                  {leadInfoAlert.trackingRef}
                  {pendingInfoRequests.length > 1
                    ? ` (+${pendingInfoRequests.length - 1} more)`
                    : ""}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={dismissInfoPopup}
              aria-label="Dismiss notification"
              className="p-1 rounded-lg text-[#64748B] hover:text-[#0F172A] hover:bg-[#F1F5F9] transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="rounded-xl bg-[#F8FAFC] border border-[#DCE3E1] px-3 py-2">
            <p className="text-xs text-[#0F172A] font-medium line-clamp-3 leading-relaxed">
              &ldquo;{leadInfoAlert.question}&rdquo;
            </p>
          </div>

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={dismissInfoPopup}
              className="px-3 py-1.5 rounded-xl text-xs font-semibold text-gray-600 hover:bg-gray-100 transition-colors"
            >
              Later
            </button>
            <Link
              href={`/my-reports?reportId=${encodeURIComponent(leadInfoAlert.reportId)}`}
              prefetch={false}
              onClick={dismissInfoPopup}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-[#0F172A] hover:bg-[#1E293B] text-white text-xs font-semibold transition-colors"
            >
              <span>View &amp; Reply</span>
              <ArrowRight className="w-3.5 h-3.5 text-[#F97316]" />
            </Link>
          </div>
        </div>
      )}

      <SignOutConfirmModal
        open={showSignOutConfirm}
        onConfirm={handleConfirmLogout}
        onCancel={() => setShowSignOutConfirm(false)}
      />
    </>
  );
}
