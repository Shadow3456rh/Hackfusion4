import { createServerClient } from "@supabase/ssr";
import { isStaffRole, normalizeAppRole } from "./roles";
import type { User } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/db/prisma";
import { sanitizeNextPath } from "@/lib/auth/redirect";

export interface CallbackCookieToSet {
  name: string;
  value: string;
  options?: Record<string, unknown>;
}

export interface AuthCallbackDeps {
  createClient?: (
    request: NextRequest,
    onCookiesSet: (cookies: CallbackCookieToSet[]) => void
  ) => {
    auth: {
      exchangeCodeForSession: (code: string) => Promise<{
        data: { user: User | null };
        error: unknown;
      }>;
      getUser: () => Promise<{
        data: { user: User | null };
        error: unknown;
      }>;
    };
  };
  loadOrSyncProfile?: (user: User) => Promise<{
    phoneVerified: boolean;
    phonePromptSkipped: boolean;
  }>;
  phoneOnboardingEnabled?: boolean;
}

function resolveRequestOrigin(request: NextRequest): string {
  const url = new URL(request.url);
  const forwardedHost = request.headers.get("x-forwarded-host");
  const forwardedProto = request.headers.get("x-forwarded-proto") || "https";
  if (forwardedHost && !forwardedHost.includes(",")) {
    return `${forwardedProto}://${forwardedHost}`;
  }
  return url.origin;
}

function redirectWithPendingCookies(
  target: URL,
  pendingCookies: CallbackCookieToSet[]
): NextResponse {
  const res = NextResponse.redirect(target);
  for (const { name, value, options } of pendingCookies) {
    res.cookies.set(name, value, options as Parameters<typeof res.cookies.set>[2]);
  }
  return res;
}

async function defaultLoadOrSyncProfile(user: User): Promise<{
  phoneVerified: boolean;
  phonePromptSkipped: boolean;
}> {
  const meta = user.user_metadata ?? {};
  const metaName =
    (typeof meta.full_name === "string" && meta.full_name.trim()) ||
    (typeof meta.name === "string" && meta.name.trim()) ||
    null;

  try {
    const existing = await prisma.profile.findUnique({
      where: { id: user.id },
      select: {
        fullName: true,
        email: true,
        phoneVerified: true,
        phonePromptSkipped: true,
      },
    });

    if (!existing) {
      const created = await prisma.profile.upsert({
        where: { id: user.id },
        create: {
          id: user.id,
          fullName: metaName,
          email: user.email ?? null,
          phone: user.phone ?? null,
          phoneVerified: Boolean(user.phone_confirmed_at),
        },
        update: {
          ...(metaName ? { fullName: metaName } : {}),
          ...(user.email ? { email: user.email } : {}),
        },
        select: {
          phoneVerified: true,
          phonePromptSkipped: true,
        },
      });
      return {
        phoneVerified: Boolean(user.phone_confirmed_at || created.phoneVerified),
        phonePromptSkipped: created.phonePromptSkipped,
      };
    }

    if ((!existing.fullName && metaName) || (!existing.email && user.email)) {
      await prisma.profile.update({
        where: { id: user.id },
        data: {
          ...(!existing.fullName && metaName ? { fullName: metaName } : {}),
          ...(!existing.email && user.email ? { email: user.email } : {}),
        },
      });
    }

    return {
      phoneVerified: Boolean(user.phone_confirmed_at || existing.phoneVerified),
      phonePromptSkipped: existing.phonePromptSkipped,
    };
  } catch (err) {
    console.warn(
      "[Auth Callback] Could not load or sync public.profiles row:",
      err instanceof Error ? err.message : "unknown error"
    );
    return {
      phoneVerified: Boolean(user.phone_confirmed_at),
      phonePromptSkipped: false,
    };
  }
}

export async function handleAuthCallback(
  request: NextRequest,
  deps: AuthCallbackDeps = {}
): Promise<NextResponse> {
  const url = new URL(request.url);
  const origin = resolveRequestOrigin(request);
  const errorParam = url.searchParams.get("error");
  const code = url.searchParams.get("code");
  const nextParam = url.searchParams.get("next");

  if (errorParam) {
    const authErrorCode =
      errorParam === "access_denied" ? "oauth_denied" : "oauth_error";
    const loginUrl = new URL("/login", origin);
    loginUrl.searchParams.set("authError", authErrorCode);
    return NextResponse.redirect(loginUrl);
  }

  if (!code) {
    const loginUrl = new URL("/login", origin);
    loginUrl.searchParams.set("authError", "oauth_missing_code");
    return NextResponse.redirect(loginUrl);
  }

  const pendingCookies: CallbackCookieToSet[] = [];

  try {
    const client = deps.createClient
      ? deps.createClient(request, (cookies) => pendingCookies.push(...cookies))
      : (() => {
          const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
          const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
          if (!supabaseUrl || !anonKey) {
            throw new Error("Missing Supabase environment variables");
          }
          return createServerClient(supabaseUrl, anonKey, {
            cookies: {
              getAll() {
                return request.cookies.getAll();
              },
              setAll(cookiesToSet) {
                pendingCookies.push(...cookiesToSet);
              },
            },
          });
        })();

    const { error: exchangeError } =
      await client.auth.exchangeCodeForSession(code);

    if (exchangeError) {
      const loginUrl = new URL("/login", origin);
      loginUrl.searchParams.set("authError", "oauth_exchange_failed");
      return NextResponse.redirect(loginUrl);
    }

    const {
      data: { user: verifiedUser },
      error: getUserError,
    } = await client.auth.getUser();

    if (getUserError || !verifiedUser) {
      const loginUrl = new URL("/login", origin);
      loginUrl.searchParams.set("authError", "oauth_exchange_failed");
      return NextResponse.redirect(loginUrl);
    }

    const role = normalizeAppRole(verifiedUser.app_metadata?.role);

    if (isStaffRole(role)) {
      return redirectWithPendingCookies(
        new URL("/dashboard", origin),
        pendingCookies
      );
    }

    const profileState = deps.loadOrSyncProfile
      ? await deps.loadOrSyncProfile(verifiedUser)
      : await defaultLoadOrSyncProfile(verifiedUser);

    const phoneOnboardingEnabled =
      deps.phoneOnboardingEnabled ??
      process.env.ENABLE_PHONE_ONBOARDING !== "false";

    if (
      phoneOnboardingEnabled &&
      !profileState.phoneVerified &&
      !profileState.phonePromptSkipped
    ) {
      return redirectWithPendingCookies(
        new URL("/onboarding/phone", origin),
        pendingCookies
      );
    }

    const safeNext = sanitizeNextPath(nextParam, "/report");
    return redirectWithPendingCookies(
      new URL(safeNext, origin),
      pendingCookies
    );
  } catch (err) {
    console.warn(
      "[Auth Callback] Unexpected OAuth callback failure:",
      err instanceof Error ? err.message : "unknown error"
    );
    const loginUrl = new URL("/login", origin);
    loginUrl.searchParams.set("authError", "oauth_exchange_failed");
    return NextResponse.redirect(loginUrl);
  }
}
