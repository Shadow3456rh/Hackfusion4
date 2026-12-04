"use client";

import React, { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import Image from "next/image";
import {
  Lock,
  Mail,
  UserCheck,
  Shield,
  ArrowRight,
  AlertCircle,
  Eye,
  EyeOff,
  Mic,
  Layers,
  Sparkles,
  ArrowLeft,
} from "lucide-react";
import { CivitasLogo } from "@/components/ui/CivitasLogo";
import {
  DEMO_CREDENTIALS,
  getCurrentUser,
  loginWithCredentials,
  type UserRole,
} from "@/lib/auth/auth";

export default function LoginPage() {
  const router = useRouter();
  const [selectedRole, setSelectedRole] = useState<UserRole>("user");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const existing = getCurrentUser();
    if (existing) {
      router.replace(existing.role === "admin" ? "/dashboard" : "/");
    }
  }, [router]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const user = loginWithCredentials(email, password);
    if (!user) {
      setError("Invalid credentials. Use one of the demo accounts below.");
      return;
    }

    window.location.assign(user.role === "admin" ? "/dashboard" : "/");
  };

  const handleQuickLogin = (role: UserRole) => {
    const creds = DEMO_CREDENTIALS[role];
    setSelectedRole(role);
    setEmail(creds.email);
    setPassword(creds.password);
    const user = loginWithCredentials(creds.email, creds.password);
    if (user) {
      window.location.assign(user.role === "admin" ? "/dashboard" : "/");
    }
  };

  return (
    <div className="min-h-screen bg-cream-100 flex items-center justify-center p-4 sm:p-6 lg:p-10 relative overflow-hidden">
      {/* Subtle warm radial accents */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-24 -left-24 w-96 h-96 rounded-full bg-brand-200/30 blur-3xl"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -bottom-24 -right-24 w-96 h-96 rounded-full bg-amber-200/30 blur-3xl"
      />

      <div className="relative z-10 w-full max-w-5xl bg-white rounded-[2rem] shadow-drawer border border-orange-100/90 overflow-hidden grid grid-cols-1 lg:grid-cols-12">
        {/* LEFT PANEL: Editorial Brand & Visual Showcase */}
        <div className="lg:col-span-6 bg-gradient-to-br from-cream-200 via-cream-100 to-orange-50/80 p-8 sm:p-10 flex flex-col justify-between border-b lg:border-b-0 lg:border-r border-orange-100">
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
                Speak naturally.{" "}
                <span className="text-brand-500 italic font-semibold">
                  Be understood better.
                </span>
              </h1>
              <p className="text-sm text-gray-600 leading-relaxed">
                Whether you&apos;re a citizen reporting a neighbourhood hazard or an
                authority resolving city clusters, every voice is preserved.
              </p>
            </div>
          </div>

          {/* Center Visual */}
          <div className="my-6 flex justify-center">
            <Image
              src="/images/hero-civic.webp"
              alt="Civitas Lens neighbourhood voice reporting"
              width={480}
              height={320}
              className="w-full max-w-[340px] h-auto object-contain drop-shadow-sm"
            />
          </div>

          {/* 3 Compact Feature Pills */}
          <div className="grid grid-cols-3 gap-2.5 pt-2">
            <div className="bg-white/85 backdrop-blur-sm rounded-xl p-2.5 border border-orange-100 text-center">
              <Mic className="w-4 h-4 text-brand-500 mx-auto mb-1" />
              <p className="text-[11px] font-semibold text-gray-800">Auto-Detect</p>
            </div>
            <div className="bg-white/85 backdrop-blur-sm rounded-xl p-2.5 border border-orange-100 text-center">
              <Sparkles className="w-4 h-4 text-brand-500 mx-auto mb-1" />
              <p className="text-[11px] font-semibold text-gray-800">Tone Preserved</p>
            </div>
            <div className="bg-white/85 backdrop-blur-sm rounded-xl p-2.5 border border-orange-100 text-center">
              <Layers className="w-4 h-4 text-brand-500 mx-auto mb-1" />
              <p className="text-[11px] font-semibold text-gray-800">150m Clusters</p>
            </div>
          </div>
        </div>

        {/* RIGHT PANEL: Role-Aware Sign-In Form */}
        <div className="lg:col-span-6 p-8 sm:p-10 lg:p-12 flex flex-col justify-center space-y-6">
          <div className="space-y-1.5">
            <h2 className="font-heading text-2xl sm:text-3xl font-bold text-gray-900">
              Sign In
            </h2>
            <p className="text-sm text-gray-500">
              {selectedRole === "user"
                ? "Access citizen voice reporting and live issue tracking."
                : "Access the municipal operations console and incident clusters."}
            </p>
          </div>

          {/* Interactive Role Switcher */}
          <div className="grid grid-cols-2 gap-2 p-1 bg-cream-100 rounded-2xl border border-orange-100">
            <button
              type="button"
              onClick={() => {
                setSelectedRole("user");
                setEmail(DEMO_CREDENTIALS.user.email);
                setPassword(DEMO_CREDENTIALS.user.password);
                setError(null);
              }}
              className={`flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl text-xs sm:text-sm font-semibold transition-all ${
                selectedRole === "user"
                  ? "bg-white text-brand-600 shadow-sm border border-orange-100"
                  : "text-gray-600 hover:text-gray-900"
              }`}
            >
              <UserCheck className="w-4 h-4" />
              <span>Citizen User</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setSelectedRole("admin");
                setEmail(DEMO_CREDENTIALS.admin.email);
                setPassword(DEMO_CREDENTIALS.admin.password);
                setError(null);
              }}
              className={`flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl text-xs sm:text-sm font-semibold transition-all ${
                selectedRole === "admin"
                  ? "bg-white text-brand-600 shadow-sm border border-orange-100"
                  : "text-gray-600 hover:text-gray-900"
              }`}
            >
              <Shield className="w-4 h-4" />
              <span>Authority Admin</span>
            </button>
          </div>

          {error && (
            <div className="flex items-start gap-2.5 rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs sm:text-sm text-red-700">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1.5">
                Email or Username
              </label>
              <div className="relative">
                <Mail className="w-4 h-4 text-gray-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="citizen@civitas.in or admin@civitas.in"
                  className="input-field pl-10 py-2.5 text-sm"
                  required
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1.5">
                Password
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-gray-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type={showPassword ? "text" : "password"}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter password"
                  className="input-field pl-10 pr-10 py-2.5 text-sm"
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-700"
                >
                  {showPassword ? (
                    <EyeOff className="w-4 h-4" />
                  ) : (
                    <Eye className="w-4 h-4" />
                  )}
                </button>
              </div>
            </div>

            <button
              type="submit"
              className="btn-primary w-full py-3.5 text-sm font-semibold shadow-md shadow-brand-500/20"
            >
              <span>
                Sign In as {selectedRole === "admin" ? "Admin" : "User"}
              </span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </form>

          {/* 1-Click Demo Credentials */}
          <div className="pt-4 border-t border-gray-100 space-y-2.5">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-gray-400 text-center">
              Instant 1-Click Demo Access
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => handleQuickLogin("user")}
                className="text-left p-3 rounded-xl border border-gray-200 bg-cream-50 hover:border-brand-400 hover:bg-brand-50/50 transition-all"
              >
                <div className="flex items-center justify-between text-xs font-semibold text-gray-900">
                  <span className="inline-flex items-center gap-1.5">
                    <UserCheck className="w-3.5 h-3.5 text-brand-500" />
                    User
                  </span>
                  <ArrowRight className="w-3.5 h-3.5 text-gray-400" />
                </div>
                <p className="text-[11px] text-gray-500 mt-1 font-mono truncate">
                  {DEMO_CREDENTIALS.user.email}
                </p>
                <p className="text-[11px] text-gray-400 font-mono">
                  {DEMO_CREDENTIALS.user.password}
                </p>
              </button>

              <button
                type="button"
                onClick={() => handleQuickLogin("admin")}
                className="text-left p-3 rounded-xl border border-gray-200 bg-cream-50 hover:border-brand-400 hover:bg-brand-50/50 transition-all"
              >
                <div className="flex items-center justify-between text-xs font-semibold text-gray-900">
                  <span className="inline-flex items-center gap-1.5">
                    <Shield className="w-3.5 h-3.5 text-brand-600" />
                    Admin
                  </span>
                  <ArrowRight className="w-3.5 h-3.5 text-gray-400" />
                </div>
                <p className="text-[11px] text-gray-500 mt-1 font-mono truncate">
                  {DEMO_CREDENTIALS.admin.email}
                </p>
                <p className="text-[11px] text-gray-400 font-mono">
                  {DEMO_CREDENTIALS.admin.password}
                </p>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
