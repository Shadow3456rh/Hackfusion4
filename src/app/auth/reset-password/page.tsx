"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import {
  Lock,
  Eye,
  EyeOff,
  ArrowLeft,
  ArrowRight,
  AlertCircle,
  CheckCircle2,
  Loader2,
} from "lucide-react";
import { CivitasLogo } from "@/components/ui/CivitasLogo";
import { VoiceLoader } from "@/components/ui/VoiceLoader";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { mapAuthErrorMessage, validatePassword } from "@/lib/auth/validation";

export default function ResetPasswordPage() {
  const [checkingSession, setCheckingSession] = useState(true);
  const [sessionReady, setSessionReady] = useState(false);

  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);

  useEffect(() => {
    let active = true;
    const supabase = createSupabaseBrowserClient();

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      if (!active) return;
      if (event === "PASSWORD_RECOVERY" || session) {
        setSessionReady(true);
        setCheckingSession(false);
      }
    });

    (async () => {
      try {
        const url = new URL(window.location.href);
        const code = url.searchParams.get("code");
        const tokenHash = url.searchParams.get("token_hash");
        const type = url.searchParams.get("type");

        if (code) {
          const { error: exchangeError } =
            await supabase.auth.exchangeCodeForSession(code);
          if (!active) return;
          if (exchangeError) {
            setError(
              "This password reset link is invalid or has expired. Please request a new reset link."
            );
            setCheckingSession(false);
            return;
          }
          window.history.replaceState({}, "", "/auth/reset-password");
          setSessionReady(true);
          setCheckingSession(false);
          return;
        }

        if (tokenHash && type === "recovery") {
          const { error: otpError } = await supabase.auth.verifyOtp({
            token_hash: tokenHash,
            type: "recovery",
          });
          if (!active) return;
          if (otpError) {
            setError(
              "This password reset link is invalid or has expired. Please request a new reset link."
            );
            setCheckingSession(false);
            return;
          }
          window.history.replaceState({}, "", "/auth/reset-password");
          setSessionReady(true);
          setCheckingSession(false);
          return;
        }

        const {
          data: { user },
        } = await supabase.auth.getUser();
        if (!active) return;
        if (user) {
          setSessionReady(true);
        } else {
          setError(
            "No active password recovery session was found. Please request a new reset link."
          );
        }
      } catch {
        if (active) {
          setError(
            "Unable to verify your reset link. Please request a new password reset."
          );
        }
      } finally {
        if (active) {
          setCheckingSession(false);
        }
      }
    })();

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const check = validatePassword(newPassword);
    if (!check.valid) {
      setError(check.errors[0]);
      return;
    }
    if (newPassword !== confirmPassword) {
      setError("Passwords do not match.");
      return;
    }

    setLoading(true);
    try {
      const supabase = createSupabaseBrowserClient();
      const { error: updateError } = await supabase.auth.updateUser({
        password: newPassword,
      });

      if (updateError) {
        setError(mapAuthErrorMessage(updateError, "update_password"));
        return;
      }

      setSuccess(true);
      await supabase.auth.signOut();
      window.setTimeout(() => {
        window.location.assign("/login");
      }, 1500);
    } catch (err) {
      setError(mapAuthErrorMessage(err, "update_password"));
    } finally {
      setLoading(false);
    }
  };

  const pwChecks = validatePassword(newPassword).checks;

  return (
    <div className="min-h-screen bg-cream-100 flex items-center justify-center p-4 sm:p-6">
      <div className="w-full max-w-md bg-white rounded-[2rem] shadow-drawer border border-orange-100/90 p-8 space-y-6">
        <div className="flex items-center justify-between">
          <Link href="/" className="inline-flex">
            <CivitasLogo size="md" />
          </Link>
          <Link
            href="/login"
            className="inline-flex items-center gap-1 text-xs font-medium text-gray-500 hover:text-brand-600 transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Sign In
          </Link>
        </div>

        <div className="space-y-1">
          <h1 className="font-heading text-2xl font-bold text-gray-900">
            Choose a new password
          </h1>
          <p className="text-sm text-gray-500">
            Enter a strong password (at least 8 characters, with a letter and a
            number).
          </p>
        </div>

        {checkingSession ? (
          <div className="flex items-center justify-center py-8">
            <VoiceLoader size="md" label="Verifying reset link..." />
          </div>
        ) : success ? (
          <div
            role="status"
            className="rounded-xl bg-emerald-50 border border-emerald-200 p-4 text-sm text-emerald-800 space-y-2"
          >
            <div className="flex items-center gap-2 font-semibold">
              <CheckCircle2 className="w-4 h-4 text-emerald-600" />
              <span>Password updated!</span>
            </div>
            <p className="text-xs text-emerald-700">
              Redirecting you to Sign In...
            </p>
          </div>
        ) : (
          <>
            {error && (
              <div
                role="alert"
                aria-live="polite"
                className="flex items-start gap-2.5 rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs sm:text-sm text-red-700"
              >
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            {sessionReady ? (
              <form onSubmit={handleSubmit} className="space-y-4">
                <div>
                  <label
                    htmlFor="reset-new-password"
                    className="block text-xs font-semibold text-gray-600 mb-1.5"
                  >
                    New Password
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-gray-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      id="reset-new-password"
                      type={showNewPassword ? "text" : "password"}
                      autoComplete="new-password"
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      placeholder="At least 8 chars, 1 letter & 1 number"
                      className="input-field pl-10 pr-10 py-2.5 text-sm"
                      disabled={loading}
                      required
                    />
                    <button
                      type="button"
                      onClick={() => setShowNewPassword((p) => !p)}
                      aria-label={
                        showNewPassword ? "Hide password" : "Show password"
                      }
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-700"
                    >
                      {showNewPassword ? (
                        <EyeOff className="w-4 h-4" />
                      ) : (
                        <Eye className="w-4 h-4" />
                      )}
                    </button>
                  </div>
                  <div className="flex flex-wrap gap-x-3 gap-y-1 mt-1.5 text-[11px]">
                    <span
                      className={
                        pwChecks.minLength
                          ? "text-emerald-600"
                          : "text-gray-400"
                      }
                    >
                      • 8+ chars
                    </span>
                    <span
                      className={
                        pwChecks.hasLetter
                          ? "text-emerald-600"
                          : "text-gray-400"
                      }
                    >
                      • 1 letter
                    </span>
                    <span
                      className={
                        pwChecks.hasNumber
                          ? "text-emerald-600"
                          : "text-gray-400"
                      }
                    >
                      • 1 number
                    </span>
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="reset-confirm-password"
                    className="block text-xs font-semibold text-gray-600 mb-1.5"
                  >
                    Confirm New Password
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-gray-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      id="reset-confirm-password"
                      type={showConfirmPassword ? "text" : "password"}
                      autoComplete="new-password"
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="Re-enter your new password"
                      className="input-field pl-10 pr-10 py-2.5 text-sm"
                      disabled={loading}
                      required
                    />
                    <button
                      type="button"
                      onClick={() => setShowConfirmPassword((p) => !p)}
                      aria-label={
                        showConfirmPassword
                          ? "Hide confirm password"
                          : "Show confirm password"
                      }
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-700"
                    >
                      {showConfirmPassword ? (
                        <EyeOff className="w-4 h-4" />
                      ) : (
                        <Eye className="w-4 h-4" />
                      )}
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={loading}
                  className="btn-primary w-full py-3 text-sm font-semibold shadow-md shadow-brand-500/20 disabled:opacity-60"
                >
                  {loading ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Updating password...</span>
                    </>
                  ) : (
                    <>
                      <span>Update Password</span>
                      <ArrowRight className="w-4 h-4" />
                    </>
                  )}
                </button>
              </form>
            ) : (
              <Link
                href="/login"
                className="btn-primary w-full py-3 text-sm font-semibold inline-flex items-center justify-center gap-2"
              >
                <span>Back to Sign In</span>
                <ArrowRight className="w-4 h-4" />
              </Link>
            )}
          </>
        )}
      </div>
    </div>
  );
}
