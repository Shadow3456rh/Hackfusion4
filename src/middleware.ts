import { NextResponse, type NextRequest } from "next/server";
import { updateSession } from "@/lib/supabase/middleware";
import { resolveMiddlewareDecision } from "@/lib/auth/middleware-rules";
import { normalizeAppRole, type AppRole } from "@/lib/auth/roles";

function redirectWithCookies(
  url: URL,
  baseResponse: NextResponse
): NextResponse {
  const redirectRes = NextResponse.redirect(url);
  baseResponse.cookies.getAll().forEach((cookie) => {
    redirectRes.cookies.set(cookie.name, cookie.value);
  });
  return redirectRes;
}

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // Refresh Supabase auth session via verified getUser() call
  const { response, user, supabase } = await updateSession(request);
  const role: AppRole | null = user
    ? normalizeAppRole(user.app_metadata?.role)
    : null;

  const phoneOnboardingEnabled =
    process.env.ENABLE_PHONE_ONBOARDING !== "false";

  let phoneVerified = Boolean(user?.phone_confirmed_at);
  let phonePromptSkipped = false;

  const needsProfileCheck =
    phoneOnboardingEnabled &&
    Boolean(user) &&
    role === "citizen" &&
    !pathname.startsWith("/api/") &&
    !pathname.startsWith("/auth/") &&
    !pathname.startsWith("/dashboard");

  if (needsProfileCheck && user && supabase) {
    try {
      const { data } = await supabase
        .from("profiles")
        .select("phone_verified, phone_prompt_skipped")
        .eq("id", user.id)
        .maybeSingle();

      if (data) {
        phoneVerified = phoneVerified || Boolean(data.phone_verified);
        phonePromptSkipped = Boolean(data.phone_prompt_skipped);
      }
    } catch {
      // Fail safe: do not block navigation on transient profile lookup errors
    }
  }

  const decision = resolveMiddlewareDecision({
    pathname,
    signedIn: Boolean(user),
    role,
    phoneVerified,
    phonePromptSkipped,
    phoneOnboardingEnabled,
  });

  if (decision.type === "json_error") {
    return NextResponse.json(
      { success: false, error: decision.error },
      { status: decision.status }
    );
  }

  if (decision.type === "redirect") {
    return redirectWithCookies(
      new URL(decision.destination, request.url),
      response
    );
  }

  return response;
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)",
  ],
};
