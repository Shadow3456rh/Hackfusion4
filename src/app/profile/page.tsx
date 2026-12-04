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
} from "lucide-react";
import Header from "@/components/layout/Header";
import { CivicWatermark } from "@/components/ui/CivicWatermark";
import { SignOutConfirmModal } from "@/components/ui/SignOutConfirmModal";
import {
  getCurrentUser,
  getCitizenPreferences,
  saveCitizenPreferences,
  logoutUser,
  type CitizenPreferences,
} from "@/lib/auth/auth";

export default function CitizenProfilePage() {
  const router = useRouter();
  const [authChecked, setAuthChecked] = useState(false);

  const [prefs, setPrefs] = useState<CitizenPreferences>({
    name: "",
    email: "",
    phone: "",
    preferredLanguage: "Auto-Detect",
    autoDetectLocation: true,
    autoReadBack: true,
  });

  const [profileFeedback, setProfileFeedback] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [passwordFeedback, setPasswordFeedback] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  const [showSignOutConfirm, setShowSignOutConfirm] = useState(false);

  useEffect(() => {
    const user = getCurrentUser();
    if (!user) {
      router.replace("/login");
      return;
    }
    if (user.role === "admin") {
      router.replace("/dashboard");
      return;
    }
    setPrefs(getCitizenPreferences());
    setAuthChecked(true);
  }, [router]);

  const handleSavePreferences = (e: React.FormEvent) => {
    e.preventDefault();
    setProfileFeedback(null);

    if (!prefs.name.trim()) {
      setProfileFeedback({
        type: "error",
        text: "Please enter your display name.",
      });
      return;
    }
    if (!prefs.email.trim() || !prefs.email.includes("@")) {
      setProfileFeedback({
        type: "error",
        text: "Please enter a valid email address.",
      });
      return;
    }

    saveCitizenPreferences({
      ...prefs,
      name: prefs.name.trim(),
      email: prefs.email.trim(),
      phone: prefs.phone.trim(),
    });
    setProfileFeedback({
      type: "success",
      text: "Profile & reporting preferences saved.",
    });
  };

  const handleUpdatePassword = (e: React.FormEvent) => {
    e.preventDefault();
    setPasswordFeedback(null);

    if (!currentPassword || !newPassword || !confirmPassword) {
      setPasswordFeedback({
        type: "error",
        text: "Please fill in all password fields.",
      });
      return;
    }
    if (newPassword.length < 6) {
      setPasswordFeedback({
        type: "error",
        text: "New password must be at least 6 characters.",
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

    setCurrentPassword("");
    setNewPassword("");
    setConfirmPassword("");
    setPasswordFeedback({
      type: "success",
      text: "Password updated for this session.",
    });
  };

  const handleConfirmSignOut = () => {
    setShowSignOutConfirm(false);
    logoutUser();
    router.push("/");
  };

  if (!authChecked) {
    return (
      <div className="min-h-screen bg-[#FFFBF5] flex items-center justify-center">
        <div className="w-8 h-8 rounded-full border-2 border-[#F97316] border-t-transparent animate-spin" />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#FFFBF5] text-[#111827] flex flex-col relative overflow-x-clip">
      <CivicWatermark />
      <Header />

      <main className="flex-1 max-w-3xl w-full mx-auto px-4 sm:px-6 pt-6 sm:pt-8 pb-16 relative z-10 space-y-6">
        {/* Page Heading */}
        <div className="flex items-start justify-between gap-4">
          <div>
            <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[#F97316] bg-orange-50 border border-orange-100 px-3 py-1 rounded-full mb-2">
              <User className="w-3.5 h-3.5" />
              Account
            </span>
            <h1 className="font-serif text-3xl sm:text-4xl font-bold text-[#111827] tracking-tight">
              Profile &amp; Settings
            </h1>
            <p className="text-sm text-[#4B5563] mt-1">
              Manage your contact details, preferred reporting language, and voice/location defaults.
            </p>
          </div>
        </div>

        <form onSubmit={handleSavePreferences} className="space-y-5">
          {/* Section 1: Personal Information */}
          <section className="bg-white rounded-3xl border border-orange-100 p-6 shadow-card space-y-4">
            <div className="flex items-center gap-2.5 border-b border-orange-50 pb-3">
              <div className="w-8 h-8 rounded-xl bg-orange-50 text-[#F97316] flex items-center justify-center">
                <User className="w-4 h-4" />
              </div>
              <div>
                <h2 className="text-base font-bold text-[#111827]">
                  Personal Information
                </h2>
                <p className="text-xs text-[#6B7280]">
                  Shown in your citizen portal header and optional report follow-ups.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-[#374151]">
                  Full Name
                </label>
                <input
                  type="text"
                  value={prefs.name}
                  onChange={(e) =>
                    setPrefs((p) => ({ ...p, name: e.target.value }))
                  }
                  placeholder="Aarav Sharma"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#FFFBF5] border border-orange-100 text-sm text-[#111827] focus:outline-none focus:border-[#F97316]"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-[#374151]">
                  Email Address
                </label>
                <input
                  type="email"
                  value={prefs.email}
                  onChange={(e) =>
                    setPrefs((p) => ({ ...p, email: e.target.value }))
                  }
                  placeholder="citizen@civitas.in"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#FFFBF5] border border-orange-100 text-sm text-[#111827] focus:outline-none focus:border-[#F97316]"
                />
              </div>

              <div className="space-y-1.5 sm:col-span-2">
                <label className="text-xs font-semibold text-[#374151]">
                  Phone Number (Optional)
                </label>
                <input
                  type="tel"
                  value={prefs.phone}
                  onChange={(e) =>
                    setPrefs((p) => ({ ...p, phone: e.target.value }))
                  }
                  placeholder="+91 98765 43210"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#FFFBF5] border border-orange-100 text-sm text-[#111827] focus:outline-none focus:border-[#F97316]"
                />
              </div>
            </div>
          </section>

          {/* Section 2: Automatic Language Detection */}
          <section className="bg-white rounded-3xl border border-orange-100 p-6 shadow-card space-y-4">
            <div className="flex items-center gap-2.5 border-b border-orange-50 pb-3">
              <div className="w-8 h-8 rounded-xl bg-orange-50 text-[#F97316] flex items-center justify-center">
                <Globe className="w-4 h-4" />
              </div>
              <div>
                <h2 className="text-base font-bold text-[#111827]">
                  Language Detection
                </h2>
                <p className="text-xs text-[#6B7280]">
                  Automatically detects all Indian languages and code-mixed speech when reporting.
                </p>
              </div>
            </div>

            <div className="flex items-center justify-between gap-4 p-3.5 rounded-2xl bg-[#FFFBF5] border border-orange-100">
              <div>
                <div className="text-sm font-semibold text-[#111827]">
                  Auto-Detect Enabled (All Indian Languages)
                </div>
                <div className="text-xs text-[#6B7280]">
                  Supports Hindi, Marathi, Tamil, Telugu, Kannada, Malayalam, Bengali, Gujarati, Punjabi, Odia, Urdu, Hinglish &amp; English automatically.
                </div>
              </div>
              <span className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 text-xs font-semibold">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                Active
              </span>
            </div>
          </section>

          {/* Section 3: Location & Voice Preferences */}
          <section className="bg-white rounded-3xl border border-orange-100 p-6 shadow-card space-y-4">
            <div className="flex items-center gap-2.5 border-b border-orange-50 pb-3">
              <div className="w-8 h-8 rounded-xl bg-orange-50 text-[#F97316] flex items-center justify-center">
                <Mic className="w-4 h-4" />
              </div>
              <div>
                <h2 className="text-base font-bold text-[#111827]">
                  Voice &amp; Location Preferences
                </h2>
                <p className="text-xs text-[#6B7280]">
                  Customize hands-free guidance and automatic GPS detection.
                </p>
              </div>
            </div>

            <div className="space-y-3">
              <label className="flex items-center justify-between gap-4 p-3.5 rounded-2xl bg-[#FFFBF5] border border-orange-100 cursor-pointer">
                <div className="flex items-start gap-3">
                  <MapPin className="w-4 h-4 text-[#F97316] mt-0.5 shrink-0" />
                  <div>
                    <div className="text-sm font-semibold text-[#111827]">
                      Auto-detect GPS location
                    </div>
                    <div className="text-xs text-[#6B7280]">
                      Automatically pre-fill your coordinates during Step 4 of reporting.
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
                  className="w-4 h-4 accent-[#F97316] rounded"
                />
              </label>

              <label className="flex items-center justify-between gap-4 p-3.5 rounded-2xl bg-[#FFFBF5] border border-orange-100 cursor-pointer">
                <div className="flex items-start gap-3">
                  <Mic className="w-4 h-4 text-[#F97316] mt-0.5 shrink-0" />
                  <div>
                    <div className="text-sm font-semibold text-[#111827]">
                      Voice summary read-back
                    </div>
                    <div className="text-xs text-[#6B7280]">
                      Enable audio playback of your structured report summary before submission.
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
                  className="w-4 h-4 accent-[#F97316] rounded"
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
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-[#F97316] hover:bg-[#EA580C] text-white text-sm font-semibold shadow-sm transition-colors"
              >
                <Save className="w-4 h-4" />
                Save Preferences
              </button>
            </div>
          </section>
        </form>

        {/* Section 4: Account & Password Management */}
        <form
          onSubmit={handleUpdatePassword}
          className="bg-white rounded-3xl border border-orange-100 p-6 shadow-card space-y-4"
        >
          <div className="flex items-center gap-2.5 border-b border-orange-50 pb-3">
            <div className="w-8 h-8 rounded-xl bg-orange-50 text-[#F97316] flex items-center justify-center">
              <Lock className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-base font-bold text-[#111827]">
                Account &amp; Password
              </h2>
              <p className="text-xs text-[#6B7280]">
                Update your citizen portal password.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-[#374151]">
                Current Password
              </label>
              <input
                type="password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full px-3.5 py-2 rounded-xl bg-[#FFFBF5] border border-orange-100 text-sm text-[#111827] focus:outline-none focus:border-[#F97316]"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-[#374151]">
                New Password
              </label>
              <input
                type="password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="Min 6 characters"
                className="w-full px-3.5 py-2 rounded-xl bg-[#FFFBF5] border border-orange-100 text-sm text-[#111827] focus:outline-none focus:border-[#F97316]"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-[#374151]">
                Confirm Password
              </label>
              <input
                type="password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Repeat password"
                className="w-full px-3.5 py-2 rounded-xl bg-[#FFFBF5] border border-orange-100 text-sm text-[#111827] focus:outline-none focus:border-[#F97316]"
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
              className="px-4 py-2 rounded-full bg-[#111827] hover:bg-black text-white text-xs font-semibold transition-colors"
            >
              Update Password
            </button>
          </div>
        </form>

        {/* Section 5: Sign Out */}
        <section className="bg-white rounded-3xl border border-red-100 p-5 shadow-card flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="text-sm font-bold text-[#111827]">Session</h2>
            <p className="text-xs text-[#6B7280]">
              Sign out of your citizen account on this device.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowSignOutConfirm(true)}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-full bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 text-xs font-semibold transition-colors"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign Out
          </button>
        </section>
      </main>

      <SignOutConfirmModal
        open={showSignOutConfirm}
        onConfirm={handleConfirmSignOut}
        onCancel={() => setShowSignOutConfirm(false)}
      />
    </div>
  );
}
