"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState, useEffect, useRef } from "react";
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
  Search,
} from "lucide-react";
import { CivitasLogo } from "@/components/ui/CivitasLogo";
import { SignOutConfirmModal } from "@/components/ui/SignOutConfirmModal";
import {
  getCurrentUser,
  logoutUser,
  AUTH_CHANGE_EVENT,
  type AuthUser,
} from "@/lib/auth/auth";

const citizenNavLinks = [
  { href: "/", label: "Home", icon: Home },
  { href: "/report", label: "Report Issue", icon: Mic },
  { href: "/my-reports", label: "My Reports", icon: FileText },
  { href: "/track", label: "Track Report", icon: Search },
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
      className={`inline-flex items-center justify-between gap-[1px] sm:gap-[3.5px] px-2 sm:px-5 py-1.5 sm:py-2 rounded-full bg-cream-100 border border-gray-200/80 shadow-sm h-7 sm:h-9 shrink-0 ${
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
                ? "bg-brand-600 scale-y-110 animate-pulse"
                : isFilled
                ? "bg-brand-500"
                : "bg-gray-300"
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

export default function Header() {
  const pathname = usePathname();
  const router = useRouter();
  const [user, setUser] = useState<AuthUser | null>(null);
  const [showProfileMenu, setShowProfileMenu] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [showSignOutConfirm, setShowSignOutConfirm] = useState(false);
  const [scrollProgress, setScrollProgress] = useState(0);
  const menuRef = useRef<HTMLDivElement | null>(null);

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
    const syncAuth = () => {
      const current = getCurrentUser();
      setUser(current);
      // If admin is logged in and visits a citizen route, redirect to /dashboard
      if (current?.role === "admin" && !pathname?.startsWith("/dashboard")) {
        router.replace("/dashboard");
      }
    };
    syncAuth();
    window.addEventListener(AUTH_CHANGE_EVENT, syncAuth);
    return () => window.removeEventListener(AUTH_CHANGE_EVENT, syncAuth);
  }, [pathname, router]);

  useEffect(() => {
    setMobileMenuOpen(false);
  }, [pathname]);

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
  if (isDashboard || isLogin) return null;

  const handleConfirmLogout = () => {
    logoutUser();
    setShowSignOutConfirm(false);
    setShowProfileMenu(false);
    window.location.assign("/login");
  };

  return (
    <>
    <header className="sticky top-0 z-50 bg-white/80 backdrop-blur-md border-b border-gray-100">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex items-center justify-between gap-2 h-16">
          {/* Logo */}
          <Link href="/" className="flex items-center shrink-0">
            <CivitasLogo size="md" />
          </Link>

          {/* Center: Citizen Nav when signed in as user, OR Audio Scroll Pill when signed out */}
          {user?.role === "user" ? (
            <nav className="hidden md:flex items-center gap-8">
              {citizenNavLinks.map((link) => (
                <Link
                  key={link.href}
                  href={link.href}
                  prefetch={false}
                  className={`text-sm font-medium transition-colors ${
                    pathname === link.href
                      ? "text-brand-500"
                      : "text-gray-600 hover:text-gray-900"
                  }`}
                >
                  {link.label}
                </Link>
              ))}
            </nav>
          ) : (
            <div className="flex items-center justify-center">
              <ScrollAudioPill progress={scrollProgress} wide />
            </div>
          )}

          {/* Right side: Audio Pill beside profile icon (if signed in) + Profile or Sign In */}
          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            {user?.role === "user" && (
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
                    className="flex items-center gap-2.5 rounded-full py-1 pl-1 pr-1 sm:pr-2.5 hover:bg-cream-200 transition-colors"
                  >
                    <div className="w-9 h-9 rounded-full bg-gray-900 text-white flex items-center justify-center text-sm font-semibold">
                      {user.initial}
                    </div>
                    <span className="hidden sm:inline text-sm font-medium text-gray-800">
                      {user.name}
                    </span>
                  </button>

                  {showProfileMenu && (
                    <div className="absolute right-0 mt-2 w-56 bg-white rounded-2xl shadow-lg border border-gray-100 py-2 z-50">
                      <div className="px-4 py-2 border-b border-gray-100">
                        <p className="text-sm font-semibold text-gray-900">{user.name}</p>
                        <p className="text-xs text-gray-500 truncate">{user.email}</p>
                        <span className="inline-flex items-center gap-1 mt-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-brand-50 text-brand-700">
                          <User className="w-3 h-3" />
                          Citizen Account
                        </span>
                      </div>
                      <Link
                        href="/profile"
                        onClick={() => setShowProfileMenu(false)}
                        className="w-full flex items-center gap-2 px-4 py-2.5 text-sm text-gray-700 hover:bg-cream-200 transition-colors"
                      >
                        <Settings className="w-4 h-4 text-gray-500" />
                        <span>Profile &amp; Settings</span>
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
                {user.role === "user" && (
                  <button
                    type="button"
                    onClick={() => setMobileMenuOpen((prev) => !prev)}
                    aria-label={mobileMenuOpen ? "Close navigation menu" : "Open navigation menu"}
                    aria-expanded={mobileMenuOpen}
                    className="md:hidden p-2 rounded-xl text-gray-700 hover:bg-cream-200 transition-colors"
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
      {user?.role === "user" && (
        <div
          aria-hidden={!mobileMenuOpen}
          className={`md:hidden fixed inset-0 z-[60] bg-cream-100 bg-watermark flex flex-col transition-all duration-300 ease-out overflow-hidden ${
            mobileMenuOpen
              ? "opacity-100 translate-y-0 pointer-events-auto"
              : "opacity-0 -translate-y-4 pointer-events-none"
          }`}
        >
          {/* Warm editorial ambient glow */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -top-24 -right-24 w-72 h-72 rounded-full bg-brand-500/10 blur-3xl"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -bottom-24 -left-24 w-72 h-72 rounded-full bg-amber-400/10 blur-3xl"
          />

          {/* Top Bar inside Full-Screen Menu */}
          <div className="relative z-10 h-16 px-4 flex items-center justify-between border-b border-orange-200/70 bg-white/90 backdrop-blur-sm">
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
              className="p-2 rounded-xl bg-cream-200/80 text-gray-800 hover:bg-brand-500 hover:text-white transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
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

              {citizenNavLinks.map((link, idx) => {
                const Icon = link.icon;
                const isActive = pathname === link.href;
                return (
                  <Link
                    key={link.href}
                    href={link.href}
                    prefetch={false}
                    onClick={() => setMobileMenuOpen(false)}
                    style={{
                      transitionDelay: mobileMenuOpen ? `${idx * 45}ms` : "0ms",
                    }}
                    className={`flex items-center justify-between px-4 py-3.5 rounded-2xl text-base font-medium transition-all duration-300 ${
                      mobileMenuOpen
                        ? "opacity-100 translate-x-0"
                        : "opacity-0 -translate-x-3"
                    } ${
                      isActive
                        ? "bg-brand-500 text-white shadow-md shadow-brand-500/20 font-semibold"
                        : "bg-white text-gray-900 hover:bg-cream-200 border border-orange-100 shadow-sm"
                    }`}
                  >
                    <span className="flex items-center gap-3.5">
                      <span
                        className={`w-9 h-9 rounded-xl flex items-center justify-center ${
                          isActive
                            ? "bg-white/20 text-white"
                            : "bg-brand-50 text-brand-500"
                        }`}
                      >
                        <Icon className="w-4.5 h-4.5" />
                      </span>
                      <span>{link.label}</span>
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
              <div className="bg-gray-950 text-white rounded-2xl p-4 shadow-lg border border-gray-800 space-y-3">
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
                Speak naturally. Be understood better.
              </p>
            </div>
          </nav>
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
