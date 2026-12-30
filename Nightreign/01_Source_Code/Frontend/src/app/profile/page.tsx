"use client";

import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  User,
  Globe,
  MapPin,
  Mic,
  Lock,
  LogOut,
  CheckCircle2,
  AlertCircle,
  Save,
  Smartphone,
  ShieldCheck,
  Mail,
} from "lucide-react";
import Header from "@/components/layout/Header";
import { CivicWatermark } from "@/components/ui/CivicWatermark";
import { SignOutConfirmModal } from "@/components/ui/SignOutConfirmModal";
import { UserAvatar } from "@/components/ui/UserAvatar";
import { VoiceLoader } from "@/components/ui/VoiceLoader";
import { PhoneVerificationCard } from "@/components/auth/PhoneVerificationCard";
import type { PhoneVerificationMode } from "@/lib/auth/phone";
import {
  getClientAuthUser,
  getDefaultCitizenPreferences,
  signOutSupabase,
  type CitizenPreferences,
  type ClientAuthUser,
} from "@/lib/auth/client-auth";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { isStaffRole } from "@/lib/auth/roles";
import { mapAuthErrorMessage, validatePassword } from "@/lib/auth/validation";

export default function CitizenProfilePage() {
  const router = useRouter();
  const [authChecked, setAuthChecked] = useState(false);
  const [authUser, setAuthUser] = useState<ClientAuthUser | null>(null);

  const [prefs, setPrefs] = useState<CitizenPreferences>(
    getDefaultCitizenPreferences()
  );

  const [profileFeedback, setProfileFeedback] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [updatingPassword, setUpdatingPassword] = useState(false);
  const [passwordFeedback, setPasswordFeedback] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  const [showSignOutConfirm, setShowSignOutConfirm] = useState(false);
  const [phoneVerified, setPhoneVerified] = useState(false);
  const [phoneMode, setPhoneMode] = useState<PhoneVerificationMode | undefined>(
    undefined
  );
  const [phoneMockHint, setPhoneMockHint] = useState<string | null>(null);
  const [savingProfile, setSavingProfile] = useState(false);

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
        router.replace("/dashboard");
        return;
      }

      setAuthUser(supaUser);

      let nextPrefs: CitizenPreferences = {
        ...getDefaultCitizenPreferences(),
        name: supaUser.name,
        email: supaUser.email,
      };
      try {
        const res = await fetch("/api/profile", { cache: "no-store" });
        const json = await res.json();
        if (active && res.ok && json?.success && json.data) {
          const p = json.data;
          const serverPrefs =
            p.preferences && typeof p.preferences === "object"
              ? (p.preferences as Record<string, unknown>)
              : {};
          nextPrefs = {
            ...nextPrefs,
            name: p.fullName || nextPrefs.name,
            email: p.email || nextPrefs.email,
            phone: p.phone || "",
            preferredLanguage:
              typeof serverPrefs.preferredLanguage === "string"
                ? serverPrefs.preferredLanguage
                : nextPrefs.preferredLanguage,
            autoDetectLocation:
              typeof serverPrefs.autoDetectLocation === "boolean"
                ? serverPrefs.autoDetectLocation
                : nextPrefs.autoDetectLocation,
            autoReadBack:
              typeof serverPrefs.autoReadBack === "boolean"
                ? serverPrefs.autoReadBack
                : nextPrefs.autoReadBack,
          };
          setPhoneVerified(Boolean(p.phoneVerified));
          setPhoneMode(p.phoneMode === "mock" ? "mock" : "supabase");
          setPhoneMockHint(p.phoneMode === "mock" ? p.mockHint ?? null : null);
        }
      } catch {
        setPhoneVerified(supaUser.phoneVerified);
      }
      if (!active) return;
      setPrefs(nextPrefs);
      setAuthChecked(true);
    })();
    return () => {
      active = false;
    };
  }, [router]);

  const handleSavePreferences = async (e: React.FormEvent) => {
    e.preventDefault();
    setProfileFeedback(null);

    if (!prefs.name.trim()) {
      setProfileFeedback({
        type: "error",
        text: "Please enter your display name.",
      });
      return;
    }

    setSavingProfile(true);
    try {
      const res = await fetch("/api/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fullName: prefs.name.trim(),
          preferences: {
            preferredLanguage: prefs.preferredLanguage,
            autoDetectLocation: prefs.autoDetectLocation,
            autoReadBack: prefs.autoReadBack,
          },
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) {
        setProfileFeedback({
          type: "error",
          text: json?.error || "Could not save profile preferences.",
        });
        return;
      }
      setAuthUser((prev) =>
        prev
          ? {
              ...prev,
              name: prefs.name.trim(),
              initial: prefs.name.trim().charAt(0).toUpperCase() || prev.initial,
            }
          : prev
      );
      setProfileFeedback({
        type: "success",
        text: "Profile & reporting preferences saved.",
      });
    } catch {
      setProfileFeedback({
        type: "error",
        text: "Network error while saving preferences.",
      });
    } finally {
      setSavingProfile(false);
    }
  };

  const handleUpdatePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPasswordFeedback(null);

    const pwCheck = validatePassword(newPassword);
    if (!pwCheck.valid) {
      setPasswordFeedback({
        type: "error",
        text: pwCheck.errors[0],
      });
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordFeedback({
        type: "error",
        text: "New passwords do not match.",
      });
      return;
    }

    setUpdatingPassword(true);
    try {
      const supabase = createSupabaseBrowserClient();
      const { error } = await supabase.auth.updateUser({
        password: newPassword,
      });
      if (error) {
        setPasswordFeedback({
          type: "error",
          text: mapAuthErrorMessage(error, "update_password"),
        });
        return;
      }

      setNewPassword("");
      setConfirmPassword("");
      setPasswordFeedback({
        type: "success",
        text: "Password updated for your account.",
      });
    } catch (err) {
      setPasswordFeedback({
        type: "error",
        text: mapAuthErrorMessage(err, "update_password"),
      });
    } finally {
      setUpdatingPassword(false);
    }
  };

  const handleConfirmSignOut = async () => {
    setShowSignOutConfirm(false);
    await signOutSupabase();
    window.location.assign("/login");
  };

  if (!authChecked) {
    return (
      <div className="min-h-screen bg-[#F1F5F4] flex items-center justify-center">
        <VoiceLoader size="lg" label="Loading profile..." />
      </div>
    );
  }

  const displayName = prefs.name.trim() || authUser?.name || "Citizen";
  const displayInitial =
    displayName.charAt(0).toUpperCase() || authUser?.initial || "C";

  return (
    <div className="min-h-screen bg-[#F1F5F4] text-[#0F172A] flex flex-col relative overflow-x-clip">
      <CivicWatermark />
      <Header />

      <main className="flex-1 max-w-5xl w-full mx-auto px-4 sm:px-6 pt-6 sm:pt-8 pb-16 relative z-10 space-y-6">
        {/* Subtle Editorial Identity Card */}
        <section className="rounded-[2rem] bg-white/95 backdrop-blur-sm border border-[#DCE3E1] shadow-card p-6 sm:p-7 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex flex-col sm:flex-row sm:items-center gap-4">
            <UserAvatar
              name={displayName}
              initial={displayInitial}
              avatarUrl={authUser?.avatarUrl}
              size="lg"
              className="ring-4 ring-[#E1EFEC] shadow-sm"
            />

            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="font-serif text-2xl sm:text-3xl font-bold text-[#0F172A] tracking-tight">
                  {displayName}
                </h1>
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-[#F1F5F9] text-[#0F172A] border border-[#CBD5E1]">
                  <User className="w-3 h-3" />
                  Citizen
                </span>
              </div>

                <div className="flex flex-wrap items-center gap-2 text-xs text-[#6B7280]">
                  <span className="inline-flex items-center gap-1.5">
                    <Mail className="w-3.5 h-3.5 text-gray-400" />
                    {prefs.email || authUser?.email}
                  </span>
                  <span className="text-gray-300">•</span>
                  {phoneVerified ? (
                    <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                      <ShieldCheck className="w-3.5 h-3.5" />
                      SMS Verified
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-amber-700 font-medium">
                      <Smartphone className="w-3.5 h-3.5" />
                      Phone not verified
                    </span>
                  )}
                </div>
              </div>
            </div>

          <button
            type="button"
            onClick={() => setShowSignOutConfirm(true)}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-full border border-red-200/80 bg-white hover:bg-red-50 text-red-600 text-xs font-semibold transition-colors self-start sm:self-center shrink-0"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign Out
          </button>
        </section>

        {/* Gentle banner for unverified/skipped phone */}
        {!phoneVerified && (
          <div className="rounded-2xl bg-amber-50/85 border border-amber-200/90 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs sm:text-sm text-amber-900">
            <div className="flex items-center gap-2.5">
              <Smartphone className="w-4 h-4 text-amber-600 shrink-0" />
              <span>Add a verified phone number to get SMS updates.</span>
            </div>
            <a
              href="#phone-verification-section"
              className="text-xs font-semibold text-[#0F172A] hover:text-[#334155] underline underline-offset-2 shrink-0"
            >
              Verify phone →
            </a>
          </div>
        )}

        {/* Balanced 2-Column Editorial Layout */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* LEFT COLUMN (7 cols): Personal Details & Reporting Preferences */}
          <form
            onSubmit={handleSavePreferences}
            className="lg:col-span-7 space-y-6"
          >
            <section className="bg-white/95 rounded-3xl border border-[#DCE3E1] p-6 shadow-card space-y-5">
              <div className="flex items-center gap-3 border-b border-[#DCE3E1]/70 pb-3.5">
                <div className="w-9 h-9 rounded-2xl bg-[#F1F5F9] text-[#0F172A] flex items-center justify-center">
                  <User className="w-4 h-4" />
                </div>
                <div>
                  <h2 className="text-base font-bold text-[#0F172A]">
                    Identity &amp; Voice Defaults
                  </h2>
                  <p className="text-xs text-[#475569]">
                    Customize how your name, language, and GPS defaults work while reporting.
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label
                    htmlFor="profile-full-name"
                    className="text-xs font-semibold text-[#374151]"
                  >
                    Display Name
                  </label>
                  <input
                    id="profile-full-name"
                    type="text"
                    value={prefs.name}
                    onChange={(e) =>
                      setPrefs((p) => ({ ...p, name: e.target.value }))
                    }
                    placeholder="Aarav Sharma"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-white border border-[#DCE3E1] text-sm text-[#0F172A] focus:outline-none focus:border-[#0F172A]"
                  />
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="profile-email"
                    className="text-xs font-semibold text-[#374151]"
                  >
                    Account Email
                  </label>
                  <input
                    id="profile-email"
                    type="email"
                    value={prefs.email}
                    readOnly
                    className="w-full px-3.5 py-2.5 rounded-xl bg-gray-50/80 border border-gray-200/80 text-sm text-[#6B7280] cursor-not-allowed"
                  />
                </div>
              </div>

              {/* Language Pill */}
              <div className="flex items-center justify-between gap-4 p-4 rounded-2xl bg-gradient-to-r from-[#F1F5F4] to-[#F1F5F9] border border-[#DCE3E1]">
                <div className="flex items-start gap-3">
                  <Globe className="w-4 h-4 text-[#334155] mt-0.5 shrink-0" />
                  <div>
                    <div className="text-sm font-semibold text-[#0F172A]">
                      Auto-Detect All Indian Languages
                    </div>
                    <div className="text-xs text-[#475569] mt-0.5">
                      Supports Hindi, Marathi, Tamil, Telugu, Kannada, Bengali, Hinglish &amp; English automatically.
                    </div>
                  </div>
                </div>
                <span className="shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#ECFDF5] border border-[#A7F3D0] text-[#059669] text-[11px] font-semibold">
                  <span className="w-1.5 h-1.5 rounded-full bg-[#059669]" />
                  Active
                </span>
              </div>

              {/* Subtle Interactive Toggles */}
              <div className="space-y-3">
                <label className="flex items-center justify-between gap-4 p-3.5 rounded-2xl bg-[#F1F5F4]/70 hover:bg-[#F1F5F9] border border-[#DCE3E1] cursor-pointer transition-colors">
                  <div className="flex items-start gap-3">
                    <MapPin className="w-4 h-4 text-[#0F172A] mt-0.5 shrink-0" />
                    <div>
                      <div className="text-sm font-semibold text-[#0F172A]">
                        Auto-detect GPS location
                      </div>
                      <div className="text-xs text-[#475569]">
                        Pre-fill coordinates during Step 4 of grievance reporting.
                      </div>
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={prefs.autoDetectLocation}
                    onChange={(e) =>
                      setPrefs((p) => ({
                        ...p,
                        autoDetectLocation: e.target.checked,
                      }))
                    }
                    className="w-4 h-4 accent-[#0F172A] rounded shrink-0"
                  />
                </label>

                <label className="flex items-center justify-between gap-4 p-3.5 rounded-2xl bg-[#F1F5F4]/70 hover:bg-[#F1F5F9] border border-[#DCE3E1] cursor-pointer transition-colors">
                  <div className="flex items-start gap-3">
                    <Mic className="w-4 h-4 text-[#F97316] mt-0.5 shrink-0" />
                    <div>
                      <div className="text-sm font-semibold text-[#0F172A]">
                        Voice summary read-back
                      </div>
                      <div className="text-xs text-[#475569]">
                        Enable audio playback of your structured summary before submission.
                      </div>
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={prefs.autoReadBack}
                    onChange={(e) =>
                      setPrefs((p) => ({
                        ...p,
                        autoReadBack: e.target.checked,
                      }))
                    }
                    className="w-4 h-4 accent-[#0F172A] rounded shrink-0"
                  />
                </label>
              </div>

              {profileFeedback && (
                <div
                  className={`flex items-center gap-2 text-xs font-semibold px-3.5 py-2.5 rounded-xl border ${
                    profileFeedback.type === "success"
                      ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                      : "bg-red-50 text-red-700 border-red-200"
                  }`}
                >
                  {profileFeedback.type === "success" ? (
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                  ) : (
                    <AlertCircle className="w-4 h-4 shrink-0" />
                  )}
                  {profileFeedback.text}
                </div>
              )}

              <div className="flex justify-end pt-1">
                <button
                  type="submit"
                  disabled={savingProfile}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-[#0F172A] hover:bg-[#1E293B] text-white text-sm font-semibold shadow-sm transition-colors disabled:opacity-60"
                >
                  <Save className="w-4 h-4" />
                  {savingProfile ? "Saving..." : "Save Preferences"}
                </button>
              </div>
            </section>
          </form>

          {/* RIGHT COLUMN (5 cols): Phone Verification & Password */}
          <div className="lg:col-span-5 space-y-6">
            <section
              id="phone-verification-section"
              className="bg-white/95 rounded-3xl border border-[#DCE3E1] p-6 shadow-card space-y-4"
            >
              <div className="flex items-center gap-3 border-b border-[#DCE3E1]/70 pb-3.5">
                <div className="w-9 h-9 rounded-2xl bg-[#F1F5F9] text-[#0F172A] flex items-center justify-center">
                  <Smartphone className="w-4 h-4" />
                </div>
                <div>
                  <h2 className="text-base font-bold text-[#0F172A]">
                    Phone &amp; SMS Updates
                  </h2>
                  <p className="text-xs text-[#475569]">
                    Verify via 6-digit code. Changing resets status.
                  </p>
                </div>
              </div>

              <PhoneVerificationCard
                initialPhone={prefs.phone}
                initialVerified={phoneVerified}
                initialMode={phoneMode}
                initialMockHint={phoneMockHint}
                compact
                onVerified={(confirmedPhone) => {
                  setPhoneVerified(true);
                  setPrefs((p) => ({ ...p, phone: confirmedPhone }));
                }}
              />
            </section>

            <form
              onSubmit={handleUpdatePassword}
              className="bg-white/95 rounded-3xl border border-[#DCE3E1] p-6 shadow-card space-y-4"
            >
              <div className="flex items-center gap-3 border-b border-[#DCE3E1]/70 pb-3.5">
                <div className="w-9 h-9 rounded-2xl bg-[#F1F5F9] text-[#0F172A] flex items-center justify-center">
                  <Lock className="w-4 h-4" />
                </div>
                <div>
                  <h2 className="text-base font-bold text-[#0F172A]">
                    Password &amp; Security
                  </h2>
                  <p className="text-xs text-[#475569]">
                    Set or update your password (8+ chars, 1 letter &amp; 1 number).
                  </p>
                </div>
              </div>

              <div className="space-y-3">
                <div className="space-y-1.5">
                  <label
                    htmlFor="profile-new-password"
                    className="text-xs font-semibold text-[#374151]"
                  >
                    New Password
                  </label>
                  <input
                    id="profile-new-password"
                    type="password"
                    autoComplete="new-password"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Min 8 chars, 1 letter & 1 number"
                    disabled={updatingPassword}
                    className="w-full px-3.5 py-2 rounded-xl bg-white border border-[#DCE3E1] text-sm text-[#0F172A] focus:outline-none focus:border-[#0F172A]"
                  />
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="profile-confirm-password"
                    className="text-xs font-semibold text-[#374151]"
                  >
                    Confirm New Password
                  </label>
                  <input
                    id="profile-confirm-password"
                    type="password"
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Repeat new password"
                    disabled={updatingPassword}
                    className="w-full px-3.5 py-2 rounded-xl bg-white border border-[#DCE3E1] text-sm text-[#0F172A] focus:outline-none focus:border-[#0F172A]"
                  />
                </div>
              </div>

              {passwordFeedback && (
                <div
                  className={`flex items-center gap-2 text-xs font-semibold px-3.5 py-2.5 rounded-xl border ${
                    passwordFeedback.type === "success"
                      ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                      : "bg-red-50 text-red-700 border-red-200"
                  }`}
                >
                  {passwordFeedback.type === "success" ? (
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                  ) : (
                    <AlertCircle className="w-4 h-4 shrink-0" />
                  )}
                  {passwordFeedback.text}
                </div>
              )}

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={updatingPassword}
                  className="px-4 py-2 rounded-full bg-[#0F172A] hover:bg-[#1E293B] text-white text-xs font-semibold transition-colors disabled:opacity-60"
                >
                  {updatingPassword ? "Updating..." : "Update Password"}
                </button>
              </div>
            </form>
          </div>
        </div>
      </main>

      <SignOutConfirmModal
        open={showSignOutConfirm}
        onConfirm={handleConfirmSignOut}
        onCancel={() => setShowSignOutConfirm(false)}
      />
    </div>
  );
}
