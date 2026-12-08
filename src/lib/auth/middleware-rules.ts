export interface MiddlewareRouteInput {
  pathname: string;
  signedIn: boolean;
  role: "citizen" | "admin" | null;
  phoneVerified: boolean;
  phonePromptSkipped: boolean;
  phoneOnboardingEnabled: boolean;
}

export type MiddlewareRouteDecision =
  | { type: "next" }
  | { type: "redirect"; destination: string }
  | { type: "json_error"; status: 401 | 403; error: string };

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

  // 1. Admin & Officer API protection
  if (
    pathname.startsWith("/api/admin") ||
    pathname.startsWith("/api/officer")
  ) {
    if (!signedIn) {
      return { type: "json_error", status: 401, error: "Authentication required" };
    }
    if (role !== "admin") {
      return {
        type: "json_error",
        status: 403,
        error: "Forbidden: admin role required",
      };
    }
    return { type: "next" };
  }

  // 2. Onboarding API routes stay accessible without page redirects
  if (pathname.startsWith("/api/")) {
    return { type: "next" };
  }

  // 3. Auth callback & password reset routes are always accessible
  if (pathname.startsWith("/auth/")) {
    return { type: "next" };
  }

  const needsOnboarding =
    phoneOnboardingEnabled &&
    signedIn &&
    role === "citizen" &&
    !phoneVerified &&
    !phonePromptSkipped;

  // 4. Admin dashboard
  if (pathname.startsWith("/dashboard")) {
    if (!signedIn) return { type: "redirect", destination: "/login" };
    if (role !== "admin") return { type: "redirect", destination: "/" };
    return { type: "next" };
  }

  // 5. Onboarding routes (citizens only; already verified citizens bounce to /)
  if (pathname.startsWith("/onboarding")) {
    if (!signedIn) return { type: "redirect", destination: "/login" };
    if (role === "admin") return { type: "redirect", destination: "/dashboard" };
    if (pathname.startsWith("/onboarding/phone") && phoneVerified) {
      return { type: "redirect", destination: "/" };
    }
    return { type: "next" };
  }

  // 6. Protected citizen routes
  if (
    pathname.startsWith("/report") ||
    pathname.startsWith("/my-reports") ||
    pathname.startsWith("/profile")
  ) {
    if (!signedIn) return { type: "redirect", destination: "/login" };
    if (role === "admin") return { type: "redirect", destination: "/dashboard" };
    if (needsOnboarding) {
      return { type: "redirect", destination: "/onboarding/phone" };
    }
    return { type: "next" };
  }

  // 7. Login route
  if (pathname.startsWith("/login")) {
    if (!signedIn) return { type: "next" };
    if (role === "admin") return { type: "redirect", destination: "/dashboard" };
    if (needsOnboarding) {
      return { type: "redirect", destination: "/onboarding/phone" };
    }
    return { type: "redirect", destination: "/" };
  }

  // 8. Home route (/)
  if (pathname === "/" && signedIn) {
    if (role === "admin") return { type: "redirect", destination: "/dashboard" };
    if (needsOnboarding) {
      return { type: "redirect", destination: "/onboarding/phone" };
    }
  }

  return { type: "next" };
}
