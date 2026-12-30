"use client";

import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Smartphone, LogOut, Shield } from "lucide-react";
import { CivitasLogo } from "@/components/ui/CivitasLogo";
import { VoiceLoader } from "@/components/ui/VoiceLoader";
import { PhoneVerificationCard } from "@/components/auth/PhoneVerificationCard";
import { getClientAuthUser, signOutSupabase } from "@/lib/auth/client-auth";
import { isStaffRole } from "@/lib/auth/roles";

export default function PhoneOnboardingPage() {
  const router = useRouter();
  const [checking, setChecking] = useState(true);
  const [signingOut, setSigningOut] = useState(false);

  useEffect(() => {
    let active = true;
    (async () => {
      const user = await getClientAuthUser();
      if (!active) return;
      if (!user) {
        router.replace("/login");
        return;
      }
      if (isStaffRole(user.role)) {
        router.replace("/dashboard");
        return;
      }
      setChecking(false);
    })();
    return () => {
      active = false;
    };
  }, [router]);

  const handleSignOut = async () => {
    setSigningOut(true);
    await signOutSupabase();
    window.location.assign("/login");
  };

  if (checking) {
    return (
      <div className="min-h-screen bg-[#FFFBF5] flex items-center justify-center">
        <VoiceLoader size="lg" label="Loading phone verification..." />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-cream-100 flex items-center justify-center p-4 sm:p-6 relative overflow-hidden">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-24 -left-24 w-96 h-96 rounded-full bg-brand-200/30 blur-3xl"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -bottom-24 -right-24 w-96 h-96 rounded-full bg-amber-200/30 blur-3xl"
      />

      <div className="relative z-10 w-full max-w-lg bg-white rounded-[2rem] shadow-drawer border border-orange-100/90 p-7 sm:p-9 space-y-6">
        <div className="flex items-center justify-between">
          <CivitasLogo size="md" />
          <button
            type="button"
            onClick={handleSignOut}
            disabled={signingOut}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-gray-500 hover:text-red-600 transition-colors disabled:opacity-50"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>{signingOut ? "Signing out..." : "Sign out"}</span>
          </button>
        </div>

        <div className="space-y-2">
          <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-brand-600 bg-orange-50 border border-orange-100 px-3 py-1 rounded-full">
            <Smartphone className="w-3.5 h-3.5" />
            Optional SMS Verification
          </span>
          <h1 className="font-heading text-2xl sm:text-3xl font-bold text-gray-900">
            Verify your phone number
          </h1>
          <p className="text-sm text-gray-600 leading-relaxed">
            Add your mobile number to receive grievance progress updates via SMS.
            You can also skip this for now and verify later in your profile.
          </p>
        </div>

        <PhoneVerificationCard
          allowSkip
          onVerified={() => {
            window.setTimeout(() => {
              window.location.assign("/");
            }, 600);
          }}
          onSkipped={() => {
            window.location.assign("/");
          }}
        />

        <div className="pt-3 border-t border-gray-100 flex items-start gap-2 text-[11px] text-gray-500">
          <Shield className="w-3.5 h-3.5 text-brand-500 shrink-0 mt-0.5" />
          <span>
            For sensitive grievances, your phone number is automatically masked
            from officer views and notifications.
          </span>
        </div>
      </div>
    </div>
  );
}
