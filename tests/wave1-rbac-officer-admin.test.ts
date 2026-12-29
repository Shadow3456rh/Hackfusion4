import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  normalizeAppRole,
  isSuperAdminRole,
  isAdminRole,
  isOfficerRole,
  isStaffRole,
  getDefaultHomeForRole,
} from "../src/lib/auth/roles";
import { resolveMiddlewareDecision } from "../src/lib/auth/middleware-rules";
import { canAccessReport } from "../src/lib/auth/session";
import { checkPermissionViaRust } from "../src/lib/rust/authz";

async function main() {
  // 1. Canonical 4-role normalization
  assert.equal(normalizeAppRole("CITIZEN"), "citizen");
  assert.equal(normalizeAppRole("OFFICER"), "officer");
  assert.equal(normalizeAppRole("ADMIN"), "admin");
  assert.equal(normalizeAppRole("SUPER_ADMIN"), "super_admin");
  assert.equal(normalizeAppRole("superadmin"), "super_admin");
  assert.equal(normalizeAppRole("unknown"), "citizen");
  assert.equal(normalizeAppRole(null), "citizen");

  assert.equal(isSuperAdminRole("super_admin"), true);
  assert.equal(isSuperAdminRole("admin"), false);
  assert.equal(isAdminRole("admin"), true);
  assert.equal(isAdminRole("super_admin"), true);
  assert.equal(isAdminRole("officer"), false);
  assert.equal(isOfficerRole("officer"), true);
  assert.equal(isStaffRole("officer"), true);
  assert.equal(isStaffRole("citizen"), false);

  assert.equal(getDefaultHomeForRole("citizen"), "/my-reports");
  assert.equal(getDefaultHomeForRole("officer"), "/officer");
  assert.equal(getDefaultHomeForRole("admin"), "/dashboard");
  assert.equal(getDefaultHomeForRole("super_admin"), "/dashboard");

  // 2. Super Admin exclusive endpoints (ADMIN must receive 403!)
  const superOnlyPaths = [
    "/api/admin/accounts",
    "/api/policies/publish",
    "/api/policies/rollback",
    "/api/policies/validate",
    "/api/policies/audit",
    "/api/sla/bottlenecks",
    "/api/cron/sla",
    "/api/clock/advance",
    "/api/demo/reset",
  ];
  for (const pathname of superOnlyPaths) {
    const adminDec = resolveMiddlewareDecision({
      pathname,
      signedIn: true,
      role: "admin",
      phoneVerified: true,
      phonePromptSkipped: false,
      phoneOnboardingEnabled: false,
    });
    assert.equal(adminDec.type, "json_error", `Expected ADMIN blocked on ${pathname}`);
    if (adminDec.type === "json_error") assert.equal(adminDec.status, 403);

    const superDec = resolveMiddlewareDecision({
      pathname,
      signedIn: true,
      role: "super_admin",
      phoneVerified: true,
      phonePromptSkipped: false,
      phoneOnboardingEnabled: false,
    });
    assert.equal(superDec.type, "next", `Expected SUPER_ADMIN allowed on ${pathname}`);
  }

  // 3. Officer Portal vs Dashboard separation
  const officerDash = resolveMiddlewareDecision({
    pathname: "/dashboard",
    signedIn: true,
    role: "officer",
    phoneVerified: true,
    phonePromptSkipped: false,
    phoneOnboardingEnabled: false,
  });
  assert.deepEqual(officerDash, { type: "redirect", destination: "/officer" });

  const adminPortal = resolveMiddlewareDecision({
    pathname: "/officer",
    signedIn: true,
    role: "admin",
    phoneVerified: true,
    phonePromptSkipped: false,
    phoneOnboardingEnabled: false,
  });
  assert.deepEqual(adminPortal, { type: "redirect", destination: "/dashboard" });

  // 4. Resource-level access checks (assignment + revocation + deactivated)
  assert.equal(
    canAccessReport(
      { id: "off-1", role: "officer", isActive: true },
      { userId: "cit-1", assignedOfficerId: "off-1" }
    ),
    true
  );
  assert.equal(
    canAccessReport(
      { id: "off-1", role: "officer", isActive: true },
      { userId: "cit-1", assignedOfficerId: "off-2" }
    ),
    false
  );
  assert.equal(
    canAccessReport(
      { id: "off-1", role: "officer", isActive: false },
      { userId: "cit-1", assignedOfficerId: "off-1" }
    ),
    false
  );
  assert.equal(
    canAccessReport(
      { id: "cit-1", role: "citizen", isActive: true },
      { userId: "cit-2", assignedOfficerId: "off-1" }
    ),
    false
  );

  // 5. Rust / TS authz parity (deactivated, self-approval blocked, sensitive auto-resolve blocked)
  const selfApprove = await checkPermissionViaRust({
    role: "admin",
    isActive: true,
    userId: "u-1",
    action: "approve_repair_evidence",
    evidenceSubmittedByUserId: "u-1",
  });
  assert.equal(selfApprove.allowed, false);

  const sensitiveAuto = await checkPermissionViaRust({
    role: "super_admin",
    isActive: true,
    userId: "u-1",
    action: "auto_resolve",
    sensitive: true,
  });
  assert.equal(sensitiveAuto.allowed, false);

  // 6. Manual Escalate button removed from /dashboard
  const dashSrc = fs.readFileSync(
    path.join(process.cwd(), "src/app/dashboard/page.tsx"),
    "utf8"
  );
  assert.equal(dashSrc.includes("handleEscalateIncident"), false);
  assert.equal(dashSrc.includes("ReportAssignmentSection"), true);
  assert.equal(dashSrc.includes("/api/overview/stream"), true);
  assert.equal(dashSrc.includes("rejected=only"), true);
  assert.equal(dashSrc.includes("AdminAccountsPanel"), true);

  console.log("PASS: ALL WAVE 1 RBAC, OFFICER PORTAL & ADMIN WORKFLOW ASSERTIONS PASSED.");
}

main().catch((err) => {
  console.error("WAVE 1 TEST FAILED:", err);
  process.exit(1);
});
