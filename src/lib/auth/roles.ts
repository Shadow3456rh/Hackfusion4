// Shared pure 4-role RBAC helpers (safe for middleware, server routes, and client components)

export type AppRole = "citizen" | "officer" | "admin" | "super_admin";
export type RawAppRole =
  | AppRole
  | "superadmin"
  | "CITIZEN"
  | "OFFICER"
  | "ADMIN"
  | "SUPER_ADMIN";

/**
 * Normalizes Supabase `app_metadata.role` safely into one of the 4 canonical roles.
 * Legacy `"superadmin"` maps to `"super_admin"`. Missing/unknown values always fail closed to `"citizen"`.
 */
export function normalizeAppRole(raw: unknown): AppRole {
  if (typeof raw !== "string") return "citizen";
  const value = raw.trim().toLowerCase();
  if (value === "super_admin" || value === "superadmin") return "super_admin";
  if (value === "admin") return "admin";
  if (value === "officer") return "officer";
  return "citizen";
}

export function isSuperAdminRole(role: unknown): boolean {
  return normalizeAppRole(role) === "super_admin";
}

/** Alias retained for backward compatibility with Extension 01 callers. */
export function isSuperadminRole(role: unknown): boolean {
  return isSuperAdminRole(role);
}

/** Operational Admin or Super Admin (dashboard access). */
export function isAdminRole(role: unknown): boolean {
  const n = normalizeAppRole(role);
  return n === "admin" || n === "super_admin";
}

/** True only for dedicated field officers. */
export function isOfficerRole(role: unknown): boolean {
  return normalizeAppRole(role) === "officer";
}

/** Any authenticated municipal staff (officer, admin, super_admin). */
export function isStaffRole(role: unknown): boolean {
  const n = normalizeAppRole(role);
  return n === "officer" || n === "admin" || n === "super_admin";
}

export function getRoleDisplayLabel(role: unknown): string {
  const normalized = normalizeAppRole(role);
  if (normalized === "super_admin") return "Super Admin";
  if (normalized === "admin") return "Admin";
  if (normalized === "officer") return "Officer";
  return "Citizen";
}

export function getDefaultHomeForRole(role: unknown): string {
  const normalized = normalizeAppRole(role);
  if (normalized === "super_admin" || normalized === "admin") return "/dashboard";
  if (normalized === "officer") return "/officer";
  return "/my-reports";
}

export const ESCALATION_LADDER_LABELS: Record<number, string> = {
  1: "Level 1: Duty Officer",
  2: "Level 2: Supervisor",
  3: "Level 3: Senior Officer",
  4: "Final Stage: Human Intervention Required",
};

export function getEscalationLevelLabel(level: number): string {
  return ESCALATION_LADDER_LABELS[level] ?? ESCALATION_LADDER_LABELS[1];
}
