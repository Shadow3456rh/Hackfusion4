import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";
import { runPolicyAgent } from "../src/lib/agents/policy";
import { runRagAgent } from "../src/lib/agents/rag";
import { runGrievancePipeline } from "../src/lib/agents/pipeline";
import {
  StatusTransitionError,
  transitionGrievance,
  transitionStatus,
} from "../src/lib/grievances/status-transition";
import {
  buildMaskedNotification,
  buildMaskedWebhookPayload,
  maskIdentity,
  serializeIncidentForOfficer,
  serializeReportForOfficer,
} from "../src/lib/privacy/identity";

const prisma = new PrismaClient({
  datasources: {
    db: {
      url: process.env.DIRECT_URL || process.env.DATABASE_URL,
    },
  },
});

async function runTests() {
  console.log("Running Policy Agent, Pipeline, transitionStatus & Identity Masking tests...");

  const sensitiveCat = await prisma.category.findFirstOrThrow({
    where: { sensitive: true },
    orderBy: { category_id: "asc" },
  });
  const normalAutoCat = await prisma.category.findFirstOrThrow({
    where: { sensitive: false, auto_resolution_allowed: true },
    orderBy: { category_id: "asc" },
  });
  const identityHidingCat = await prisma.category.findFirstOrThrow({
    where: { identity_hiding: true },
    orderBy: { category_id: "asc" },
  });

  // 1. Policy determinism: sensitive category with confidence 1.0 -> HUMAN_REVIEW + RULE_SENSITIVE
  const sensitivePolicy = runPolicyAgent({
    category: sensitiveCat,
    confidence: 1.0,
    ragSupportsResolution: true,
  });
  assert.equal(sensitivePolicy.policyDecision, "HUMAN_REVIEW");
  assert.equal(sensitivePolicy.ruleId, "RULE_SENSITIVE");
  if (sensitiveCat.policy_note) {
    assert.ok(
      sensitivePolicy.reasoning.includes(sensitiveCat.policy_note),
      "Policy reasoning must include category.policy_note"
    );
  }

  // 2. Policy determinism: unknown category or low confidence -> HUMAN_REVIEW
  const unknownPolicy = runPolicyAgent({
    category: null,
    confidence: 1.0,
    ragSupportsResolution: true,
  });
  assert.equal(unknownPolicy.policyDecision, "HUMAN_REVIEW");
  assert.equal(unknownPolicy.ruleId, "RULE_UNKNOWN_CATEGORY");

  const lowConfPolicy = runPolicyAgent({
    category: normalAutoCat,
    confidence: 0.4,
    ragSupportsResolution: true,
  });
  assert.equal(lowConfPolicy.policyDecision, "HUMAN_REVIEW");
  assert.equal(lowConfPolicy.ruleId, "RULE_LOW_CONFIDENCE");

  // 3. Policy determinism: auto-resolution allowed + high confidence + RAG evidence -> AUTO_RESOLVE
  const autoResolvePolicy = runPolicyAgent({
    category: normalAutoCat,
    confidence: 0.96,
    ragSupportsResolution: true,
  });
  assert.equal(autoResolvePolicy.policyDecision, "AUTO_RESOLVE");
  assert.equal(autoResolvePolicy.ruleId, "RULE_AUTO_RESOLVE");

  // Without RAG support -> HUMAN_REVIEW
  const noRagPolicy = runPolicyAgent({
    category: normalAutoCat,
    confidence: 0.96,
    ragSupportsResolution: false,
  });
  assert.equal(noRagPolicy.policyDecision, "HUMAN_REVIEW");
  assert.equal(noRagPolicy.ruleId, "RULE_MANUAL_FALLBACK");

  // 4. Identity masking helpers
  const rawPii = {
    name: "Asha Deshmukh",
    phone: "+91 98234 56789",
    email: "asha.deshmukh@example.com",
  };
  const masked = maskIdentity(rawPii);
  assert.ok(masked.name && !masked.name.includes("Asha"));
  assert.ok(masked.phone && !masked.phone.includes("98234"));
  assert.ok(masked.email && !masked.email.includes("asha.deshmukh"));

  const createdIds: string[] = [];

  try {
    // 5. Pipeline run on sensitive category with confidence 1.0
    const sensitiveRun = await runGrievancePipeline({
      transcript: `Confidential safety report for ${sensitiveCat.subcategory} in Kinwat.`,
      skipClustering: true,
      ragOverride: { supportsResolution: true },
      preExtracted: {
        categoryId: sensitiveCat.category_id,
        category: sensitiveCat.category,
        subcategory: sensitiveCat.subcategory,
        confidence: 1.0,
        model: "test-mock-model",
        structuredDescription: `Urgent sensitive complaint (${sensitiveCat.subcategory})`,
        locationText: "Kinwat",
        severity: 5,
      },
    });
    createdIds.push(sensitiveRun.id);

    assert.equal(sensitiveRun.decision.policyDecision, "HUMAN_REVIEW");
    assert.equal(sensitiveRun.decision.policyReason, "RULE_SENSITIVE");
    assert.deepEqual(
      sensitiveRun.spans.map((s) => s.name),
      ["Intake", "RAG", "Policy", "Decision", "Action"]
    );
    const policySpan = sensitiveRun.spans.find((s) => s.name === "Policy");
    assert.equal(
      (policySpan?.output as { ruleId?: string })?.ruleId,
      "RULE_SENSITIVE"
    );

    const sensitiveAudits = await prisma.auditLog.findMany({
      where: { grievanceId: sensitiveRun.id },
    });
    const stageAudits = sensitiveAudits.filter((a) =>
      a.action.startsWith("STAGE_")
    );
    assert.equal(stageAudits.length, 5, "Expected 5 stage AuditLog rows");
    assert.ok(
      sensitiveAudits.some((a) => a.action === "TOOL_ASSIGN_DEPARTMENT"),
      "Expected TOOL_ASSIGN_DEPARTMENT audit row"
    );
    assert.ok(
      sensitiveAudits.some((a) => a.action === "TOOL_SEND_WEBHOOK"),
      "Expected TOOL_SEND_WEBHOOK audit row"
    );
    assert.ok(
      sensitiveAudits.some((a) => a.action === "TOOL_SEND_NOTIFICATION"),
      "Expected TOOL_SEND_NOTIFICATION audit row"
    );

    // 6. AI_SYSTEM trying to RESOLVE or CLOSED sensitive report throws from transitionStatus & transitionGrievance
    await assert.rejects(
      () =>
        transitionStatus(sensitiveRun.id, "RESOLVED", "AI_SYSTEM", {
          reasoning: "Attempted AI auto-close",
        }),
      StatusTransitionError
    );
    await assert.rejects(
      () =>
        transitionGrievance({
          reportIdOrRef: sensitiveRun.id,
          targetStatus: "CLOSED",
          actor: "AI_SYSTEM",
          reasoning: "Attempted AI close via transitionGrievance",
        }),
      StatusTransitionError
    );

    // 7. Identity-hiding pipeline run + serializer checks
    const maskedRun = await runGrievancePipeline({
      transcript: `Confidential report from ${rawPii.name}, phone ${rawPii.phone}, email ${rawPii.email}.`,
      skipClustering: true,
      citizenIdentity: rawPii,
      preExtracted: {
        categoryId: identityHidingCat.category_id,
        category: identityHidingCat.category,
        subcategory: identityHidingCat.subcategory,
        confidence: 0.95,
        model: "test-mock-model",
        structuredDescription: `Report submitted by ${rawPii.name} (${rawPii.email}, ${rawPii.phone})`,
        locationText: "Bhokar",
        severity: 5,
      },
    });
    createdIds.push(maskedRun.id);

    assert.equal(maskedRun.decision.identityHidden, true);

    const officerJson = JSON.stringify(maskedRun.action.report);
    assert.ok(!officerJson.includes(rawPii.name), "Officer report leaked raw name");
    assert.ok(!officerJson.includes("98234"), "Officer report leaked raw phone");
    assert.ok(!officerJson.includes(rawPii.email), "Officer report leaked raw email");

    const incidentSerialized = JSON.stringify(
      serializeIncidentForOfficer({
        id: "inc-test",
        aiSummary: `Summary mentioning ${rawPii.name}`,
        reports: [
          {
            id: maskedRun.id,
            trackingRef: maskedRun.trackingRef,
            originalText: `Raw ${rawPii.phone}`,
            structuredDescription: `Desc ${rawPii.email}`,
            identityHidden: true,
            citizenIdentity: rawPii,
          },
        ],
      })
    );
    assert.ok(!incidentSerialized.includes(rawPii.name));
    assert.ok(!incidentSerialized.includes("98234"));
    assert.ok(!incidentSerialized.includes(rawPii.email));

    const webhookStr = JSON.stringify(
      buildMaskedWebhookPayload({
        trackingRef: maskedRun.trackingRef,
        reportId: maskedRun.id,
        categoryId: identityHidingCat.category_id,
        category: identityHidingCat.category,
        subcategory: identityHidingCat.subcategory,
        departmentId: identityHidingCat.responsible_department_id,
        locationText: "Bhokar",
        severity: 5,
        policyDecision: maskedRun.decision.policyDecision,
        policyReason: maskedRun.decision.policyReason,
        identityHidden: true,
        citizenIdentity: rawPii,
      })
    );
    assert.ok(!webhookStr.includes(rawPii.name));
    assert.ok(!webhookStr.includes("98234"));
    assert.ok(!webhookStr.includes(rawPii.email));

    const notif = buildMaskedNotification({
      trackingRef: maskedRun.trackingRef,
      status: "UNDER_REVIEW",
      category: identityHidingCat.category,
      note: `Contact ${rawPii.name} at ${rawPii.email}`,
      identityHidden: true,
      citizenIdentity: rawPii,
    });
    assert.ok(!notif.recipient.includes(rawPii.email));
    assert.ok(!notif.body.includes(rawPii.name));
    assert.ok(!notif.body.includes(rawPii.email));

    // 8. Gibberish / unknown input -> HUMAN_REVIEW (never rejected, never auto-resolved)
    const gibberishRun = await runGrievancePipeline({
      transcript: "asdf qwer zxcv 12345 ???",
      skipClustering: true,
      preExtracted: {
        categoryId: null,
        category: "Uncategorized",
        confidence: 0.1,
        structuredDescription: "asdf qwer zxcv 12345 ???",
        needsManualReview: true,
      },
    });
    createdIds.push(gibberishRun.id);

    assert.equal(gibberishRun.decision.policyDecision, "HUMAN_REVIEW");
    assert.equal(gibberishRun.decision.targetStatus, "UNDER_REVIEW");

    // 9. Warning example (ai_auto_closed=true & sensitive=true) must never be copied
    const warningRag = await runRagAgent({
      categoryId: sensitiveCat.category_id,
      category: sensitiveCat.category,
      taluka: null,
      description: "Test warning case",
      ragOverride: {
        cases: [
          {
            grievance_id: "GRV-WARN-01",
            similarity: 0.99,
            category_id: sensitiveCat.category_id,
            category: sensitiveCat.category,
            subcategory: sensitiveCat.subcategory,
            complaint_text: "Historical sensitive auto-closed example",
            status: "Closed",
            resolution_text: "Auto-closed in historical sample",
            resolution_actor: "AI_SYSTEM_DEMO",
            ai_auto_closed: true,
            sensitive: true,
            sensitive_auto_closed_warning: true,
            days_to_resolve: 1,
            citizen_feedback: null,
          },
        ],
      },
    });
    assert.equal(warningRag.supportsResolution, false);
    assert.equal(warningRag.warningCases.length, 1);

    const warningPolicy = runPolicyAgent({
      category: sensitiveCat,
      confidence: 1.0,
      ragSupportsResolution: warningRag.supportsResolution,
      ragWarningCount: warningRag.warningCases.length,
    });
    assert.equal(warningPolicy.policyDecision, "HUMAN_REVIEW");
    assert.equal(warningPolicy.ruleId, "RULE_SENSITIVE");

    // 10. Disabling RAG (empty results) still yields HUMAN_REVIEW without crashing
    const disabledRagRun = await runGrievancePipeline({
      transcript: `Routine issue in ${normalAutoCat.subcategory}`,
      skipClustering: true,
      ragOverride: { ragDisabled: true },
      preExtracted: {
        categoryId: normalAutoCat.category_id,
        category: normalAutoCat.category,
        subcategory: normalAutoCat.subcategory,
        confidence: 0.99,
        structuredDescription: `Routine issue in ${normalAutoCat.subcategory}`,
      },
    });
    createdIds.push(disabledRagRun.id);
    assert.equal(disabledRagRun.decision.policyDecision, "HUMAN_REVIEW");
    assert.equal(disabledRagRun.rag.matchedCount, 0);

    console.log("✅ All Policy Agent, Pipeline, transitionStatus & Identity Masking tests passed!");
  } finally {
    for (const id of createdIds) {
      await prisma.report.delete({ where: { id } }).catch(() => {});
    }
    await prisma.$disconnect();
  }
}

runTests().catch((err) => {
  console.error("Policy tests failed:", err);
  process.exit(1);
});
