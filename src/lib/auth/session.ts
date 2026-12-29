import "server-only";
import { NextResponse } from "next/server";
import type { Profile } from "@prisma/client";
import type { User } from "@supabase/supabase-js";
import { prisma } from "@/lib/db/prisma";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  isAdminRole,
  isOfficerRole,
  isStaffRole,
  isSuperAdminRole,
  normalizeAppRole,
  type AppRole,
  type RawAppRole,
} from "./roles";

export type { AppRole, RawAppRole };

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
  isActive: boolean;
  departmentId: string | null;
  jurisdiction: string | null;
  escalationRank: number;
  preferences: Record<string, unknown>;
  user: User;
  profile: Profile | null;
}

export function getRoleFromUser(user: User): AppRole {
  return normalizeAppRole(user.app_metadata?.role);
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

  const role = getRoleFromUser(user);
  let profile: Profile | null = null;
  try {
    profile = await prisma.profile.findUnique({
      where: { id: user.id },
    });
    // Best-effort sync of role & lastLoginAt (throttled to avoid hot writes)
    if (profile) {
      const now = Date.now();
      const last = profile.lastLoginAt ? profile.lastLoginAt.getTime() : 0;
      if (profile.role !== role || now - last > 5 * 60_000) {
        void prisma.profile
          .update({
            where: { id: user.id },
            data: { role, lastLoginAt: new Date(now) },
          })
          .catch(() => {});
      }
    }
  } catch (err) {
    console.warn(
      "[Auth Session] Could not load public.profiles row:",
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
    role,
    fullName: profile?.fullName ?? metaName,
    phone: profile?.phone ?? user.phone ?? null,
    phoneVerified: Boolean(user.phone_confirmed_at || profile?.phoneVerified),
    phonePromptSkipped: Boolean(profile?.phonePromptSkipped),
    isActive: profile ? profile.isActive !== false : true,
    departmentId: profile?.departmentId ?? null,
    jurisdiction: profile?.jurisdiction ?? null,
    escalationRank: profile?.escalationRank ?? 1,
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
  if (!current.isActive) {
    throw new AuthError("Forbidden: account has been deactivated", 403);
  }
  return current;
}

export async function requireRole(
  requiredRole: RawAppRole | RawAppRole[]
): Promise<AuthenticatedUser> {
  const current = await requireUser();

  const matches = (targetRaw: RawAppRole): boolean => {
    const target = normalizeAppRole(targetRaw);
    if (target === "super_admin") return isSuperAdminRole(current.role);
    if (target === "admin") return isAdminRole(current.role);
    if (target === "officer") return isStaffRole(current.role);
    return current.role === target;
  };

  if (Array.isArray(requiredRole)) {
    if (!requiredRole.some(matches)) {
      throw new AuthError("Forbidden: insufficient role", 403);
    }
    return current;
  }

  if (!matches(requiredRole)) {
    throw new AuthError(`Forbidden: ${normalizeAppRole(requiredRole)} role required`, 403);
  }
  return current;
}

/** Allows officer, admin, and super_admin. */
export async function requireStaff(): Promise<AuthenticatedUser> {
  return requireRole("officer");
}

/** Alias for requireStaff(). */
export async function requireOfficer(): Promise<AuthenticatedUser> {
  return requireRole("officer");
}

/** Allows operational admin and super_admin (excludes field officers and citizens). */
export async function requireAdmin(): Promise<AuthenticatedUser> {
  return requireRole("admin");
}

/** Strictly super_admin only (policies, SLA console, admin accounts, clock, demo). */
export async function requireSuperAdmin(): Promise<AuthenticatedUser> {
  return requireRole("super_admin");
}

/** Alias retained for Extension 01 callers. */
export async function requireSuperadmin(): Promise<AuthenticatedUser> {
  return requireSuperAdmin();
}

/**
 * Reusable resource-level access check for grievance reports.
 * - `super_admin` / `admin`: full operational visibility
 * - `officer`: strictly assigned reports or active assigned work orders
 * - `citizen`: strictly own submitted reports
 */
export function canAccessReport(
  user: Pick<AuthenticatedUser, "id" | "role" | "isActive">,
  report: {
    userId: string | null;
    assignedOfficerId?: string | null;
    workOrders?: Array<{ assignedOfficerId: string | null }>;
  }
): boolean {
  if (!user.isActive) return false;
  if (isAdminRole(user.role)) return true;
  if (isOfficerRole(user.role)) {
    if (report.assignedOfficerId === user.id) return true;
    return Boolean(
      report.workOrders?.some((wo) => wo.assignedOfficerId === user.id)
    );
  }
  return report.userId === user.id;
}
