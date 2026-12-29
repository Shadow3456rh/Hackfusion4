import {
  isAdminRole,
  isOfficerRole,
  isStaffRole,
  isSuperAdminRole,
  type RawAppRole,
} from "./roles";

export interface MiddlewareRouteInput {
  pathname: string;
  signedIn: boolean;
  role: RawAppRole | null;
  phoneVerified: boolean;
  phonePromptSkipped: boolean;
  phoneOnboardingEnabled: boolean;
}

export type MiddlewareRouteDecision =
  | { type: "next" }
  | { type: "redirect"; destination: string }
  | { type: "json_error"; status: 401 | 403; error: string };

// Strictly SUPER_ADMIN only endpoints (SLA console, policy writes, account management, clock, demo)
const SUPER_ADMIN_ONLY_API_PREFIXES = [
  "/api/admin/accounts",
  "/api/policies/publish",
  "/api/policies/rollback",
  "/api/policies/validate",
  "/api/policies/audit",
  "/api/sla/bottlenecks",
  "/api/cron/sla",
  "/api/clock",
  "/api/demo",
];

// Operational ADMIN + SUPER_ADMIN endpoints (officers & citizens blocked)
const ADMIN_API_PREFIXES = [
  "/api/admin/assign",
  "/api/admin/inspections",
  "/api/officer/review",
  "/api/overview",
  "/api/policies/versions",
  "/api/clusters",
  "/api/incidents",
  "/api/outbox",
];

// Any active staff (OFFICER + ADMIN + SUPER_ADMIN)
const STAFF_API_PREFIXES = ["/api/officer/assigned", "/api/officer/queue"];

/**
 * Pure, loop-free routing decision helper shared by src/middleware.ts and unit tests.
 */
export function resolveMiddlewareDecision(
  input: MiddlewareRouteInput
): MiddlewareRouteDecision {
  const {
    pathname,
    signedIn,
    role,
    phoneVerified,
    phonePromptSkipped,
    phoneOnboardingEnabled,
  } = input;

  // 1a. Super Admin only API protection
  if (SUPER_ADMIN_ONLY_API_PREFIXES.some((prefix) => pathname.startsWith(prefix))) {
    if (!signedIn) {
      return { type: "json_error", status: 401, error: "Authentication required" };
    }
    if (!isSuperAdminRole(role)) {
      return {
        type: "json_error",
        status: 403,
        error: "Forbidden: super_admin role required",
      };
    }
    return { type: "next" };
  }

  // 1b. Admin + Super Admin API protection
  if (ADMIN_API_PREFIXES.some((prefix) => pathname.startsWith(prefix))) {
    if (!signedIn) {
      return { type: "json_error", status: 401, error: "Authentication required" };
    }
    if (!isAdminRole(role)) {
      return {
        type: "json_error",
        status: 403,
        error: "Forbidden: admin role required",
      };
    }
    return { type: "next" };
  }

  // 1c. Operational Staff (Officer + Admin + Super Admin) API protection
  if (STAFF_API_PREFIXES.some((prefix) => pathname.startsWith(prefix))) {
    if (!signedIn) {
      return { type: "json_error", status: 401, error: "Authentication required" };
    }
    if (!isStaffRole(role)) {
      return {
        type: "json_error",
        status: 403,
        error: "Forbidden: staff role required",
      };
    }
    return { type: "next" };
  }

  // 2. Other API routes stay accessible without page redirects (each enforces auth internally)
  if (pathname.startsWith("/api/")) {
    return { type: "next" };
  }

  // 3. Auth callback & password reset routes are always accessible
  if (pathname.startsWith("/auth/")) {
    return { type: "next" };
  }

  const admin = isAdminRole(role);
  const officer = isOfficerRole(role);
  const staff = isStaffRole(role);
  const needsOnboarding =
    phoneOnboardingEnabled &&
    signedIn &&
    !staff &&
    !phoneVerified &&
    !phonePromptSkipped;

  // 4. Authority dashboard (ADMIN + SUPER_ADMIN ONLY; officers go to /officer)
  if (pathname.startsWith("/dashboard")) {
    if (!signedIn) return { type: "redirect", destination: "/login" };
    if (officer) return { type: "redirect", destination: "/officer" };
    if (!admin) return { type: "redirect", destination: "/" };
    return { type: "next" };
  }

  // 5. Dedicated Officer Portal (OFFICER only; admins go to /dashboard)
  if (pathname.startsWith("/officer")) {
    if (!signedIn) return { type: "redirect", destination: "/login" };
    if (admin) return { type: "redirect", destination: "/dashboard" };
    if (!officer) return { type: "redirect", destination: "/" };
    return { type: "next" };
  }

  // 6. Citizen protected pages
  if (pathname.startsWith("/report") || pathname.startsWith("/my-reports")) {
    if (!signedIn) return { type: "redirect", destination: "/login" };
    if (admin) return { type: "redirect", destination: "/dashboard" };
    if (officer) return { type: "redirect", destination: "/officer" };
    if (needsOnboarding) return { type: "redirect", destination: "/onboarding/phone" };
    return { type: "next" };
  }

  // 7. Profile page (all signed-in roles)
  if (pathname.startsWith("/profile")) {
    if (!signedIn) return { type: "redirect", destination: "/login" };
    return { type: "next" };
  }

  // 8. Phone onboarding page (citizens only)
  if (pathname.startsWith("/onboarding/phone")) {
    if (!signedIn) return { type: "redirect", destination: "/login" };
    if (admin) return { type: "redirect", destination: "/dashboard" };
    if (officer) return { type: "redirect", destination: "/officer" };
    if (!phoneOnboardingEnabled || phoneVerified) {
      return { type: "redirect", destination: "/" };
    }
    return { type: "next" };
  }

  // 9. Login page
  if (pathname.startsWith("/login")) {
    if (!signedIn) return { type: "next" };
    if (admin) return { type: "redirect", destination: "/dashboard" };
    if (officer) return { type: "redirect", destination: "/officer" };
    return {
      type: "redirect",
      destination: needsOnboarding ? "/onboarding/phone" : "/",
    };
  }

  // 10. Public home page (/)
  return { type: "next" };
}
