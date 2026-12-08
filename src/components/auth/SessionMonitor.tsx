"use client";

import React, { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { AlertCircle, ArrowRight } from "lucide-react";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import {
  AUTH_CHANGE_EVENT,
  MANUAL_SIGNOUT_KEY,
} from "@/lib/auth/client-auth";
import { sanitizeNextPath } from "@/lib/auth/redirect";

const PROTECTED_PREFIXES = [
  "/report",
  "/my-reports",
  "/profile",
  "/dashboard",
  "/onboarding",
];

function isProtectedPath(pathname: string): boolean {
  return PROTECTED_PREFIXES.some((prefix) => pathname.startsWith(prefix));
}

function wasManualSignOutRecently(): boolean {
  if (typeof window === "undefined") return false;
  const raw = window.localStorage.getItem(MANUAL_SIGNOUT_KEY);
  if (!raw) return false;
  const ts = Number(raw);
  return Number.isFinite(ts) && Date.now() - ts < 10_000;
}

function clearLocalAuthArtifacts(): void {
  if (typeof window === "undefined") return;
  window.localStorage.removeItem("civitas_auth_user");
  window.localStorage.removeItem("civitas_citizen_prefs");
  window.localStorage.removeItem("civitas_my_reports");
  window.dispatchEvent(new Event(AUTH_CHANGE_EVENT));
}

export function SessionMonitor() {
  const pathname = usePathname();
  const wasSignedInRef = useRef(false);
  const expiredHandledRef = useRef(false);
  const [expiredLoginUrl, setExpiredLoginUrl] = useState<string | null>(null);

  useEffect(() => {
    if (
      !process.env.NEXT_PUBLIC_SUPABASE_URL ||
      !process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
    ) {
      return;
    }

    let active = true;
    const supabase = createSupabaseBrowserClient();

    const triggerSessionExpired = () => {
      if (!active || expiredHandledRef.current) return;
      if (
        window.location.pathname === "/login" ||
        window.location.pathname.startsWith("/auth/")
      ) {
        return;
      }
      expiredHandledRef.current = true;
      wasSignedInRef.current = false;
      clearLocalAuthArtifacts();

      const currentPath = `${window.location.pathname}${window.location.search}`;
      const safeReturn = sanitizeNextPath(currentPath, "/");
      const loginUrl = `/login?authError=session_expired&next=${encodeURIComponent(
        safeReturn
      )}`;
      setExpiredLoginUrl(loginUrl);

      window.setTimeout(() => {
        if (active) {
          window.location.assign(loginUrl);
        }
      }, 2200);
    };

    // Initialize current verified user state
    (async () => {
      try {
        const {
          data: { user },
        } = await supabase.auth.getUser();
        if (active && user) {
          wasSignedInRef.current = true;
          expiredHandledRef.current = false;
          if (!wasManualSignOutRecently()) {
            window.localStorage.removeItem(MANUAL_SIGNOUT_KEY);
          }
        }
      } catch {
        // Ignore network errors on passive mount check
      }
    })();

    // Multi-tab & token lifecycle listener
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      if (!active) return;

      if (session?.user) {
        wasSignedInRef.current = true;
        expiredHandledRef.current = false;
        setExpiredLoginUrl(null);
        return;
      }

      if (event === "SIGNED_OUT") {
        clearLocalAuthArtifacts();
        if (wasManualSignOutRecently()) {
          wasSignedInRef.current = false;
          if (isProtectedPath(window.location.pathname)) {
            window.location.assign("/login");
          }
          return;
        }
        if (wasSignedInRef.current) {
          triggerSessionExpired();
        }
      }
    });

    // Cross-tab manual sign-out fallback via localStorage event
    const handleStorage = (e: StorageEvent) => {
      if (e.key === MANUAL_SIGNOUT_KEY && e.newValue) {
        clearLocalAuthArtifacts();
        wasSignedInRef.current = false;
        if (isProtectedPath(window.location.pathname)) {
          window.location.assign("/login");
        }
      }
    };
    window.addEventListener("storage", handleStorage);

    // Mid-use 401 detector on same-origin API requests
    const originalFetch = window.fetch.bind(window);
    window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const response = await originalFetch(input, init);
      if (response.status === 401 && wasSignedInRef.current) {
        const reqUrl =
          typeof input === "string"
            ? input
            : input instanceof URL
              ? input.toString()
              : input.url;
        const isLocalApi =
          reqUrl.startsWith("/api/") ||
          reqUrl.startsWith(`${window.location.origin}/api/`);
        if (isLocalApi && !wasManualSignOutRecently()) {
          triggerSessionExpired();
        }
      }
      return response;
    };

    return () => {
      active = false;
      subscription.unsubscribe();
      window.removeEventListener("storage", handleStorage);
      window.fetch = originalFetch;
    };
  }, [pathname]);

  if (!expiredLoginUrl) return null;

  return (
    <div
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="session-expired-title"
      className="fixed inset-0 z-[9998] bg-gray-900/35 backdrop-blur-sm flex items-center justify-center p-4"
    >
      <div className="w-full max-w-md rounded-3xl bg-white border border-orange-200 shadow-drawer p-6 space-y-4">
        <div className="flex items-start gap-3">
          <div className="w-9 h-9 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center shrink-0">
            <AlertCircle className="w-5 h-5" />
          </div>
          <div className="space-y-1">
            <h2
              id="session-expired-title"
              className="text-base font-bold text-gray-900"
            >
              Session expired, please sign in again
            </h2>
            <p className="text-xs text-gray-600 leading-relaxed">
              Your session is no longer active. Redirecting you to sign in and
              return right back to this page...
            </p>
          </div>
        </div>

        <div className="flex justify-end">
          <a
            href={expiredLoginUrl}
            className="btn-primary px-4 py-2 text-xs font-semibold inline-flex items-center gap-1.5"
          >
            <span>Sign in again</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </a>
        </div>
      </div>
    </div>
  );
}
