"use client";

import React, { useEffect, useState } from "react";
import {
  Phone,
  ShieldCheck,
  KeyRound,
  ArrowRight,
  AlertCircle,
  CheckCircle2,
  Loader2,
  RefreshCw,
  Pencil,
} from "lucide-react";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import {
  COUNTRY_CODES,
  PHONE_OTP_COOLDOWN_SECONDS,
  buildAndValidateE164,
  splitE164Phone,
  type PhoneVerificationMode,
} from "@/lib/auth/phone";
import {
  OTP_RESEND_COOLDOWN_SECONDS,
  canResendOtp,
  getOtpCooldownRemaining,
} from "@/lib/auth/validation";

interface PhoneVerificationCardProps {
  initialPhone?: string | null;
  initialVerified?: boolean;
  initialMode?: PhoneVerificationMode;
  initialMockHint?: string | null;
  allowSkip?: boolean;
  compact?: boolean;
  onVerified?: (phone: string) => void;
  onSkipped?: () => void;
}

export function PhoneVerificationCard({
  initialPhone = null,
  initialVerified = false,
  initialMode,
  initialMockHint,
  allowSkip = false,
  compact = false,
  onVerified,
  onSkipped,
}: PhoneVerificationCardProps) {
  const initialSplit = splitE164Phone(initialPhone);

  const [mode, setMode] = useState<PhoneVerificationMode>(
    initialMode ?? "supabase"
  );
  const [mockHint, setMockHint] = useState<string | null>(
    initialMode === "mock" ? initialMockHint ?? null : null
  );
  const [statusLoaded, setStatusLoaded] = useState(Boolean(initialMode));

  const [countryCode, setCountryCode] = useState(initialSplit.countryCode);
  const [localNumber, setLocalNumber] = useState(initialSplit.localNumber);
  const [verified, setVerified] = useState(initialVerified);
  const [verifiedPhone, setVerifiedPhone] = useState<string | null>(
    initialVerified ? initialPhone : null
  );

  const [isEditing, setIsEditing] = useState(!initialVerified);
  const [step, setStep] = useState<"input" | "otp">("input");
  const [pendingE164, setPendingE164] = useState<string | null>(null);
  const [otpCode, setOtpCode] = useState("");

  const [lastSentAt, setLastSentAt] = useState<number | null>(null);
  const [cooldownSeconds, setCooldownSeconds] = useState(0);

  const [sending, setSending] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [skipping, setSkipping] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  useEffect(() => {
    if (initialMode) return;
    let active = true;
    (async () => {
      try {
        const res = await fetch("/api/onboarding/phone/status", {
          cache: "no-store",
        });
        const json = await res.json();
        if (!active || !res.ok || !json?.success) return;
        const d = json.data;
        setMode(d.mode === "mock" ? "mock" : "supabase");
        setMockHint(d.mode === "mock" ? d.mockHint ?? null : null);
        if (d.phone) {
          const split = splitE164Phone(d.phone);
          setCountryCode(split.countryCode);
          setLocalNumber(split.localNumber);
        }
        setVerified(Boolean(d.phoneVerified));
        setVerifiedPhone(d.phoneVerified ? d.phone : null);
        setIsEditing(!d.phoneVerified);
      } catch {
        // Keep safe defaults
      } finally {
        if (active) setStatusLoaded(true);
      }
    })();
    return () => {
      active = false;
    };
  }, [initialMode]);

  useEffect(() => {
    if (!lastSentAt) {
      setCooldownSeconds(0);
      return;
    }
    const tick = () => {
      setCooldownSeconds(
        getOtpCooldownRemaining(
          lastSentAt,
          Date.now(),
          OTP_RESEND_COOLDOWN_SECONDS
        )
      );
    };
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [lastSentAt]);

  const sendOtpToPhone = async (isResend = false) => {
    setError(null);
    setSuccessMsg(null);

    if (isResend && !canResendOtp(lastSentAt)) {
      return;
    }

    const validation = buildAndValidateE164(countryCode, localNumber);
    if (!validation.valid || !validation.e164) {
      setError(validation.error || "Please enter a valid phone number.");
      return;
    }

    const e164 = validation.e164;
    setSending(true);
    try {
      // 1. Server validates E.164, enforces cooldown/hourly limit, resets phone_verified = false
      const res = await fetch("/api/onboarding/phone/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone: e164 }),
      });
      const json = await res.json();

      if (!res.ok || !json.success) {
        if (json.retryAfterSeconds && json.reason === "cooldown") {
          setLastSentAt(
            Date.now() -
              (PHONE_OTP_COOLDOWN_SECONDS - json.retryAfterSeconds) * 1000
          );
        }
        setError(json.error || "Unable to send verification code.");
        return;
      }

      const activeMode: PhoneVerificationMode =
        json.data?.mode === "mock" ? "mock" : "supabase";
      setMode(activeMode);

      // 2. In supabase mode, trigger Twilio Verify SMS through Supabase Auth
      if (activeMode === "supabase") {
        const supabase = createSupabaseBrowserClient();
        const { error: updateErr } = await supabase.auth.updateUser({
          phone: e164,
        });
        if (updateErr) {
          const msg = (updateErr.message || "").toLowerCase();
          if (msg.includes("rate") || msg.includes("too many")) {
            setError("Too many SMS requests. Please wait before trying again.");
          } else if (msg.includes("already")) {
            setError(
              "This phone number is already linked to another account."
            );
          } else {
            setError(
              "Could not send SMS verification code. Please double-check the number and try again."
            );
          }
          return;
        }
      }

      setVerified(false);
      setVerifiedPhone(null);
      setPendingE164(e164);
      setOtpCode("");
      setLastSentAt(Date.now());
      setStep("otp");
      if (isResend) {
        setSuccessMsg("A new 6-digit verification code has been sent.");
      }
    } catch {
      setError("Network error while sending code. Please try again.");
    } finally {
      setSending(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);

    if (!pendingE164) {
      setError("Please send a verification code first.");
      setStep("input");
      return;
    }

    const cleanCode = otpCode.replace(/\D/g, "");
    if (cleanCode.length !== 6) {
      setError("Please enter the 6-digit verification code.");
      return;
    }

    setVerifying(true);
    try {
      if (mode === "supabase") {
        const supabase = createSupabaseBrowserClient();
        const { error: verifyErr } = await supabase.auth.verifyOtp({
          phone: pendingE164,
          token: cleanCode,
          type: "phone_change",
        });
        if (verifyErr) {
          const msg = (verifyErr.message || "").toLowerCase();
          if (msg.includes("expired")) {
            setError("Verification code expired. Please request a new code.");
          } else {
            setError(
              "Invalid verification code. Please check the 6-digit code and try again."
            );
          }
          return;
        }
      }

      const res = await fetch("/api/onboarding/phone/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          phone: pendingE164,
          ...(mode === "mock" ? { token: cleanCode } : {}),
        }),
      });
      const json = await res.json();

      if (!res.ok || !json.success) {
        setError(json.error || "Unable to verify phone number.");
        return;
      }

      const confirmedPhone = json.data?.phone || pendingE164;
      setVerified(true);
      setVerifiedPhone(confirmedPhone);
      setIsEditing(false);
      setStep("input");
      setSuccessMsg("Phone number verified!");
      onVerified?.(confirmedPhone);
    } catch {
      setError("Network error while verifying code. Please try again.");
    } finally {
      setVerifying(false);
    }
  };

  const handleSkip = async () => {
    setError(null);
    setSkipping(true);
    try {
      const res = await fetch("/api/onboarding/phone/skip", { method: "POST" });
      const json = await res.json();
      if (!res.ok || !json.success) {
        setError(json.error || "Could not skip right now.");
        return;
      }
      onSkipped?.();
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setSkipping(false);
    }
  };

  if (!statusLoaded) {
    return (
      <div className="flex items-center justify-center py-6 gap-2 text-xs text-gray-500">
        <Loader2 className="w-4 h-4 animate-spin text-brand-500" />
        <span>Loading phone verification...</span>
      </div>
    );
  }

  return (
    <div className={compact ? "space-y-3" : "space-y-4"}>
      {/* Mock mode banner rendered ONLY when mode === "mock" */}
      {mode === "mock" && mockHint && (
        <div className="rounded-xl bg-amber-50 border border-amber-200 px-3.5 py-2.5 text-xs text-amber-900 flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 text-amber-600 shrink-0" />
          <span className="font-semibold">{mockHint}</span>
        </div>
      )}

      {error && (
        <div
          role="alert"
          aria-live="polite"
          className="flex items-start gap-2 rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs text-red-700"
        >
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {successMsg && (
        <div
          role="status"
          aria-live="polite"
          className="flex items-start gap-2 rounded-xl bg-emerald-50 border border-emerald-200 px-3.5 py-2.5 text-xs text-emerald-800"
        >
          <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600" />
          <span>{successMsg}</span>
        </div>
      )}

      {/* Verified summary view (used in /profile) */}
      {verified && !isEditing && verifiedPhone && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 rounded-2xl bg-emerald-50/60 border border-emerald-200">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
              <CheckCircle2 className="w-4 h-4" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-sm font-semibold text-gray-900 font-mono">
                  {verifiedPhone}
                </span>
                <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700">
                  Verified
                </span>
              </div>
              <p className="text-xs text-gray-600">
                Ready for SMS status updates &amp; report identity verification.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              setIsEditing(true);
              setStep("input");
              setError(null);
              setSuccessMsg(null);
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white border border-orange-200 text-xs font-semibold text-gray-700 hover:text-brand-600 hover:border-brand-300 transition-colors self-start sm:self-center"
          >
            <Pencil className="w-3.5 h-3.5" />
            Change Number
          </button>
        </div>
      )}

      {/* Step 1: Phone Input */}
      {isEditing && step === "input" && (
        <div className="space-y-3">
          <div>
            <label
              htmlFor="phone-local-input"
              className="block text-xs font-semibold text-gray-600 mb-1.5"
            >
              Mobile Number
            </label>
            <div className="flex gap-2">
              <select
                aria-label="Country code"
                value={countryCode}
                onChange={(e) => setCountryCode(e.target.value)}
                disabled={sending}
                className="px-3 py-2.5 rounded-xl bg-[#FFFBF5] border border-orange-200 text-sm font-semibold text-gray-800 focus:outline-none focus:border-brand-500 shrink-0"
              >
                {COUNTRY_CODES.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.shortLabel}
                  </option>
                ))}
              </select>

              <div className="relative flex-1">
                <Phone className="w-4 h-4 text-gray-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  id="phone-local-input"
                  type="tel"
                  inputMode="tel"
                  autoComplete="tel-national"
                  value={localNumber}
                  onChange={(e) => setLocalNumber(e.target.value)}
                  placeholder="98765 43210"
                  disabled={sending}
                  className="input-field pl-10 py-2.5 text-sm"
                />
              </div>
            </div>
            <p className="text-[11px] text-gray-500 mt-1">
              Changing your phone number requires verifying a new 6-digit SMS code.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => void sendOtpToPhone(false)}
              disabled={sending || skipping}
              className="btn-primary py-2.5 px-5 text-sm font-semibold shadow-sm disabled:opacity-60"
            >
              {sending ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Sending code...</span>
                </>
              ) : (
                <>
                  <span>Send Verification Code</span>
                  <ArrowRight className="w-4 h-4" />
                </>
              )}
            </button>

            {verified && verifiedPhone && (
              <button
                type="button"
                onClick={() => {
                  const split = splitE164Phone(verifiedPhone);
                  setCountryCode(split.countryCode);
                  setLocalNumber(split.localNumber);
                  setIsEditing(false);
                  setError(null);
                }}
                className="px-4 py-2.5 rounded-xl border border-gray-200 text-xs font-semibold text-gray-600 hover:bg-gray-50"
              >
                Cancel
              </button>
            )}

            {allowSkip && (
              <button
                type="button"
                onClick={handleSkip}
                disabled={sending || skipping}
                className="ml-auto text-xs font-semibold text-gray-500 hover:text-gray-800 underline underline-offset-2 px-2 py-1.5 disabled:opacity-50"
              >
                {skipping ? "Skipping..." : "Skip for now"}
              </button>
            )}
          </div>
        </div>
      )}

      {/* Step 2: 6-Digit OTP Verification */}
      {isEditing && step === "otp" && (
        <form onSubmit={handleVerifyOtp} className="space-y-3.5">
          <div className="flex items-center justify-between text-xs text-gray-600">
            <span>
              Enter the 6-digit code sent to{" "}
              <strong className="font-mono text-gray-900">{pendingE164}</strong>
            </span>
            <button
              type="button"
              onClick={() => {
                setStep("input");
                setError(null);
                setSuccessMsg(null);
              }}
              className="font-semibold text-brand-600 hover:underline"
            >
              Change number
            </button>
          </div>

          <div className="relative">
            <KeyRound className="w-4 h-4 text-gray-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              id="phone-otp-code"
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              value={otpCode}
              onChange={(e) =>
                setOtpCode(e.target.value.replace(/\D/g, "").slice(0, 6))
              }
              placeholder="123456"
              disabled={verifying}
              className="input-field pl-10 py-2.5 text-center tracking-[0.45em] font-mono text-lg font-semibold"
              required
            />
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="submit"
              disabled={verifying || otpCode.length !== 6}
              className="btn-primary py-2.5 px-5 text-sm font-semibold shadow-sm disabled:opacity-60"
            >
              {verifying ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Verifying...</span>
                </>
              ) : (
                <>
                  <span>Verify Phone</span>
                  <ArrowRight className="w-4 h-4" />
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => void sendOtpToPhone(true)}
              disabled={sending || cooldownSeconds > 0}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-brand-600 hover:text-brand-700 disabled:text-gray-400 disabled:cursor-not-allowed px-2 py-1.5"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${sending ? "animate-spin" : ""}`}
              />
              {cooldownSeconds > 0
                ? `Resend in ${cooldownSeconds}s`
                : "Resend code"}
            </button>

            {allowSkip && (
              <button
                type="button"
                onClick={handleSkip}
                disabled={verifying || skipping}
                className="ml-auto text-xs font-semibold text-gray-500 hover:text-gray-800 underline underline-offset-2 px-2 py-1.5 disabled:opacity-50"
              >
                {skipping ? "Skipping..." : "Skip for now"}
              </button>
            )}
          </div>
        </form>
      )}
    </div>
  );
}
