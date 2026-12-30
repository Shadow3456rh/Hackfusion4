import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";

const BASE_URL = process.env.TEST_BASE_URL || "http://127.0.0.1:3099";
const prisma = new PrismaClient();

async function main() {
  console.log("Running Citizen Dispute, Confirm, Override, Queue & Evidence verification...");
  const createdReportIds: string[] = [];

  try {
    const [normalCat, sensitiveCat, hiddenCat, otherDept] = await Promise.all([
      prisma.category.findFirst({
        where: { sensitive: false, identity_hiding: false },
      }),
      prisma.category.findFirst({
        where: { sensitive: true },
      }),
      prisma.category.findFirst({
        where: { identity_hiding: true },
      }),
      prisma.department.findFirst({
        orderBy: { department_id: "desc" },
      }),
    ]);

    assert.ok(normalCat, "Expected normal category in DB");
    assert.ok(sensitiveCat, "Expected sensitive category in DB");
    assert.ok(hiddenCat, "Expected identity_hiding category in DB");
    assert.ok(otherDept, "Expected department in DB");

    // Helper to submit a report via API
    async function submitViaApi(opts: {
      cat: NonNullable<typeof normalCat>;
      desc: string;
      pii?: { name: string; phone: string; email: string };
    }) {
      const res = await fetch(`${BASE_URL}/api/report`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          originalText: opts.pii
            ? `${opts.desc} Reported by ${opts.pii.name} (${opts.pii.phone}, ${opts.pii.email}).`
            : opts.desc,
          originalLanguage: "en",
          categoryId: opts.cat.category_id,
          category: opts.cat.category,
          subcategory: opts.cat.subcategory,
          confidence: 0.91,
          model: "cap07-verify",
          summary: opts.desc,
          structuredDescription: opts.desc,
          sentiment: "frustrated",
          emotionTags: ["urgent", "concern"],
          emotionIntensity: "high",
          locationText: "Hingna Main Road, Nagpur",
          lat: 21.089,
          lng: 78.965,
          severity: 3,
          citizenIdentity: opts.pii,
        }),
      });
      const json = await res.json();
      assert.ok(res.ok && json.success, `Report POST failed: ${JSON.stringify(json)}`);
      createdReportIds.push(json.data.id);
      return json.data as { id: string; trackingRef: string; traceId: string };
    }

    const rNormal = await submitViaApi({
      cat: normalCat,
      desc: "Water supply pipeline broken near Hingna junction",
    });
    const rConfirmNormal = await submitViaApi({
      cat: normalCat,
      desc: "Blocked roadside drain near Hingna market",
    });
    const rSensitive = await submitViaApi({
      cat: sensitiveCat,
      desc: "Sensitive complaint needing officer review",
    });
    const secretPii = {
      name: "Meera Deshmukh",
      phone: "+91-9811223344",
      email: "meera.deshmukh@private.example",
    };
    const rHidden = await submitViaApi({
      cat: hiddenCat,
      desc: "Confidential hazard report near Umred",
      pii: secretPii,
    });

    // Resolve the first three by HUMAN_OFFICER so Citizen Dispute / Confirm tests apply
    for (const id of [rNormal.id, rConfirmNormal.id, rSensitive.id]) {
      const patchRes = await fetch(`${BASE_URL}/api/incidents/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          status: "RESOLVED",
          note: "Marked resolved by field team for citizen confirmation.",
          actor: "HUMAN_OFFICER",
          userId: "officer-setup",
        }),
      });
      const patchJson = await patchRes.json();
      assert.ok(patchRes.ok && patchJson.success, `Setup RESOLVE failed: ${JSON.stringify(patchJson)}`);
    }

    // =========================================================================
    // VERIFY 2: Dispute resolved report -> REOPENED, disputeCount +1, webhook, audit, human queue
    // =========================================================================
    const disputeRes = await fetch(`${BASE_URL}/api/grievances/${rNormal.id}/dispute`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        reason: "Water leak started again after temporary patch",
      }),
    });
    const disputeJson = await disputeRes.json();
    assert.ok(disputeRes.ok && disputeJson.success, `Dispute failed: ${JSON.stringify(disputeJson)}`);
    assert.equal(disputeJson.data.report.status, "REOPENED");
    assert.equal(disputeJson.data.report.disputeCount, 1);
    assert.equal(disputeJson.data.webhookEvent.eventType, "WORK_ORDER_REOPENED");
    assert.equal(disputeJson.data.auditLog.action, "STATUS_REOPENED");

    const humanQueueRes = await fetch(`${BASE_URL}/api/officer/queue?filter=human_review&limit=50`);
    const humanQueueJson = await humanQueueRes.json();
    assert.ok(humanQueueRes.ok && humanQueueJson.success);
    const reopenedInQueue = humanQueueJson.data.find(
      (item: { id: string }) => item.id === rNormal.id
    );
    assert.ok(reopenedInQueue, "Disputed/REOPENED report missing from human review queue API!");
    assert.equal(reopenedInQueue.disputeCount, 1);

    console.log("\n=== VERIFY 2: Dispute Endpoint & Human Queue Entry ===");
    console.log(
      JSON.stringify(
        {
          newStatus: disputeJson.data.report.status,
          disputeCount: disputeJson.data.report.disputeCount,
          webhookEvent: {
            id: disputeJson.data.webhookEvent.id,
            eventType: disputeJson.data.webhookEvent.eventType,
            mockWebhookId: disputeJson.data.webhookEvent.mockWebhookId,
            status: disputeJson.data.webhookEvent.status,
          },
          auditRow: {
            id: disputeJson.data.auditLog.id,
            actor: disputeJson.data.auditLog.actor,
            action: disputeJson.data.auditLog.action,
            reasoning: disputeJson.data.auditLog.reasoning,
          },
          presentInHumanReviewQueue: Boolean(reopenedInQueue),
          queueItemDisputeCount: reopenedInQueue.disputeCount,
        },
        null,
        2
      )
    );

    // =========================================================================
    // VERIFY 3: Confirm endpoint closes non-sensitive, blocks AI_SYSTEM closing sensitive
    // =========================================================================
    const confirmNormalRes = await fetch(
      `${BASE_URL}/api/grievances/${rConfirmNormal.id}/confirm`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ note: "Citizen verified issue is permanently resolved." }),
      }
    );
    const confirmNormalJson = await confirmNormalRes.json();
    assert.ok(
      confirmNormalRes.ok && confirmNormalJson.success,
      `Non-sensitive confirm failed: ${JSON.stringify(confirmNormalJson)}`
    );
    assert.equal(confirmNormalJson.data.report.status, "CLOSED");

    const confirmSensitiveRes = await fetch(
      `${BASE_URL}/api/grievances/${rSensitive.id}/confirm`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ actor: "AI_SYSTEM" }),
      }
    );
    const confirmSensitiveJson = await confirmSensitiveRes.json();
    assert.equal(confirmSensitiveRes.status, 403, "Expected 403 blocking AI_SYSTEM closing sensitive case");

    console.log("\n=== VERIFY 3: Confirm Endpoint (Allowed Non-Sensitive vs Blocked Sensitive AI_SYSTEM) ===");
    console.log(
      JSON.stringify(
        {
          nonSensitiveCloseStatus: confirmNormalJson.data.report.status,
          sensitiveAiConfirmHttpStatus: confirmSensitiveRes.status,
          sensitiveAiConfirmError: confirmSensitiveJson.error,
        },
        null,
        2
      )
    );

    // =========================================================================
    // VERIFY 4: Override without reason rejected (400); with reason writes HUMAN_OFFICER audit
    // =========================================================================
    const badOverrideRes = await fetch(`${BASE_URL}/api/officer/review`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        reportId: rNormal.id,
        action: "OVERRIDE",
        userId: "officer-sharma",
        targetStatus: "IN_PROGRESS",
      }),
    });
    const badOverrideJson = await badOverrideRes.json();
    assert.equal(badOverrideRes.status, 400, "Override without reason must be rejected with 400");

    const badAliasRes = await fetch(`${BASE_URL}/api/grievances/${rNormal.id}/override`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userId: "officer-sharma" }),
    });
    assert.equal(badAliasRes.status, 400, "Alias override without reason must be rejected with 400");

    const goodOverrideRes = await fetch(`${BASE_URL}/api/officer/review`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        reportId: rNormal.id,
        action: "OVERRIDE",
        userId: "officer-sharma",
        policyDecision: "HUMAN_REVIEW",
        targetStatus: "IN_PROGRESS",
        reason: "Officer inspected photo evidence and reopened repair crew ticket",
      }),
    });
    const goodOverrideJson = await goodOverrideRes.json();
    assert.ok(goodOverrideRes.ok && goodOverrideJson.success, `Override failed: ${JSON.stringify(goodOverrideJson)}`);
    assert.equal(goodOverrideJson.data.auditLog.actor, "HUMAN_OFFICER");
    assert.equal(goodOverrideJson.data.auditLog.userId, "officer-sharma");
    assert.equal(goodOverrideJson.data.auditLog.action, "HUMAN_POLICY_OVERRIDE");

    console.log("\n=== VERIFY 4: Override Validation & HUMAN_OFFICER Audit ===");
    console.log(
      JSON.stringify(
        {
          overrideWithoutReasonHttpStatus: badOverrideRes.status,
          overrideWithoutReasonError: badOverrideJson.error,
          overrideWithReasonAudit: {
            id: goodOverrideJson.data.auditLog.id,
            actor: goodOverrideJson.data.auditLog.actor,
            userId: goodOverrideJson.data.auditLog.userId,
            action: goodOverrideJson.data.auditLog.action,
            reasoning: goodOverrideJson.data.auditLog.reasoning,
          },
        },
        null,
        2
      )
    );

    // =========================================================================
    // VERIFY 5: Officer Queue API includes AI summary+unverified, sentiment, confidence, policy, duplicate group, SLA risk + identity masking
    // =========================================================================
    const [qNormalRes, qHiddenRes] = await Promise.all([
      fetch(`${BASE_URL}/api/officer/queue?reportId=${rNormal.id}`),
      fetch(`${BASE_URL}/api/officer/queue?reportId=${rHidden.id}`),
    ]);
    const [qNormalJson, qHiddenJson] = await Promise.all([
      qNormalRes.json(),
      qHiddenRes.json(),
    ]);
    assert.ok(qNormalRes.ok && qNormalJson.success && qNormalJson.data.length === 1);
    assert.ok(qHiddenRes.ok && qHiddenJson.success && qHiddenJson.data.length === 1);

    const qNormalItem = qNormalJson.data[0];
    assert.equal(qNormalItem.aiSummaryLabel, "AI-generated, unverified");
    assert.ok(qNormalItem.sentiment);
    assert.ok(typeof qNormalItem.confidence === "number");
    assert.ok(qNormalItem.policyDecision);
    assert.ok(qNormalItem.policyReason);
    assert.ok(qNormalItem.slaRisk);
    assert.ok("duplicateGroup" in qNormalItem);

    const qHiddenStr = JSON.stringify(qHiddenJson.data[0]);
    assert.ok(!qHiddenStr.includes(secretPii.name), "Queue leaked hidden name!");
    assert.ok(!qHiddenStr.includes("9811223344"), "Queue leaked hidden phone!");
    assert.ok(!qHiddenStr.includes(secretPii.email), "Queue leaked hidden email!");

    console.log("\n=== VERIFY 5: Officer Queue API Sample & Hidden Masking Check ===");
    console.log(
      JSON.stringify(
        {
          trackingRef: qNormalItem.trackingRef,
          aiSummary: qNormalItem.aiSummary,
          aiSummaryLabel: qNormalItem.aiSummaryLabel,
          sentiment: qNormalItem.sentiment,
          confidence: qNormalItem.confidence,
          policyDecision: qNormalItem.policyDecision,
          policyReason: qNormalItem.policyReason,
          duplicateGroup: qNormalItem.duplicateGroup,
          slaRisk: qNormalItem.slaRisk,
          disputeCount: qNormalItem.disputeCount,
          hiddenReportIdentityMasked: qHiddenJson.data[0].identityHidden === true,
          hiddenCitizenIdentityField: qHiddenJson.data[0].citizenIdentity,
        },
        null,
        2
      )
    );

    // =========================================================================
    // VERIFY 6: Evidence Panel API -> retrievedCases, policyRule, policyNote, confidence, traceUrl
    // =========================================================================
    const evRes = await fetch(`${BASE_URL}/api/grievances/${rNormal.id}/evidence`);
    const evJson = await evRes.json();
    assert.ok(evRes.ok && evJson.success, `Evidence GET failed: ${JSON.stringify(evJson)}`);
    assert.equal(evJson.data.unverifiedLabel, "AI-generated, unverified");
    assert.ok(Array.isArray(evJson.data.retrievedCases) && evJson.data.retrievedCases.length > 0);
    assert.ok(evJson.data.policyRule);
    assert.ok("policyNote" in evJson.data);
    assert.ok(typeof evJson.data.confidence === "number");
    assert.ok(typeof evJson.data.traceUrl === "string" && evJson.data.traceUrl.includes("traces/"));

    console.log("\n=== VERIFY 6: Evidence Panel API Response ===");
    console.log(
      JSON.stringify(
        {
          reportId: evJson.data.reportId,
          trackingRef: evJson.data.trackingRef,
          policyRule: evJson.data.policyRule,
          policyNote: evJson.data.policyNote,
          confidence: evJson.data.confidence,
          traceId: evJson.data.traceId,
          traceUrl: evJson.data.traceUrl,
          unverifiedLabel: evJson.data.unverifiedLabel,
          retrievedCases: evJson.data.retrievedCases.slice(0, 3).map((c: Record<string, unknown>) => ({
            grievance_id: c.grievance_id,
            similarity: c.similarity,
            category: c.category,
            resolution_text: c.resolution_text,
          })),
        },
        null,
        2
      )
    );

    // Check /chat & /track & /my-reports & /dashboard compile/serve 200
    for (const p of ["/chat", "/report", "/track", "/my-reports", "/dashboard"]) {
      const pageRes = await fetch(`${BASE_URL}${p}`);
      assert.ok(pageRes.ok, `Page ${p} returned ${pageRes.status}`);
    }
    console.log("\nAll pages (/chat, /report, /track, /my-reports, /dashboard) returned HTTP 200.");
    console.log("✅ All Dispute, Confirm, Override, Queue & Evidence verification checks passed!");
  } finally {
    if (createdReportIds.length > 0) {
      const clusterIds = (
        await prisma.report.findMany({
          where: { id: { in: createdReportIds }, clusterId: { not: null } },
          select: { clusterId: true },
        })
      )
        .map((r) => r.clusterId)
        .filter((x): x is string => Boolean(x));

      await prisma.webhookEvent.deleteMany({ where: { reportId: { in: createdReportIds } } });
      await prisma.report.deleteMany({ where: { id: { in: createdReportIds } } });

      for (const cid of new Set(clusterIds)) {
        const cnt = await prisma.report.count({ where: { clusterId: cid } });
        if (cnt === 0) {
          await prisma.incident.deleteMany({ where: { id: cid } });
        }
      }
    }
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error("Verification failed:", err);
  process.exit(1);
});
