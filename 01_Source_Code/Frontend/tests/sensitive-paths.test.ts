import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";
import {
  StatusTransitionError,
  transitionGrievance,
  transitionStatus,
  validateStatusTransition,
} from "../src/lib/grievances/status-transition";
import { runGrievancePipeline } from "../src/lib/agents/pipeline";
import { updateStatusTool } from "../src/lib/agents/tools";
import { evaluatePolicyGate } from "../src/lib/grievances/policy";

const BASE_URL = process.env.TEST_BASE_URL || "";
const prisma = new PrismaClient();

async function main() {
  console.log("Running exhaustive Sensitive-Case & AGENTS.md invariant tests...");
  const createdIds: string[] = [];

  try {
    const sensitiveCat = await prisma.category.findFirst({
      where: { sensitive: true },
    });
    assert.ok(sensitiveCat, "Expected at least one sensitive=true category in DB");

    // Rule 3 check: Never allow automated REJECTED branch on any category
    assert.throws(
      () =>
        validateStatusTransition({
          actor: "AI_SYSTEM",
          targetStatus: "REJECTED",
          categorySensitive: false,
        }),
      StatusTransitionError
    );

    // Path 1: Pure validator blocks AI_SYSTEM setting RESOLVED or CLOSED on sensitive category
    for (const badStatus of ["RESOLVED", "CLOSED"] as const) {
      assert.throws(
        () =>
          validateStatusTransition({
            actor: "AI_SYSTEM",
            targetStatus: badStatus,
            categorySensitive: true,
          }),
        StatusTransitionError
      );
    }

    // Path 2: Policy gate never returns AUTO_RESOLVE for sensitive category even at confidence=1.0
    const gate = evaluatePolicyGate({
      category: sensitiveCat,
      confidence: 1.0,
      ragSupportsResolution: true,
    });
    assert.equal(gate.policyDecision, "HUMAN_REVIEW");
    assert.equal(gate.policyReason, "RULE_SENSITIVE");

    // Path 3: Full Pipeline run (agent) must never auto-close or mark RESOLVED/CLOSED
    const run = await runGrievancePipeline({
      transcript: `Sensitive grievance check for ${sensitiveCat.subcategory}`,
      skipClustering: true,
      ragOverride: { supportsResolution: true },
      preExtracted: {
        categoryId: sensitiveCat.category_id,
        category: sensitiveCat.category,
        subcategory: sensitiveCat.subcategory,
        confidence: 1.0,
        model: "sensitive-path-test",
        structuredDescription: `Sensitive incident under ${sensitiveCat.subcategory}`,
        locationText: "Kinwat",
        severity: 5,
      },
    });
    createdIds.push(run.id);
    assert.equal(run.decision.policyDecision, "HUMAN_REVIEW");
    assert.equal(run.decision.policyReason, "RULE_SENSITIVE");
    assert.equal(run.decision.targetStatus, "UNDER_REVIEW");

    // Path 4: Direct status-transition helper (transitionStatus) blocks AI_SYSTEM -> RESOLVED / CLOSED
    for (const badStatus of ["RESOLVED", "CLOSED"] as const) {
      await assert.rejects(
        () =>
          transitionStatus(run.id, badStatus, "AI_SYSTEM", {
            reasoning: `Sensitive test transitionStatus ${badStatus}`,
          }),
        (err: unknown) =>
          err instanceof StatusTransitionError && err.statusCode === 403
      );
    }

    // Path 5: Generic transitionGrievance script helper blocks AI_SYSTEM -> RESOLVED / CLOSED
    for (const badStatus of ["RESOLVED", "CLOSED"] as const) {
      await assert.rejects(
        () =>
          transitionGrievance({
            reportIdOrRef: run.id,
            targetStatus: badStatus,
            actor: "AI_SYSTEM",
            reasoning: `Sensitive test transitionGrievance ${badStatus}`,
          }),
        (err: unknown) =>
          err instanceof StatusTransitionError && err.statusCode === 403
      );
    }

    // Path 6: Action tool updateStatusTool blocks AI_SYSTEM -> RESOLVED / CLOSED
    for (const badStatus of ["RESOLVED", "CLOSED"] as const) {
      await assert.rejects(
        () =>
          updateStatusTool({
            reportId: run.id,
            newStatus: badStatus,
            actor: "AI_SYSTEM",
            reasoning: `Sensitive test updateStatusTool ${badStatus}`,
          }),
        (err: unknown) =>
          err instanceof StatusTransitionError && err.statusCode === 403
      );
    }

    // HTTP Paths (executed when TEST_BASE_URL is set to a running Next server)
    if (BASE_URL) {
      // Path 7: PATCH /api/incidents/[id] with actor=AI_SYSTEM -> RESOLVED (expect 403)
      const incPatchRes = await fetch(`${BASE_URL}/api/incidents/${run.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          status: "RESOLVED",
          actor: "AI_SYSTEM",
          reasoning: "Attempted AI close via incidents API",
        }),
      });
      assert.equal(incPatchRes.status, 403, "PATCH /api/incidents/[id] must reject AI_SYSTEM closing sensitive report");

      // Path 8: PATCH /api/mock/grievances/[id] with actor=AI_SYSTEM -> RESOLVED (expect 403)
      const mockPatchRes = await fetch(`${BASE_URL}/api/mock/grievances/${run.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          status: "RESOLVED",
          actor: "AI_SYSTEM",
          reasoning: "Attempted AI close via mock grievances API",
        }),
      });
      assert.equal(mockPatchRes.status, 403, "PATCH /api/mock/grievances/[id] must reject AI_SYSTEM closing sensitive report");

      // Move to RESOLVED legitimately via HUMAN_OFFICER first, then test Path 9 (Confirm API)
      const officerResolveRes = await fetch(`${BASE_URL}/api/incidents/${run.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          status: "RESOLVED",
          actor: "HUMAN_OFFICER",
          userId: "officer-verify",
          reasoning: "Officer verified sensitive resolution",
        }),
      });
      assert.ok(officerResolveRes.ok);

      // Path 9: POST /api/grievances/[id]/confirm with AI_SYSTEM -> CLOSED (expect 403)
      const confirmRes = await fetch(`${BASE_URL}/api/grievances/${run.id}/confirm`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ actor: "AI_SYSTEM" }),
      });
      assert.equal(confirmRes.status, 403, "POST /api/grievances/[id]/confirm must reject AI_SYSTEM closing sensitive report");

      const afterDb = await prisma.report.findUniqueOrThrow({ where: { id: run.id } });
      assert.equal(afterDb.status, "RESOLVED", "Sensitive report must remain RESOLVED until HUMAN_OFFICER closes");
    }

    console.log(
      JSON.stringify(
        {
          sensitiveCategoryTested: sensitiveCat.category_id,
          pathsBlockedForAiSystem: [
            "validateStatusTransition",
            "evaluatePolicyGate (RULE_SENSITIVE)",
            "runGrievancePipeline",
            "transitionStatus",
            "transitionGrievance",
            "updateStatusTool",
            ...(BASE_URL
              ? [
                  "PATCH /api/incidents/[id]",
                  "PATCH /api/mock/grievances/[id]",
                  "POST /api/grievances/[id]/confirm",
                ]
              : []),
          ],
          rejectedBranchBlocked: true,
        },
        null,
        2
      )
    );
    console.log("✅ All sensitive-case non-auto-close paths passed!");
  } finally {
    for (const id of createdIds) {
      await prisma.webhookEvent.deleteMany({ where: { reportId: id } });
      await prisma.report.delete({ where: { id } }).catch(() => {});
    }
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error("Sensitive path test failed:", err);
  process.exit(1);
});
