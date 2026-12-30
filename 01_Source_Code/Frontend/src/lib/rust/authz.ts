import { rustPostJson } from "./client";
import {
  isAdminRole,
  isOfficerRole,
  isSuperAdminRole,
  normalizeAppRole,
  type AppRole,
} from "@/lib/auth/roles";

export interface AuthzCheckInput {
  role: string;
  isActive: boolean;
  userId: string;
  action: string;
  departmentId?: string | null;
  resourceOwnerId?: string | null;
  assignedOfficerId?: string | null;
  workOrderOfficerId?: string | null;
  resourceDepartmentId?: string | null;
  sensitive?: boolean;
  evidenceSubmittedByUserId?: string | null;
  currentStatus?: string | null;
  targetStatus?: string | null;
}

export interface AuthzCheckResult {
  allowed: boolean;
  normalizedRole: AppRole;
  reason: string;
  engine: "rust" | "ts-fallback";
}

function fallbackEvaluate(input: AuthzCheckInput): AuthzCheckResult {
  const role = normalizeAppRole(input.role);
  if (!input.isActive) {
    return { allowed: false, normalizedRole: role, reason: "Account is deactivated", engine: "ts-fallback" };
  }
  const action = input.action.trim().toLowerCase();
  if (
    action === "approve_repair_evidence" &&
    input.evidenceSubmittedByUserId &&
    input.evidenceSubmittedByUserId === input.userId
  ) {
    return {
      allowed: false,
      normalizedRole: role,
      reason: "Officers and reviewers cannot approve their own submitted evidence",
      engine: "ts-fallback",
    };
  }
  if (action === "auto_resolve" && input.sensitive) {
    return {
      allowed: false,
      normalizedRole: role,
      reason: "Sensitive grievances require human verification",
      engine: "ts-fallback",
    };
  }
  if (
    [
      "policy_publish",
      "policy_rollback",
      "policy_validate",
      "policy_audit",
      "sla_console",
      "sla_sweep",
      "admin_account_manage",
      "clock_simulate",
      "demo_controls",
    ].includes(action)
  ) {
    return {
      allowed: isSuperAdminRole(role),
      normalizedRole: role,
      reason: isSuperAdminRole(role)
        ? "Authorized as super_admin"
        : `Action '${action}' requires super_admin role`,
      engine: "ts-fallback",
    };
  }
  if (
    [
      "dashboard_view",
      "report_assign",
      "report_reassign",
      "report_registry_view",
      "human_review",
      "approve_repair_evidence",
      "work_order_manage",
      "inspection_approve",
      "policy_versions_view",
    ].includes(action)
  ) {
    return {
      allowed: isAdminRole(role),
      normalizedRole: role,
      reason: isAdminRole(role)
        ? "Authorized for operational administration"
        : `Action '${action}' requires admin or super_admin role`,
      engine: "ts-fallback",
    };
  }
  if (["report_view", "report_update_progress", "repair_evidence_submit", "request_info"].includes(action)) {
    if (isAdminRole(role)) return { allowed: true, normalizedRole: role, reason: "Authorized by admin role", engine: "ts-fallback" };
    if (isOfficerRole(role)) {
      const assigned =
        input.assignedOfficerId === input.userId ||
        input.workOrderOfficerId === input.userId;
      if (action === "report_update_progress" && ["CLOSED", "REJECTED"].includes(input.targetStatus ?? "")) {
        return {
          allowed: false,
          normalizedRole: role,
          reason: "Officers cannot close or reject grievances directly",
          engine: "ts-fallback",
        };
      }
      return {
        allowed: assigned,
        normalizedRole: role,
        reason: assigned ? "Authorized by active assignment" : "Not actively assigned",
        engine: "ts-fallback",
      };
    }
    const owns = action === "report_view" && input.resourceOwnerId === input.userId;
    return {
      allowed: owns,
      normalizedRole: role,
      reason: owns ? "Authorized by ownership" : "Forbidden",
      engine: "ts-fallback",
    };
  }
  return { allowed: false, normalizedRole: role, reason: `Restricted action '${action}'`, engine: "ts-fallback" };
}

export async function checkPermissionViaRust(
  input: AuthzCheckInput
): Promise<AuthzCheckResult> {
  const res = await rustPostJson<
    AuthzCheckInput,
    { allowed: boolean; normalizedRole: AppRole; reason: string }
  >("/v1/authz/check", input);
  if (res) {
    return { ...res, engine: "rust" };
  }
  return fallbackEvaluate(input);
}
