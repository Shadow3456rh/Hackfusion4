"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import Image from "next/image";
import {
  Lock,
  Mail,
  User,
  ArrowRight,
  AlertCircle,
  CheckCircle2,
  Eye,
  EyeOff,
  Mic,
  Layers,
  Sparkles,
  ArrowLeft,
  KeyRound,
  Loader2,
  RefreshCw,
} from "lucide-react";
import { CivitasLogo } from "@/components/ui/CivitasLogo";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { getClientAuthUser } from "@/lib/auth/client-auth";
import { isAdminRole, isOfficerRole, isStaffRole } from "@/lib/auth/roles";
import {
  getLoginQueryErrorMessage,
  sanitizeNextPath,
} from "@/lib/auth/redirect";
import {
  OTP_RESEND_COOLDOWN_SECONDS,
  canResendOtp,
  getOtpCooldownRemaining,
  isEmailNotConfirmedError,
  isObfuscatedExistingSignup,
  mapAuthErrorMessage,
  validatePassword,
  validateSignUpInput,
} from "@/lib/auth/validation";

type AuthView = "signin" | "signup" | "otp" | "forgot";

function GoogleIcon() {
  return (
    <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
      />
      <path
        fill="#34A853"
        d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
      />
      <path
        fill="#FBBC05"
        d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
      />
      <path
        fill="#EA4335"
        d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
      />
    </svg>
  );
}

