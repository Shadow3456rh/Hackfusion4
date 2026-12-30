import assert from "node:assert/strict";
import { prisma } from "../src/lib/db/prisma";
import {
  ensureActivePolicyVersion,
  publishPolicyVersion,
  rollbackPolicyVersion,
  submitMissingFieldResponses,
} from "../src/lib/policy/engine";
import { runActionAgent } from "../src/lib/agents/action";
import { runPolicyAgent } from "../src/lib/agents/policy";
import { runDecisionAgent } from "../src/lib/agents/decision";
import type { IntakeAgentOutput } from "../src/lib/agents/intake";
import type { RagAgentOutput } from "../src/lib/agents/rag";
import { resolveMiddlewareDecision } from "../src/lib/auth/middleware-rules";
import {
  isStaffRole,
  isSuperadminRole,
  normalizeAppRole,
} from "../src/lib/auth/roles";

const TEST_PREFIX = `EXT01-TEST-${Date.now()}`;
const SUPERADMIN_ACTOR = {
  userId: "00000000-0000-0000-0000-000000000001",
  email: "superadmin@test.local",
  role: "superadmin",
};
const CITIZEN_USER_ID = "00000000-0000-0000-0000-000000000099";

async function main() {
  const createdReportIds: string[] = [];
  const createdPolicyVersionIds: string[] = [];
  const originalC001 = await prisma.category.findUnique({
    where: { category_id: "C001" },
  });
  assert.ok(originalC001, "Expected seeded category C001 to exist");

  // Also grab a second valid department for reassignment
  const altDept = await prisma.department.findFirst({
    where: { department_id: { not: originalC001.responsible_department_id } },
    orderBy: { department_id: "asc" },
  });
  assert.ok(altDept, "Expected an alternate department for reassignment test");

  // Track whether V1 already existed before this test run
  const existingV1 = await prisma.policyVersion.findUnique({
    where: { versionTag: "V1" },
  });
  const existingNonV1 = await prisma.policyVersion.findMany({
    where: { versionNumber: { gt: 1 } },
    select: { id: true, versionTag: true },
  });
  assert.equal(
    existingNonV1.length,
    0,
    `Expected clean DB at V1 before running destructive sequence test (found: ${existingNonV1
      .map((v) => v.versionTag)
      .join(", ")})`
  );

  // Snapshot all existing open C001 reports so they are restored identically in finally
  const existingOpenC001 = await prisma.report.findMany({
    where: {
      categoryId: "C001",
      status: { notIn: ["RESOLVED", "CLOSED"] },
    },
    select: {
      id: true,
      departmentId: true,
      assigneeId: true,
      slaDueAt: true,
      breachRisk: true,
      breachRiskScore: true,
      appliedPolicyVersionTag: true,
      appliedPolicyVersionId: true,
      customFieldsJson: true,
    },
  });
  const existingOpenC001Ids = existingOpenC001.map((r) => r.id);

  const testStartTime = new Date();
  let passed = 0;
  const recordPass = (name: string) => {
    passed += 1;
    console.log(`PASS: ${name}`);
  };

  try {
    // ──────────────────────────────────────────────────────────────
    // TEST 1 — Role-Based Access Control (3 roles + middleware + HTTP)
    // ──────────────────────────────────────────────────────────────
    assert.equal(normalizeAppRole("admin"), "admin");
    assert.equal(normalizeAppRole("superadmin"), "super_admin");
    assert.equal(normalizeAppRole("super_admin"), "super_admin");
    assert.equal(normalizeAppRole("officer"), "officer");
    assert.equal(normalizeAppRole("citizen"), "citizen");
    assert.equal(isStaffRole("super_admin"), true);
    assert.equal(isStaffRole("admin"), true);
    assert.equal(isStaffRole("officer"), true);
    assert.equal(isStaffRole("citizen"), false);
    assert.equal(isSuperadminRole("super_admin"), true);
    assert.equal(isSuperadminRole("superadmin"), true);
    assert.equal(isSuperadminRole("admin"), false);
    assert.equal(isSuperadminRole("officer"), false);
    assert.equal(isSuperadminRole("citizen"), false);

    // Middleware RBAC matrix
    const superadminRoutes = [
      "/api/policies/publish",
      "/api/policies/rollback",
      "/api/policies/validate",
      "/api/policies/audit",
    ];
    for (const pathname of superadminRoutes) {
      const unauth = resolveMiddlewareDecision({
        pathname,
        signedIn: false,
        role: null,
        phoneVerified: false,
        phonePromptSkipped: false,
        phoneOnboardingEnabled: false,
      });
      assert.equal(unauth.type, "json_error");
      if (unauth.type === "json_error") assert.equal(unauth.status, 401);

      const citizen = resolveMiddlewareDecision({
        pathname,
        signedIn: true,
        role: "citizen",
        phoneVerified: true,
        phonePromptSkipped: false,
        phoneOnboardingEnabled: false,
      });
      assert.equal(citizen.type, "json_error");
      if (citizen.type === "json_error") assert.equal(citizen.status, 403);

      const officer = resolveMiddlewareDecision({
        pathname,
        signedIn: true,
        role: "officer",
        phoneVerified: true,
        phonePromptSkipped: false,
        phoneOnboardingEnabled: false,
      });
      assert.equal(officer.type, "json_error");
      if (officer.type === "json_error") assert.equal(officer.status, 403);

      const superadmin = resolveMiddlewareDecision({
        pathname,
        signedIn: true,
        role: "superadmin",
        phoneVerified: true,
        phonePromptSkipped: false,
        phoneOnboardingEnabled: false,
      });
      assert.equal(superadmin.type, "next");
    }

    // Officer can read /api/policies/versions and access /dashboard
    assert.equal(
      resolveMiddlewareDecision({
        pathname: "/api/policies/versions",
        signedIn: true,
        role: "officer",
        phoneVerified: true,
        phonePromptSkipped: false,
        phoneOnboardingEnabled: false,
      }).type,
      "next"
    );
    assert.equal(
      resolveMiddlewareDecision({
        pathname: "/api/policies/versions",
        signedIn: true,
        role: "citizen",
        phoneVerified: true,
        phonePromptSkipped: false,
        phoneOnboardingEnabled: false,
      }).type,
      "json_error"
    );
    assert.equal(
      resolveMiddlewareDecision({
        pathname: "/dashboard",
        signedIn: true,
        role: "officer",
        phoneVerified: true,
        phonePromptSkipped: false,
        phoneOnboardingEnabled: false,
      }).type,
      "next"
    );
    assert.equal(
      resolveMiddlewareDecision({
        pathname: "/dashboard",
        signedIn: true,
        role: "citizen",
        phoneVerified: true,
        phonePromptSkipped: false,
        phoneOnboardingEnabled: false,
      }).type,
      "redirect"
    );

    // Optional live server auth verification (if server is running on localhost:3000)
    try {
      const base = process.env.TEST_BASE_URL || "http://localhost:3000";
      const pubRes = await fetch(`${base}/api/policies/publish`, { method: "POST" });
      assert.equal(pubRes.status, 401, "Expected 401 unauth on POST /api/policies/publish");
      const audRes = await fetch(`${base}/api/policies/audit`);
      assert.equal(audRes.status, 401, "Expected 401 unauth on GET /api/policies/audit");
      const actRes = await fetch(`${base}/api/policies/active`);
      assert.equal(actRes.status, 401, "Expected 401 unauth on GET /api/policies/active");
    } catch (err) {
      if ((err as { code?: string })?.code === "ERR_ASSERTION") throw err;
      // Ignore network-only connection error if running isolated without live server
    }

    recordPass("TEST 1 — RBAC (citizen, officer read-only, superadmin + legacy admin)");

    // Bootstrap V1 baseline
    const v1 = await ensureActivePolicyVersion();
    assert.equal(v1.versionTag, "V1");
    assert.equal(v1.status, "ACTIVE");

    // Seed two open C001 reports under V1:
    //  - openRecent: created 1 day ago (slaDueAt = createdAt + 5d)
    //  - openBackdated: created 4 days ago (will breach immediately when V2 cuts SLA to 2d!)
    const oneDayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const fourDaysAgo = new Date(Date.now() - 4 * 24 * 60 * 60 * 1000);

    const openRecent = await prisma.report.create({
      data: {
        trackingRef: `${TEST_PREFIX}-OPEN-1`,
        userId: CITIZEN_USER_ID,
        originalText: "Deep pothole near school gate",
        structuredDescription: "Deep pothole near school gate causing traffic hazard",
        categoryId: "C001",
        category: originalC001.category,
        subcategory: originalC001.subcategory,
        departmentId: originalC001.responsible_department_id,
        assigneeId: originalC001.default_assignee,
        severity: 3,
        status: "IN_PROGRESS",
        slaDueAt: new Date(oneDayAgo.getTime() + originalC001.sla_days * 86400_000),
        appliedPolicyVersionTag: "V1",
        appliedPolicyVersionId: v1.id,
        createdAt: oneDayAgo,
        customFieldsJson: {},
      },
    });
    createdReportIds.push(openRecent.id);

    const openBackdated = await prisma.report.create({
      data: {
        trackingRef: `${TEST_PREFIX}-OPEN-OLD`,
        userId: CITIZEN_USER_ID,
        originalText: "Older pothole awaiting repair for 4 days",
        structuredDescription: "Older pothole awaiting repair for 4 days",
        categoryId: "C001",
        category: originalC001.category,
        subcategory: originalC001.subcategory,
        departmentId: originalC001.responsible_department_id,
        assigneeId: originalC001.default_assignee,
        severity: 4,
        status: "ACKNOWLEDGED",
        slaDueAt: new Date(fourDaysAgo.getTime() + originalC001.sla_days * 86400_000),
        appliedPolicyVersionTag: "V1",
        appliedPolicyVersionId: v1.id,
        createdAt: fourDaysAgo,
        customFieldsJson: {},
      },
    });
    createdReportIds.push(openBackdated.id);

    // ──────────────────────────────────────────────────────────────
    // TEST 2 — Live Policy Update V1 → V2 (reassign dept, SLA, mandatory field)
    // ──────────────────────────────────────────────────────────────
    const v2Proposal = {
      targetVersionTag: "V2",
      idempotencyKey: `${TEST_PREFIX}-V2-KEY`,
      summary: "Reassign C001, reduce SLA to 2 days, require nearest_landmark",
      changeReason: "Extension 01 automated verification",
      categoryRules: [
        {
          categoryId: "C001",
          departmentId: altDept.department_id,
          slaDays: 2,
          defaultAssignee: "Rapid Repair Team B",
        },
      ],
      schemaFields: [
        {
          categoryId: "C001",
          fieldName: "nearest_landmark",
          fieldLabel: "Nearest Landmark",
          fieldType: "location" as const,
          required: true,
          helpText: "Provide a recognizable nearby landmark for crew routing.",
          displayOrder: 1,
          active: true,
        },
      ],
    };

    const v2Res = await publishPolicyVersion(v2Proposal, SUPERADMIN_ACTOR);
    assert.equal(v2Res.ok, true, `Expected V2 publish ok, got ${JSON.stringify(v2Res)}`);
    if (!v2Res.ok) throw new Error("V2 failed");
    assert.equal(v2Res.idempotentReplay, false);
    assert.equal(v2Res.statusCode, 201);
    assert.equal(v2Res.policyVersion.versionTag, "V2");
    createdPolicyVersionIds.push(v2Res.policyVersion.id);

    const openRecentAfter = await prisma.report.findUnique({
      where: { id: openRecent.id },
      include: {
        policyApplications: true,
        missingInfoRequests: true,
        statusUpdates: true,
      },
    });
    assert.ok(openRecentAfter);
    assert.equal(openRecentAfter.id, openRecent.id);
    assert.equal(openRecentAfter.trackingRef, openRecent.trackingRef);
    assert.equal(openRecentAfter.createdAt.getTime(), oneDayAgo.getTime());
    assert.equal(openRecentAfter.departmentId, altDept.department_id);
    assert.equal(openRecentAfter.assigneeId, "Rapid Repair Team B");
    assert.equal(openRecentAfter.appliedPolicyVersionTag, "V2");
    assert.ok(openRecentAfter.policyApplications.length >= 1, "Expected GrievancePolicyApplication record");
    assert.equal(
      openRecentAfter.missingInfoRequests.some(
        (m) => m.fieldName === "nearest_landmark" && m.status === "PENDING"
      ),
      true,
      "Expected pending MissingInfoRequest for nearest_landmark"
    );
    assert.ok(openRecentAfter.statusUpdates.length >= 1, "Expected migration status update history");

    recordPass("TEST 2 — Live Policy Update V1 → V2 migrates open grievance safely");

    // ──────────────────────────────────────────────────────────────
    // TEST 3 — Original Submission Date SLA Recalculation
    // ──────────────────────────────────────────────────────────────
    const openBackdatedAfter = await prisma.report.findUnique({
      where: { id: openBackdated.id },
    });
    assert.ok(openBackdatedAfter?.slaDueAt);
    const expectedOldDueMs = fourDaysAgo.getTime() + 2 * 86400_000;
    const actualOldDueMs = openBackdatedAfter.slaDueAt.getTime();
    assert.ok(
      Math.abs(actualOldDueMs - expectedOldDueMs) < 5000,
      `Expected SLA due date anchored to original createdAt + 2d (${new Date(expectedOldDueMs).toISOString()}), got ${new Date(actualOldDueMs).toISOString()}`
    );
    assert.ok(
      actualOldDueMs < Date.now(),
      "Expected backdated grievance to be overdue immediately after SLA reduction (never reset to publish date)"
    );
    assert.equal(openBackdatedAfter.breachRisk, "BREACHED");

    recordPass("TEST 3 — SLA recalculated strictly from original createdAt + new slaDays");

    // ──────────────────────────────────────────────────────────────
    // TEST 4 — New Grievance Uses Active V2 Immediately
    // ──────────────────────────────────────────────────────────────
    const liveC001 = await prisma.category.findUnique({
      where: { category_id: "C001" },
    });
    assert.ok(liveC001, "Expected live C001 category row");
    assert.equal(liveC001.responsible_department_id, altDept.department_id);
    assert.equal(liveC001.sla_days, 2);

    const intakeStub: IntakeAgentOutput = {
      category_id: "C001",
      category: liveC001.category,
      subcategory: liveC001.subcategory,
      resolvedCategory: liveC001,
      description: "Fresh pothole reported under V2",
      originalText: "Fresh pothole reported under V2",
      originalLanguage: "en",
      translatedText: "Fresh pothole reported under V2",
      structuredDescriptionHi: null,
      structuredDescriptionMr: null,
      summary: "Fresh pothole",
      location: {
        taluka: null,
        locationText: "MG Road Junction",
        coordinates: { lat: null, lng: null },
        address: null,
      },
      urgency: {
        severity: 3,
        urgencyReason: "Road hazard",
        safetyRisk: false,
        durationText: "1 day",
      },
      missing_details: [],
      confidence: 0.9,
      model: "test-stub",
      needsManualReview: false,
      emotion: {
        sentiment: "NEGATIVE",
        emotionTags: [],
        emotionIntensity: "LOW",
        abusiveLanguage: false,
        escalationFlag: false,
        toneRewriteNote: null,
        citizenVoiceSummary: "Fresh pothole",
      },
    };
    const ragStub: RagAgentOutput = {
      supportsResolution: false,
      matchedCount: 0,
      cases: [],
      warningCases: [],
      embeddingModel: "test-stub",
      embeddingDim: 0,
      summary: "No prior match",
    };
    const policyOut = runPolicyAgent({
      category: liveC001,
      confidence: 0.9,
      ragSupportsResolution: false,
    });
    const decisionOut = runDecisionAgent({
      intake: intakeStub,
      rag: ragStub,
      policy: policyOut,
      category: liveC001,
    });

    const newTrackingRef = `${TEST_PREFIX}-NEW-V2`;
    const actionResult = await runActionAgent({
      trackingRef: newTrackingRef,
      traceId: `${TEST_PREFIX}-TRACE`,
      intake: intakeStub,
      rag: ragStub,
      policy: policyOut,
      decision: decisionOut,
      customFields: {},
      userId: CITIZEN_USER_ID,
      skipClustering: true,
    });
    createdReportIds.push(actionResult.report.id);

    const newReport = await prisma.report.findUnique({
      where: { id: actionResult.report.id },
      include: { missingInfoRequests: true },
    });
    assert.ok(newReport);
    assert.equal(newReport.appliedPolicyVersionTag, "V2");
    assert.equal(newReport.departmentId, altDept.department_id);
    assert.ok(newReport.slaDueAt);
    const newExpectedDueMs = newReport.createdAt.getTime() + 2 * 86400_000;
    assert.ok(
      Math.abs(newReport.slaDueAt.getTime() - newExpectedDueMs) < 10_000,
      "Expected new grievance SLA due date to reflect V2 (2 days)"
    );
    assert.equal(
      newReport.missingInfoRequests.some((m) => m.fieldName === "nearest_landmark" && m.status === "PENDING"),
      true,
      "Expected missingInfoRequest on new V2 grievance omitting required nearest_landmark"
    );

    recordPass("TEST 4 — New grievances immediately use active V2 policy & schema");

    // ──────────────────────────────────────────────────────────────
    // TEST 5 — Invalid Update Rejected Safely (V2 remains active)
    // ──────────────────────────────────────────────────────────────
    const invalidRes = await publishPolicyVersion(
      {
        targetVersionTag: "V3",
        categoryRules: [
          {
            categoryId: "C001",
            departmentId: "DEPT-DOES-NOT-EXIST",
            slaDays: -3,
          },
        ],
        schemaFields: [
          {
            categoryId: "C001",
            fieldName: "bad_field",
            fieldLabel: "Bad Field",
            fieldType: "invalid_type" as unknown as "text",
            required: true,
          },
        ],
      },
      SUPERADMIN_ACTOR
    );
    assert.equal(invalidRes.ok, false);
    if (!invalidRes.ok) {
      assert.equal(invalidRes.statusCode, 400);
      assert.equal(invalidRes.activeVersionTag, "V2");
      assert.ok(invalidRes.errors.length >= 2);
    }
    const stillActive = await prisma.policyVersion.findFirst({ where: { status: "ACTIVE" } });
    assert.equal(stillActive?.versionTag, "V2");
    const failedAudit = await prisma.policyAuditLog.findFirst({
      where: {
        action: "POLICY_PUBLISH_FAILED",
        versionTag: "V3",
        createdAt: { gte: testStartTime },
      },
    });
    assert.ok(failedAudit, "Expected POLICY_PUBLISH_FAILED audit log entry");

    recordPass("TEST 5 — Invalid V3 rejected, V2 untouched, failure audited");

    // ──────────────────────────────────────────────────────────────
    // TEST 6 — Duplicate V2 Submission Is Idempotent
    // ──────────────────────────────────────────────────────────────
    const webhookCountBefore = await prisma.webhookEvent.count({
      where: { reportId: openRecent.id },
    });
    const missingCountBefore = await prisma.missingInfoRequest.count({
      where: { reportId: openRecent.id },
    });

    const dupRes = await publishPolicyVersion(v2Proposal, SUPERADMIN_ACTOR);
    assert.equal(dupRes.ok, true);
    if (dupRes.ok) {
      assert.equal(dupRes.idempotentReplay, true);
      assert.equal(dupRes.statusCode, 200);
      assert.equal(dupRes.policyVersion.versionTag, "V2");
    }

    const webhookCountAfter = await prisma.webhookEvent.count({
      where: { reportId: openRecent.id },
    });
    const missingCountAfter = await prisma.missingInfoRequest.count({
      where: { reportId: openRecent.id },
    });
    assert.equal(webhookCountAfter, webhookCountBefore, "No duplicate webhook events allowed");
    assert.equal(missingCountAfter, missingCountBefore, "No duplicate missing-info requests allowed");

    recordPass("TEST 6 — Duplicate V2 submission returns idempotent replay with zero duplicates");

    // ──────────────────────────────────────────────────────────────
    // TEST 7 — Strict Sequential Version Order (V4 rejected before V3)
    // ──────────────────────────────────────────────────────────────
    const outOfOrderRes = await publishPolicyVersion(
      {
        targetVersionTag: "V4",
        summary: "Skipping V3 intentionally",
        categoryRules: [
          {
            categoryId: "C001",
            departmentId: altDept.department_id,
            slaDays: 4,
          },
        ],
        schemaFields: v2Proposal.schemaFields,
      },
      SUPERADMIN_ACTOR
    );
    assert.equal(outOfOrderRes.ok, false);
    if (!outOfOrderRes.ok) {
      assert.equal(outOfOrderRes.statusCode, 409);
      assert.ok(
        outOfOrderRes.errors.some((e) => e.message.includes("V3")),
        "Expected error explaining V3 is required before V4"
      );
    }

    // Publish valid V3 then V4
    const v3Res = await publishPolicyVersion(
      {
        targetVersionTag: "V3",
        summary: "V3 SLA tuned to 3 days",
        categoryRules: [
          {
            categoryId: "C001",
            departmentId: altDept.department_id,
            slaDays: 3,
          },
        ],
        schemaFields: v2Proposal.schemaFields,
      },
      SUPERADMIN_ACTOR
    );
    assert.equal(v3Res.ok, true);
    if (!v3Res.ok) throw new Error("V3 failed");
    createdPolicyVersionIds.push(v3Res.policyVersion.id);

    const v4Res = await publishPolicyVersion(
      {
        targetVersionTag: "V4",
        summary: "V4 SLA tuned to 4 days",
        categoryRules: [
          {
            categoryId: "C001",
            departmentId: altDept.department_id,
            slaDays: 4,
          },
        ],
        schemaFields: v2Proposal.schemaFields,
      },
      SUPERADMIN_ACTOR
    );
    assert.equal(v4Res.ok, true);
    if (!v4Res.ok) throw new Error("V4 failed");
    createdPolicyVersionIds.push(v4Res.policyVersion.id);

    recordPass("TEST 7 — Strict sequential versioning (V4 rejected before V3; V3 → V4 succeed)");

    // ──────────────────────────────────────────────────────────────
    // TEST 8 — Policy History, Audit Trail, Citizen Follow-up & Immutable Rollback
    // ──────────────────────────────────────────────────────────────
    const allVersions = await prisma.policyVersion.findMany({
      orderBy: { versionNumber: "asc" },
    });
    assert.deepEqual(
      allVersions.map((v) => v.versionTag),
      ["V1", "V2", "V3", "V4"]
    );
    assert.equal(allVersions.filter((v) => v.status === "ACTIVE").length, 1);
    assert.equal(allVersions[3].status, "ACTIVE");

    // Citizen answers missing nearest_landmark on openRecent preserving trackingRef
    const answerRes = await submitMissingFieldResponses({
      reportIdOrRef: openRecent.trackingRef,
      responses: { nearest_landmark: "Opposite Central Library Gate" },
      actor: {
        userId: CITIZEN_USER_ID,
        email: "citizen@test.local",
        role: "citizen",
        isStaff: false,
      },
    });
    assert.equal(answerRes.ok, true);
    if (answerRes.ok) {
      // Submitting nearest_landmark once resolves the pending request across V2/V3/V4
      assert.ok(answerRes.resolvedCount >= 1, "Expected at least 1 resolved missing-info request");
      assert.equal(answerRes.report.trackingRef, openRecent.trackingRef);
      const saved = (answerRes.report.customFieldsJson || {}) as Record<string, unknown>;
      assert.equal(saved.nearest_landmark, "Opposite Central Library Gate");
      const remainingPending = await prisma.missingInfoRequest.count({
        where: {
          reportId: openRecent.id,
          fieldName: "nearest_landmark",
          status: "PENDING",
        },
      });
      assert.equal(remainingPending, 0, "Expected zero remaining PENDING requests for nearest_landmark");
    }

    // Rollback to V1 creates a NEW immutable version V5 (history V1..V5 intact)
    const rollbackRes = await rollbackPolicyVersion(
      { targetVersionTag: "V1", reason: "Verify immutable rollback flow" },
      SUPERADMIN_ACTOR
    );
    assert.equal(rollbackRes.ok, true);
    if (!rollbackRes.ok) throw new Error("Rollback failed");
    assert.equal(rollbackRes.policyVersion.versionTag, "V5");
    createdPolicyVersionIds.push(rollbackRes.policyVersion.id);

    const postRollbackVersions = await prisma.policyVersion.findMany({
      orderBy: { versionNumber: "asc" },
    });
    assert.deepEqual(
      postRollbackVersions.map((v) => v.versionTag),
      ["V1", "V2", "V3", "V4", "V5"]
    );

    const auditEntries = await prisma.policyAuditLog.findMany({
      where: { createdAt: { gte: testStartTime } },
      select: { action: true, actorEmail: true, versionTag: true },
    });
    assert.ok(auditEntries.some((a) => a.action === "POLICY_PUBLISHED" && a.versionTag === "V2"));
    assert.ok(auditEntries.some((a) => a.action === "POLICY_PUBLISH_FAILED"));
    assert.ok(auditEntries.some((a) => a.action === "POLICY_ROLLED_BACK" && a.versionTag === "V5"));
    assert.ok(auditEntries.every((a) => Boolean(a.actorEmail)));

    recordPass("TEST 8 — Full V1..V5 history, immutable rollback, citizen follow-up & audit logs");

    console.log(`\nALL ${passed}/8 EXTENSION 01 MANDATORY TESTS PASSED.`);
  } finally {
    // ── Safe cleanup so demo DB returns to clean baseline ──
    try {
      if (createdReportIds.length > 0) {
        await prisma.webhookEvent.deleteMany({
          where: { reportId: { in: createdReportIds } },
        });
        await prisma.notification.deleteMany({
          where: { reportId: { in: createdReportIds } },
        });
        await prisma.escalation.deleteMany({
          where: { reportId: { in: createdReportIds } },
        });
        await prisma.auditLog.deleteMany({
          where: { grievanceId: { in: createdReportIds } },
        });
        await prisma.missingInfoRequest.deleteMany({
          where: { reportId: { in: createdReportIds } },
        });
        await prisma.grievancePolicyApplication.deleteMany({
          where: { reportId: { in: createdReportIds } },
        });
        await prisma.statusUpdate.deleteMany({
          where: { reportId: { in: createdReportIds } },
        });
        await prisma.report.deleteMany({
          where: { id: { in: createdReportIds } },
        });
      }

      // Restore snapshotted existing open C001 reports and remove test-created child rows
      if (existingOpenC001Ids.length > 0) {
        await prisma.webhookEvent.deleteMany({
          where: {
            reportId: { in: existingOpenC001Ids },
            createdAt: { gte: testStartTime },
          },
        });
        await prisma.notification.deleteMany({
          where: {
            reportId: { in: existingOpenC001Ids },
            createdAt: { gte: testStartTime },
          },
        });
        await prisma.escalation.deleteMany({
          where: {
            reportId: { in: existingOpenC001Ids },
            createdAt: { gte: testStartTime },
          },
        });
        await prisma.auditLog.deleteMany({
          where: {
            grievanceId: { in: existingOpenC001Ids },
            timestamp: { gte: testStartTime },
          },
        });
        await prisma.missingInfoRequest.deleteMany({
          where: {
            reportId: { in: existingOpenC001Ids },
            createdAt: { gte: testStartTime },
          },
        });
        await prisma.grievancePolicyApplication.deleteMany({
          where: {
            reportId: { in: existingOpenC001Ids },
            appliedAt: { gte: testStartTime },
          },
        });
        await prisma.statusUpdate.deleteMany({
          where: {
            reportId: { in: existingOpenC001Ids },
            createdAt: { gte: testStartTime },
          },
        });

        for (const snap of existingOpenC001) {
          await prisma.report.update({
            where: { id: snap.id },
            data: {
              departmentId: snap.departmentId,
              assigneeId: snap.assigneeId,
              slaDueAt: snap.slaDueAt,
              breachRisk: snap.breachRisk,
              breachRiskScore: snap.breachRiskScore,
              appliedPolicyVersionTag: snap.appliedPolicyVersionTag,
              appliedPolicyVersionId: snap.appliedPolicyVersionId,
              customFieldsJson:
                snap.customFieldsJson === null
                  ? undefined
                  : (snap.customFieldsJson as object),
            },
          });
        }
      }

      if (createdPolicyVersionIds.length > 0) {
        await prisma.grievancePolicyApplication.deleteMany({
          where: { policyVersionId: { in: createdPolicyVersionIds } },
        });
        await prisma.missingInfoRequest.deleteMany({
          where: { policyVersionId: { in: createdPolicyVersionIds } },
        });
        await prisma.policySchemaField.deleteMany({
          where: { policyVersionId: { in: createdPolicyVersionIds } },
        });
        await prisma.policyVersion.deleteMany({
          where: { id: { in: createdPolicyVersionIds } },
        });
      }

      await prisma.policyAuditLog.deleteMany({
        where: { createdAt: { gte: testStartTime } },
      });

      // Restore C001 and mark V1 active again
      await prisma.category.update({
        where: { category_id: "C001" },
        data: {
          responsible_department_id: originalC001.responsible_department_id,
          responsible_department: originalC001.responsible_department,
          default_assignee: originalC001.default_assignee,
          sla_days: originalC001.sla_days,
          sensitive: originalC001.sensitive,
          identity_hiding: originalC001.identity_hiding,
          auto_resolution_allowed: originalC001.auto_resolution_allowed,
          policy_note: originalC001.policy_note,
        },
      });

      if (existingV1) {
        await prisma.policyVersion.update({
          where: { id: existingV1.id },
          data: { status: "ACTIVE" },
        });
      } else {
        await prisma.policyVersion.updateMany({
          where: { versionTag: "V1" },
          data: { status: "ACTIVE" },
        });
      }
    } catch (cleanupErr) {
      console.error("Cleanup warning:", cleanupErr);
    } finally {
      await prisma.$disconnect();
    }
  }
}

main().catch((err) => {
  console.error("TEST SUITE FAILED:", err);
  process.exit(1);
});
