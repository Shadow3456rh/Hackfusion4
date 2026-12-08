import "server-only";
import { NextResponse } from "next/server";
import type { Profile } from "@prisma/client";
import type { User } from "@supabase/supabase-js";
import { prisma } from "@/lib/db/prisma";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export type AppRole = "citizen" | "admin";

export class AuthError extends Error {
  readonly statusCode: 401 | 403;

  constructor(message: string, statusCode: 401 | 403) {
    super(message);
    this.name = "AuthError";
    this.statusCode = statusCode;
  }
}

export interface AuthenticatedUser {
  id: string;
  email: string | null;
  role: AppRole;
  fullName: string | null;
  phone: string | null;
  phoneVerified: boolean;
  phonePromptSkipped: boolean;
  preferences: Record<string, unknown>;
  user: User;
  profile: Profile | null;
}

export function getRoleFromUser(user: User): AppRole {
  return user.app_metadata?.role === "admin" ? "admin" : "citizen";
}

export function authErrorResponse(error: unknown): NextResponse | null {
  if (error instanceof AuthError) {
    return NextResponse.json(
      { success: false, error: error.message },
      { status: error.statusCode }
    );
  }
  return null;
}

/**
 * Resolves the verified Supabase Auth user via supabase.auth.getUser(),
 * never getSession() or unverified cookies, and loads their public.profiles row.
 */
export async function getCurrentUser(): Promise<AuthenticatedUser | null> {
  if (
    !process.env.NEXT_PUBLIC_SUPABASE_URL ||
    !process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  ) {
    return null;
  }

  let user: User | null = null;
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.auth.getUser();
    if (error || !data.user) {
      return null;
    }
    user = data.user;
  } catch (err) {
    console.warn(
      "[Auth Session] Supabase getUser failed:",
      err instanceof Error ? err.message : "unknown error"
    );
    return null;
  }

  let profile: Profile | null = null;
  try {
    profile = await prisma.profile.findUnique({
      where: { id: user.id },
    });
  } catch (err) {
    console.warn(
      "[Auth Session] Could not load public.profiles row (ensure supabase/auth_setup.sql has been executed):",
      err instanceof Error ? err.message : "unknown error"
    );
  }

  const meta = user.user_metadata ?? {};
  const metaName =
    typeof meta.full_name === "string"
      ? meta.full_name
      : typeof meta.name === "string"
        ? meta.name
        : null;

  const rawPrefs = profile?.preferences;
  const preferences =
    rawPrefs && typeof rawPrefs === "object" && !Array.isArray(rawPrefs)
      ? (rawPrefs as Record<string, unknown>)
      : {};

  return {
    id: user.id,
    email: user.email ?? profile?.email ?? null,
    role: getRoleFromUser(user),
    fullName: profile?.fullName ?? metaName,
    phone: profile?.phone ?? user.phone ?? null,
    phoneVerified: Boolean(user.phone_confirmed_at || profile?.phoneVerified),
    phonePromptSkipped: Boolean(profile?.phonePromptSkipped),
    preferences,
    user,
    profile,
  };
}

export async function requireUser(): Promise<AuthenticatedUser> {
  const current = await getCurrentUser();
  if (!current) {
    throw new AuthError("Authentication required", 401);
  }
  return current;
}

export async function requireRole(
  requiredRole: AppRole
): Promise<AuthenticatedUser> {
  const current = await requireUser();
  if (current.role !== requiredRole) {
    throw new AuthError(`Forbidden: ${requiredRole} role required`, 403);
  }
  return current;
}