export default function LoginPage() {
  const [view, setView] = useState<AuthView>("signin");

  // Shared feedback
  const [error, setError] = useState<string | null>(null);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);
  const [showAlreadyRegisteredAction, setShowAlreadyRegisteredAction] =
    useState(false);

  // Sign In state
  const [signInEmail, setSignInEmail] = useState("");
  const [signInPassword, setSignInPassword] = useState("");
  const [showSignInPassword, setShowSignInPassword] = useState(false);
  const [signInLoading, setSignInLoading] = useState(false);

  // Sign Up state
  const [fullName, setFullName] = useState("");
  const [signUpEmail, setSignUpEmail] = useState("");
  const [signUpPassword, setSignUpPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showSignUpPassword, setShowSignUpPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [signUpFieldErrors, setSignUpFieldErrors] = useState<{
    fullName?: string;
    email?: string;
    password?: string;
    confirmPassword?: string;
  }>({});
  const [signUpLoading, setSignUpLoading] = useState(false);

  // Email OTP state
  const [otpEmail, setOtpEmail] = useState("");
  const [otpCode, setOtpCode] = useState("");
  const [otpLoading, setOtpLoading] = useState(false);
  const [resendLoading, setResendLoading] = useState(false);
  const [lastOtpSentAt, setLastOtpSentAt] = useState<number | null>(null);
  const [cooldownSeconds, setCooldownSeconds] = useState(0);

  // Forgot password state
  const [forgotEmail, setForgotEmail] = useState("");
  const [forgotLoading, setForgotLoading] = useState(false);
  const [forgotSent, setForgotSent] = useState(false);

  // Google OAuth state
  const [googleLoading, setGoogleLoading] = useState(false);
  const [nextPath, setNextPath] = useState<string | null>(null);

  // Read authError / safe next query params & redirect already signed-in user
  useEffect(() => {
    let active = true;
    const params = new URLSearchParams(window.location.search);
    const queryError = getLoginQueryErrorMessage(params.get("authError"));
    if (queryError) {
      setError(queryError);
    }
    const rawNext = params.get("next");
    if (rawNext) {
      setNextPath(sanitizeNextPath(rawNext, "/report"));
    }

    (async () => {
      const existing = await getClientAuthUser();
      if (!active || !existing) return;
      window.location.assign(
        isAdminRole(existing.role)
          ? "/dashboard"
          : isOfficerRole(existing.role)
            ? "/officer"
            : "/"
      );
    })();
    return () => {
      active = false;
    };
  }, []);

  // Tick OTP resend cooldown timer
  useEffect(() => {
    if (!lastOtpSentAt) {
      setCooldownSeconds(0);
      return;
    }
    const updateRemaining = () => {
      const remaining = getOtpCooldownRemaining(
        lastOtpSentAt,
        Date.now(),
        OTP_RESEND_COOLDOWN_SECONDS
      );
      setCooldownSeconds(remaining);
    };
    updateRemaining();
    const id = window.setInterval(updateRemaining, 1000);
    return () => window.clearInterval(id);
  }, [lastOtpSentAt]);

  const switchView = (nextView: AuthView) => {
    setView(nextView);
    setError(null);
    setInfoMessage(null);
    setShowAlreadyRegisteredAction(false);
    setSignUpFieldErrors({});
    if (nextView === "forgot") {
      setForgotSent(false);
      if (signInEmail && !forgotEmail) {
        setForgotEmail(signInEmail);
      }
    }
  };

  const routeAfterAuth = (
    role: unknown,
    isNewSignup: boolean
  ): void => {
    if (isAdminRole(role)) {
      const adminTarget =
        nextPath && nextPath.startsWith("/dashboard")
          ? nextPath
          : "/dashboard";
      window.location.assign(adminTarget);
      return;
    }
    if (isOfficerRole(role)) {
      const officerTarget =
        nextPath && nextPath.startsWith("/officer") ? nextPath : "/officer";
      window.location.assign(officerTarget);
      return;
    }
    if (isStaffRole(role)) {
      window.location.assign("/officer");
      return;
    }
    if (
      isNewSignup &&
      process.env.NEXT_PUBLIC_ENABLE_PHONE_ONBOARDING !== "false"
    ) {
      window.location.assign("/onboarding/phone");
      return;
    }
    window.location.assign(nextPath || "/");
  };

  const handleSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfoMessage(null);
    setShowAlreadyRegisteredAction(false);

    const trimmedEmail = signInEmail.trim();
    if (!trimmedEmail || !signInPassword) {
      setError("Please enter both your email address and password.");
      return;
    }

    setSignInLoading(true);
    try {
      const supabase = createSupabaseBrowserClient();
      const { data, error: signInError } =
        await supabase.auth.signInWithPassword({
          email: trimmedEmail,
          password: signInPassword,
        });

      if (signInError) {
        console.warn("[Auth SignIn] Failed:", {
          code: signInError.code,
          status: signInError.status,
          message: signInError.message,
        });
        if (isEmailNotConfirmedError(signInError)) {
          await supabase.auth.resend({
            type: "signup",
            email: trimmedEmail,
          });
          setOtpEmail(trimmedEmail);
          setOtpCode("");
          setLastOtpSentAt(Date.now());
          setView("otp");
          setInfoMessage(
            "Your email is not verified yet. We sent a fresh 8-digit code to your inbox."
          );
          return;
        }
        setError(mapAuthErrorMessage(signInError, "signin"));
        return;
      }

      const role = data.user?.app_metadata?.role;
      routeAfterAuth(role, false);
    } catch (err) {
      setError(mapAuthErrorMessage(err, "signin"));
    } finally {
      setSignInLoading(false);
    }
  };

  const handleSignUp = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfoMessage(null);
    setShowAlreadyRegisteredAction(false);

    const validation = validateSignUpInput({
      fullName,
      email: signUpEmail,
      password: signUpPassword,
      confirmPassword,
    });
    setSignUpFieldErrors(validation.fieldErrors);
    if (!validation.valid) {
      return;
    }

    const trimmedEmail = signUpEmail.trim();
    setSignUpLoading(true);
    try {
      const supabase = createSupabaseBrowserClient();
      const { data, error: signUpError } = await supabase.auth.signUp({
        email: trimmedEmail,
        password: signUpPassword,
        options: {
          data: {
            full_name: fullName.trim(),
          },
        },
      });

      if (signUpError) {
        console.warn("[Auth SignUp] Failed:", {
          code: signUpError.code,
          status: signUpError.status,
          message: signUpError.message,
        });
        const mapped = mapAuthErrorMessage(signUpError, "signup");
        setError(mapped);
        if (mapped.toLowerCase().includes("already")) {
          setShowAlreadyRegisteredAction(true);
        }
        return;
      }

      if (isObfuscatedExistingSignup(data)) {
        setError("This email may already be registered. Try signing in instead.");
        setShowAlreadyRegisteredAction(true);
        return;
      }

      if (data.session && data.user) {
        routeAfterAuth(data.user.app_metadata?.role, true);
        return;
      }

      setOtpEmail(trimmedEmail);
      setOtpCode("");
      setLastOtpSentAt(Date.now());
      setView("otp");
    } catch (err) {
      setError(mapAuthErrorMessage(err, "signup"));
    } finally {
      setSignUpLoading(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfoMessage(null);

    const cleanCode = otpCode.replace(/\s+/g, "");
    if (!/^\d{6,8}$/.test(cleanCode)) {
      setError("Please enter the 8-digit verification code from your email.");
      return;
    }

    setOtpLoading(true);
    try {
      const supabase = createSupabaseBrowserClient();
      const { data, error: verifyError } = await supabase.auth.verifyOtp({
        email: otpEmail,
        token: cleanCode,
        type: "signup",
      });

      if (verifyError) {
        setError(mapAuthErrorMessage(verifyError, "otp"));
        return;
      }

      const role = data.user?.app_metadata?.role;
      routeAfterAuth(role, true);
    } catch (err) {
      setError(mapAuthErrorMessage(err, "otp"));
    } finally {
      setOtpLoading(false);
    }
  };

  const handleResendOtp = async () => {
    if (!canResendOtp(lastOtpSentAt)) return;
    setError(null);
    setInfoMessage(null);
    setResendLoading(true);

    try {
      const supabase = createSupabaseBrowserClient();
      const { error: resendError } = await supabase.auth.resend({
        type: "signup",
        email: otpEmail,
      });

      if (resendError) {
        setError(mapAuthErrorMessage(resendError, "resend"));
        return;
      }

      setLastOtpSentAt(Date.now());
      setInfoMessage("A new 8-digit verification code has been sent.");
    } catch (err) {
      setError(mapAuthErrorMessage(err, "resend"));
    } finally {
      setResendLoading(false);
    }
  };

  const handleForgotPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfoMessage(null);

    const trimmedEmail = forgotEmail.trim();
    if (!trimmedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setError("Please enter a valid email address.");
      return;
    }

    setForgotLoading(true);
    try {
      const supabase = createSupabaseBrowserClient();
      const { error: resetError } = await supabase.auth.resetPasswordForEmail(
        trimmedEmail,
        {
          redirectTo: `${window.location.origin}/auth/reset-password`,
        }
      );

      if (resetError) {
        setError(mapAuthErrorMessage(resetError, "reset"));
        return;
      }

      setForgotSent(true);
      setInfoMessage(
        `If an account exists for ${trimmedEmail}, we sent a password reset link. Check your inbox and Spam/Junk folder.`
      );
    } catch (err) {
      setError(mapAuthErrorMessage(err, "reset"));
    } finally {
      setForgotLoading(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setError(null);
    setInfoMessage(null);
    setGoogleLoading(true);

    try {
      const supabase = createSupabaseBrowserClient();
      const origin =
        window.location.origin ||
        process.env.NEXT_PUBLIC_SITE_URL ||
        "";
      if (!origin) {
        setError("Unable to determine callback URL. Please refresh and try again.");
        setGoogleLoading(false);
        return;
      }

      const redirectUrl = new URL("/auth/callback", origin);
      if (nextPath) {
        redirectUrl.searchParams.set("next", nextPath);
      }

      const { error: oauthError } = await supabase.auth.signInWithOAuth({
        provider: "google",
        options: {
          redirectTo: redirectUrl.toString(),
          queryParams: {
            prompt: "select_account",
          },
        },
      });

      if (oauthError) {
        setError("Could not start Google sign-in right now. Please try again.");
        setGoogleLoading(false);
      }
    } catch {
      setError("Could not start Google sign-in right now. Please try again.");
      setGoogleLoading(false);
    }
  };

  const pwChecks = validatePassword(signUpPassword).checks;

  return (
    <div className="min-h-screen bg-[#F1F5F4] flex items-center justify-center px-3 py-4 sm:p-6 lg:p-10 relative overflow-hidden">
      {/* Subtle Nordic radial accents */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-24 -left-24 w-96 h-96 rounded-full bg-[#0F172A]/10 blur-3xl"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -bottom-24 -right-24 w-96 h-96 rounded-full bg-brand-200/25 blur-3xl"
      />

      <div className="relative z-10 w-full max-w-5xl bg-white rounded-[2rem] shadow-drawer border border-[#DCE3E1] overflow-hidden grid grid-cols-1 lg:grid-cols-12">
        {/* LEFT PANEL: Editorial Brand & Visual Showcase */}
        <div className="lg:col-span-6 bg-gradient-to-br from-[#F1F5F4] via-[#FAFCFB] to-[#F1F5F9] p-5 sm:p-10 flex flex-col justify-between border-b lg:border-b-0 lg:border-r border-[#DCE3E1]">
          <div className="space-y-6">
            <div className="flex items-center justify-between">
              <Link href="/" className="inline-flex">
                <CivitasLogo size="md" />
              </Link>
              <Link
                href="/"
                className="inline-flex items-center gap-1 text-xs font-medium text-gray-500 hover:text-brand-600 transition-colors"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Home</span>
              </Link>
            </div>

            <div className="space-y-3 pt-2">
              <h1 className="font-heading text-3xl sm:text-4xl font-bold text-gray-900 leading-tight">
                Where every voice{" "}
                <span className="text-brand-500 italic font-semibold">
                  shapes the city.
                </span>
              </h1>
              <p className="text-sm text-gray-600 leading-relaxed">
                Report neighbourhood hazards in your own language and track
                real-time resolution from intake to closure.
              </p>
            </div>
          </div>

          <div className="my-6 flex justify-center">
            <Image
              src="/images/hero-civic-hub.webp"
              alt="Civitas Lens neighbourhood voice reporting"
              width={985}
              height={1024}
              className="w-full max-w-[340px] h-auto object-contain drop-shadow-sm"
            />
          </div>

          <div className="grid grid-cols-3 gap-2.5 pt-2">
            <div className="bg-white/90 backdrop-blur-sm rounded-xl p-2.5 border border-[#DCE3E1] text-center">
              <Mic className="w-4 h-4 text-[#F97316] mx-auto mb-1" />
              <p className="text-[11px] font-semibold text-[#0F172A]">
                Auto-Detect
              </p>
            </div>
            <div className="bg-white/90 backdrop-blur-sm rounded-xl p-2.5 border border-[#DCE3E1] text-center">
              <Sparkles className="w-4 h-4 text-[#334155] mx-auto mb-1" />
              <p className="text-[11px] font-semibold text-[#0F172A]">
                Tone Preserved
              </p>
            </div>
            <div className="bg-white/90 backdrop-blur-sm rounded-xl p-2.5 border border-[#DCE3E1] text-center">
              <Layers className="w-4 h-4 text-[#0F172A] mx-auto mb-1" />
              <p className="text-[11px] font-semibold text-[#0F172A]">
                150m Clusters
              </p>
            </div>
          </div>
        </div>

        {/* RIGHT PANEL: Auth Flows */}
        <div className="lg:col-span-6 p-5 sm:p-10 lg:p-11 flex flex-col justify-center space-y-5">
          {/* Heading + Mode Switcher */}
          {(view === "signin" || view === "signup") && (
            <>
              <div className="space-y-1">
                <h2 className="font-heading text-2xl sm:text-3xl font-bold text-gray-900">
                  {view === "signin" ? "Welcome back" : "Create your account"}
                </h2>
                <p className="text-sm text-gray-500">
                  {view === "signin"
                    ? "Sign in to submit grievances and track live status."
                    : "Sign up as a citizen to report and track neighbourhood issues."}
                </p>
              </div>

              <div
                className="grid grid-cols-2 gap-2 p-1 bg-cream-100 rounded-2xl border border-orange-100"
                role="tablist"
                aria-label="Authentication mode"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={view === "signin"}
                  onClick={() => switchView("signin")}
                  className={`py-2.5 px-3 rounded-xl text-xs sm:text-sm font-semibold transition-all ${
                    view === "signin"
                      ? "bg-white text-brand-600 shadow-sm border border-orange-100"
                      : "text-gray-600 hover:text-gray-900"
                  }`}
                >
                  Sign In
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={view === "signup"}
                  onClick={() => switchView("signup")}
                  className={`py-2.5 px-3 rounded-xl text-xs sm:text-sm font-semibold transition-all ${
                    view === "signup"
                      ? "bg-white text-brand-600 shadow-sm border border-orange-100"
                      : "text-gray-600 hover:text-gray-900"
                  }`}
                >
                  Sign Up
                </button>
              </div>
            </>
          )}

          {view === "otp" && (
            <div className="space-y-1.5">
              <button
                type="button"
                onClick={() => switchView("signup")}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-gray-500 hover:text-brand-600 transition-colors mb-1"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Back
              </button>
              <h2 className="font-heading text-2xl sm:text-3xl font-bold text-gray-900">
                Verify your email
              </h2>
              <p className="text-sm text-gray-600">
                We sent an 8-digit code to{" "}
                <span className="font-semibold text-gray-900">{otpEmail}</span>.
                If you don&apos;t see it, check your{" "}
                <span className="font-semibold text-amber-700">
                  Spam/Junk folder
                </span>
                .
              </p>
            </div>
          )}

          {view === "forgot" && (
            <div className="space-y-1.5">
              <button
                type="button"
                onClick={() => switchView("signin")}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-gray-500 hover:text-brand-600 transition-colors mb-1"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Back to Sign In
              </button>
              <h2 className="font-heading text-2xl sm:text-3xl font-bold text-gray-900">
                Reset password
              </h2>
              <p className="text-sm text-gray-500">
                Enter your registered email address and we&apos;ll send you a
                password recovery link.
              </p>
            </div>
          )}

          {/* Error & Info Banners */}
          {error && (
            <div
              role="alert"
              aria-live="polite"
              className="flex flex-col gap-2 rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs sm:text-sm text-red-700"
            >
              <div className="flex items-start gap-2.5">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
              {showAlreadyRegisteredAction && (
                <button
                  type="button"
                  onClick={() => {
                    setSignInEmail(signUpEmail.trim());
                    switchView("signin");
                  }}
                  className="self-start text-xs font-semibold text-brand-600 hover:underline pl-6"
                >
                  Switch to Sign In →
                </button>
              )}
            </div>
          )}

          {infoMessage && (
            <div
              role="status"
              aria-live="polite"
              className="flex items-start gap-2.5 rounded-xl bg-emerald-50 border border-emerald-200 px-3.5 py-2.5 text-xs sm:text-sm text-emerald-800"
            >
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600" />
              <span>{infoMessage}</span>
            </div>
          )}

          {/* SIGN IN FORM */}
          {view === "signin" && (
            <form onSubmit={handleSignIn} className="space-y-4">
              <div>
                <label
                  htmlFor="signin-email"
                  className="block text-xs font-semibold text-gray-600 mb-1.5"
                >
                  Email Address
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-gray-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    id="signin-email"
                    type="email"
                    autoComplete="email"
                    value={signInEmail}
                    onChange={(e) => setSignInEmail(e.target.value)}
                    placeholder="you@example.com"
                    className="input-field pl-10 py-2.5 text-sm"
                    disabled={signInLoading}
                    required
                  />
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label
                    htmlFor="signin-password"
                    className="block text-xs font-semibold text-gray-600"
                  >
                    Password
                  </label>
                  <button
                    type="button"
                    onClick={() => switchView("forgot")}
                    className="text-xs font-semibold text-brand-600 hover:text-brand-700 hover:underline"
                  >
                    Forgot password?
                  </button>
                </div>
                <div className="relative">
                  <Lock className="w-4 h-4 text-gray-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    id="signin-password"
                    type={showSignInPassword ? "text" : "password"}
                    autoComplete="current-password"
                    value={signInPassword}
                    onChange={(e) => setSignInPassword(e.target.value)}
                    placeholder="Enter your password"
                    className="input-field pl-10 pr-10 py-2.5 text-sm"
                    disabled={signInLoading}
                    required
                  />
                  <button
                    type="button"
                    onClick={() => setShowSignInPassword((p) => !p)}
                    aria-label={
                      showSignInPassword ? "Hide password" : "Show password"
                    }
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-700"
                  >
                    {showSignInPassword ? (
                      <EyeOff className="w-4 h-4" />
                    ) : (
                      <Eye className="w-4 h-4" />
                    )}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={signInLoading}
                className="btn-primary w-full py-3 text-sm font-semibold shadow-md shadow-brand-500/20 disabled:opacity-60"
              >
                {signInLoading ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Signing in...</span>
                  </>
                ) : (
                  <>
                    <span>Sign In</span>
                    <ArrowRight className="w-4 h-4" />
                  </>
                )}
              </button>
            </form>
          )}

          {/* SIGN UP FORM */}
          {view === "signup" && (
            <form onSubmit={handleSignUp} className="space-y-3.5" noValidate>
              <div>
                <label
                  htmlFor="signup-name"
                  className="block text-xs font-semibold text-gray-600 mb-1"
                >
                  Full Name
                </label>
                <div className="relative">
                  <User className="w-4 h-4 text-gray-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    id="signup-name"
                    type="text"
                    autoComplete="name"
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Aarav Sharma"
                    className="input-field pl-10 py-2.5 text-sm"
                    disabled={signUpLoading}
                    required
                  />
                </div>
                {signUpFieldErrors.fullName && (
                  <p className="text-xs text-red-600 mt-1">
                    {signUpFieldErrors.fullName}
                  </p>
                )}
              </div>

              <div>
                <label
                  htmlFor="signup-email"
                  className="block text-xs font-semibold text-gray-600 mb-1"
                >
                  Email Address
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-gray-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    id="signup-email"
                    type="email"
                    autoComplete="email"
                    value={signUpEmail}
                    onChange={(e) => setSignUpEmail(e.target.value)}
                    placeholder="you@example.com"
                    className="input-field pl-10 py-2.5 text-sm"
                    disabled={signUpLoading}
                    required
                  />
                </div>
                {signUpFieldErrors.email && (
                  <p className="text-xs text-red-600 mt-1">
                    {signUpFieldErrors.email}
                  </p>
                )}
              </div>

              <div>
                <label
                  htmlFor="signup-password"
                  className="block text-xs font-semibold text-gray-600 mb-1"
                >
                  Password
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-gray-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    id="signup-password"
                    type={showSignUpPassword ? "text" : "password"}
                    autoComplete="new-password"
                    value={signUpPassword}
                    onChange={(e) => setSignUpPassword(e.target.value)}
                    placeholder="At least 8 chars, 1 letter & 1 number"
                    className="input-field pl-10 pr-10 py-2.5 text-sm"
                    disabled={signUpLoading}
                    required
                  />
                  <button
                    type="button"
                    onClick={() => setShowSignUpPassword((p) => !p)}
                    aria-label={
                      showSignUpPassword ? "Hide password" : "Show password"
                    }
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-700"
                  >
                    {showSignUpPassword ? (
                      <EyeOff className="w-4 h-4" />
                    ) : (
                      <Eye className="w-4 h-4" />
                    )}
                  </button>
                </div>
                <div className="flex flex-wrap gap-x-3 gap-y-1 mt-1.5 text-[11px]">
                  <span
                    className={
                      pwChecks.minLength ? "text-emerald-600" : "text-gray-400"
                    }
                  >
                    • 8+ chars
                  </span>
                  <span
                    className={
                      pwChecks.hasLetter ? "text-emerald-600" : "text-gray-400"
                    }
                  >
                    • 1 letter
                  </span>
                  <span
                    className={
                      pwChecks.hasNumber ? "text-emerald-600" : "text-gray-400"
                    }
                  >
                    • 1 number
                  </span>
                </div>
                {signUpFieldErrors.password && (
                  <p className="text-xs text-red-600 mt-1">
                    {signUpFieldErrors.password}
                  </p>
                )}
              </div>

              <div>
                <label
                  htmlFor="signup-confirm-password"
                  className="block text-xs font-semibold text-gray-600 mb-1"
                >
                  Confirm Password
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-gray-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    id="signup-confirm-password"
                    type={showConfirmPassword ? "text" : "password"}
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Re-enter your password"
                    className="input-field pl-10 pr-10 py-2.5 text-sm"
                    disabled={signUpLoading}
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
                {signUpFieldErrors.confirmPassword && (
                  <p className="text-xs text-red-600 mt-1">
                    {signUpFieldErrors.confirmPassword}
                  </p>
                )}
              </div>

              <button
                type="submit"
                disabled={signUpLoading}
                className="btn-primary w-full py-3 text-sm font-semibold shadow-md shadow-brand-500/20 disabled:opacity-60"
              >
                {signUpLoading ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Creating account...</span>
                  </>
                ) : (
                  <>
                    <span>Create Account</span>
                    <ArrowRight className="w-4 h-4" />
                  </>
                )}
              </button>
            </form>
          )}

          {/* EMAIL OTP VERIFICATION FORM */}
          {view === "otp" && (
            <form onSubmit={handleVerifyOtp} className="space-y-4">
              <div>
                <label
                  htmlFor="otp-code"
                  className="block text-xs font-semibold text-gray-600 mb-1.5"
                >
                  8-Digit Verification Code
                </label>
                <div className="relative">
                  <KeyRound className="w-4 h-4 text-gray-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    id="otp-code"
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={8}
                    value={otpCode}
                    onChange={(e) =>
                      setOtpCode(e.target.value.replace(/\D/g, "").slice(0, 8))
                    }
                    placeholder="12345678"
                    className="input-field pl-10 py-3 text-center tracking-[0.35em] font-mono text-lg font-semibold"
                    disabled={otpLoading}
                    required
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={otpLoading || otpCode.length < 6}
                className="btn-primary w-full py-3 text-sm font-semibold shadow-md shadow-brand-500/20 disabled:opacity-60"
              >
                {otpLoading ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Verifying...</span>
                  </>
                ) : (
                  <>
                    <span>Verify</span>
                    <ArrowRight className="w-4 h-4" />
                  </>
                )}
              </button>

              <div className="flex items-center justify-between pt-2 border-t border-gray-100 text-xs">
                <span className="text-gray-500">Didn&apos;t get the email?</span>
                <button
                  type="button"
                  onClick={handleResendOtp}
                  disabled={resendLoading || cooldownSeconds > 0}
                  className="inline-flex items-center gap-1.5 font-semibold text-brand-600 hover:text-brand-700 disabled:text-gray-400 disabled:cursor-not-allowed"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 ${
                      resendLoading ? "animate-spin" : ""
                    }`}
                  />
                  {cooldownSeconds > 0
                    ? `Resend code in ${cooldownSeconds}s`
                    : resendLoading
                      ? "Sending..."
                      : "Resend code"}
                </button>
              </div>
            </form>
          )}

          {/* FORGOT PASSWORD FORM */}
          {view === "forgot" && (
            <form onSubmit={handleForgotPassword} className="space-y-4">
              <div>
                <label
                  htmlFor="forgot-email"
                  className="block text-xs font-semibold text-gray-600 mb-1.5"
                >
                  Email Address
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-gray-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    id="forgot-email"
                    type="email"
                    autoComplete="email"
                    value={forgotEmail}
                    onChange={(e) => setForgotEmail(e.target.value)}
                    placeholder="you@example.com"
                    className="input-field pl-10 py-2.5 text-sm"
                    disabled={forgotLoading}
                    required
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={forgotLoading}
                className="btn-primary w-full py-3 text-sm font-semibold shadow-md shadow-brand-500/20 disabled:opacity-60"
              >
                {forgotLoading ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Sending reset link...</span>
                  </>
                ) : (
                  <>
                    <span>
                      {forgotSent ? "Send another link" : "Send reset link"}
                    </span>
                    <ArrowRight className="w-4 h-4" />
                  </>
                )}
              </button>
            </form>
          )}

          {/* CONTINUE WITH GOOGLE */}
          {(view === "signin" || view === "signup") && (
            <div className="pt-2 space-y-3">
              <div className="relative flex items-center justify-center">
                <span className="h-px w-full bg-gray-200" />
                <span className="px-3 text-[11px] font-semibold uppercase tracking-wider text-gray-400 bg-white">
                  or
                </span>
                <span className="h-px w-full bg-gray-200" />
              </div>

              <button
                type="button"
                onClick={handleGoogleSignIn}
                disabled={googleLoading || signInLoading || signUpLoading}
                className="w-full inline-flex items-center justify-center gap-2.5 py-2.5 px-4 rounded-xl border border-gray-200 bg-white hover:bg-cream-50 hover:border-orange-200 text-sm font-semibold text-gray-800 shadow-sm transition-all disabled:opacity-60 disabled:cursor-not-allowed"
              >
                {googleLoading ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin text-brand-500" />
                    <span>Redirecting to Google...</span>
                  </>
                ) : (
                  <>
                    <GoogleIcon />
                    <span>Continue with Google</span>
                  </>
                )}
              </button>

              {process.env.NEXT_PUBLIC_SHOW_DEMO_HINT === "true" && (
                <details className="pt-1 text-center text-[11px] text-gray-500">
                  <summary className="cursor-pointer select-none font-medium text-gray-400 hover:text-gray-600 transition-colors">
                    Demo accounts (for hackathon judges)
                  </summary>
                  <p className="mt-1.5 text-gray-500 leading-relaxed">
                    Seeded via{" "}
                    <code className="font-mono text-[10px] bg-cream-100 px-1 py-0.5 rounded">
                      npm run auth:seed
                    </code>
                    : use the citizen or admin account configured in{" "}
                    <code className="font-mono text-[10px] bg-cream-100 px-1 py-0.5 rounded">
                      DEMO_CITIZEN_EMAIL
                    </code>{" "}
                    /{" "}
                    <code className="font-mono text-[10px] bg-cream-100 px-1 py-0.5 rounded">
                      DEMO_ADMIN_EMAIL
                    </code>
                    .
                  </p>
                </details>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
