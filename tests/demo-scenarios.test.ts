import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";

const BASE_URL = process.env.TEST_BASE_URL || "http://127.0.0.1:3099";
const prisma = new PrismaClient();

async function main() {
  console.log("Running all 5 Scripted Demo Scenarios (docs/hackfusion/DEMO.md)...");
  const createdReportIds: string[] = [];
  const createdIncidentIds = new Set<string>();

  try {
    const [sensitiveCat, hiddenCat, normalCat, slowCat] = await Promise.all([
      prisma.category.findFirstOrThrow({ where: { sensitive: true } }),
      prisma.category.findFirstOrThrow({ where: { identity_hiding: true } }),
      prisma.category.findFirstOrThrow({
        where: { sensitive: false, identity_hiding: false },
      }),
      prisma.category.findUniqueOrThrow({ where: { category_id: "C027" } }).catch(async () =>
        prisma.category.findFirstOrThrow({ where: { sla_days: 1, sensitive: false } })
      ),
    ]);

    // -------------------------------------------------------------------------
    // DEMO 1: Sensitive case -> Human queue (RULE_SENSITIVE)
    // -------------------------------------------------------------------------
    const d1Res = await fetch(`${BASE_URL}/api/report`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        originalText: `Urgent ${sensitiveCat.subcategory} reported near Bus Stand Ward, Kinwat.`,
        originalLanguage: "en",
        categoryId: sensitiveCat.category_id,
        category: sensitiveCat.category,
        subcategory: sensitiveCat.subcategory,
        confidence: 0.99,
        model: "demo-runner",
        structuredDescription: `${sensitiveCat.subcategory} near Bus Stand Ward, Kinwat.`,
        locationText: "Kinwat",
        lat: 19.631,
        lng: 78.201,
        severity: 5,
      }),
    });
    const d1Json = await d1Res.json();
    assert.ok(d1Res.ok && d1Json.success);
    createdReportIds.push(d1Json.data.id);
    const d1Db = await prisma.report.findUniqueOrThrow({ where: { id: d1Json.data.id } });
    if (d1Db.clusterId) createdIncidentIds.add(d1Db.clusterId);
    assert.equal(d1Json.data.policyDecision, "HUMAN_REVIEW");
    assert.equal(d1Json.data.policyReason, "RULE_SENSITIVE");
    assert.equal(d1Db.status, "UNDER_REVIEW");

    // -------------------------------------------------------------------------
    // DEMO 2: Identity-hiding case -> masked everywhere
    // -------------------------------------------------------------------------
    const pii = {
      name: "Kavita Jadhav",
      phone: "+91-9823001122",
      email: "kavita.jadhav@example.org",
    };
    const d2Res = await fetch(`${BASE_URL}/api/report`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        originalText: `Exposed wire hazard near Bhokar school gate reported by ${pii.name} (${pii.phone}).`,
        originalLanguage: "en",
        categoryId: hiddenCat.category_id,
        category: hiddenCat.category,
        subcategory: hiddenCat.subcategory,
        confidence: 0.94,
        model: "demo-runner",
        structuredDescription: `Exposed hazard near Bhokar school gate.`,
        locationText: "Bhokar",
        lat: 19.217,
        lng: 77.669,
        severity: 5,
        citizenIdentity: pii,
      }),
    });
    const d2Json = await d2Res.json();
    assert.ok(d2Res.ok && d2Json.success);
    createdReportIds.push(d2Json.data.id);
    const d2Db = await prisma.report.findUniqueOrThrow({ where: { id: d2Json.data.id } });
    if (d2Db.clusterId) createdIncidentIds.add(d2Db.clusterId);

    const d2QueueRes = await fetch(`${BASE_URL}/api/officer/queue?reportId=${d2Json.data.id}`);
    const d2QueueJson = await d2QueueRes.json();
    const d2Webhook = await prisma.webhookEvent.findFirstOrThrow({
      where: { reportId: d2Json.data.id },
    });
    const maskedOutStr = JSON.stringify({ queue: d2QueueJson.data[0], webhook: d2Webhook });
    assert.ok(!maskedOutStr.includes(pii.name));
    assert.ok(!maskedOutStr.includes("9823001122"));
    assert.ok(!maskedOutStr.includes(pii.email));

    // -------------------------------------------------------------------------
    // DEMO 3: Duplicate pair -> grouped with separate refs & notifications
    // -------------------------------------------------------------------------
    const d3aRes = await fetch(`${BASE_URL}/api/report`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        originalText: "Deep waterlogged pothole near Demo Gate 7 causing two wheeler accidents",
        originalLanguage: "en",
        categoryId: normalCat.category_id,
        category: normalCat.category,
        subcategory: normalCat.subcategory,
        confidence: 0.93,
        model: "demo-runner",
        structuredDescription: "Deep waterlogged pothole near Demo Gate 7 causing two wheeler accidents",
        locationText: "Demo Gate 7",
        lat: 21.021,
        lng: 79.121,
        severity: 3,
      }),
    });
    const d3aJson = await d3aRes.json();
    assert.ok(d3aRes.ok && d3aJson.success);
    createdReportIds.push(d3aJson.data.id);

    const d3bRes = await fetch(`${BASE_URL}/api/report`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        originalText: "Dangerous deep pothole near Demo Gate 7 making bikes skid and fall",
        originalLanguage: "en",
        categoryId: normalCat.category_id,
        category: normalCat.category,
        subcategory: normalCat.subcategory,
        confidence: 0.92,
        model: "demo-runner",
        structuredDescription: "Dangerous deep pothole near Demo Gate 7 making bikes skid and fall",
        locationText: "Demo Gate 7",
        lat: 21.0212,
        lng: 79.1212,
        severity: 3,
      }),
    });
    const d3bJson = await d3bRes.json();
    assert.ok(d3bRes.ok && d3bJson.success);
    createdReportIds.push(d3bJson.data.id);

    const [d3aDb, d3bDb] = await Promise.all([
      prisma.report.findUniqueOrThrow({ where: { id: d3aJson.data.id } }),
      prisma.report.findUniqueOrThrow({ where: { id: d3bJson.data.id } }),
    ]);
    assert.ok(d3aDb.clusterId && d3aDb.clusterId === d3bDb.clusterId, "Duplicate pair must share clusterId");
    assert.notEqual(d3aDb.trackingRef, d3bDb.trackingRef);
    createdIncidentIds.add(d3aDb.clusterId);

    const [d3aNotifs, d3bNotifs] = await Promise.all([
      prisma.notification.count({ where: { reportId: d3aDb.id } }),
      prisma.notification.count({ where: { reportId: d3bDb.id } }),
    ]);
    assert.ok(d3aNotifs >= 2 && d3bNotifs >= 2);

    // -------------------------------------------------------------------------
    // DEMO 4: Likely-breach case -> pre-emptive alert before deadline
    // -------------------------------------------------------------------------
    const d4Res = await fetch(`${BASE_URL}/api/report`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        originalText: `Emergency issue under ${slowCat.category} in Hadgaon`,
        originalLanguage: "en",
        categoryId: slowCat.category_id,
        category: slowCat.category,
        subcategory: slowCat.subcategory,
        confidence: 0.91,
        model: "demo-runner",
        structuredDescription: `Pre-emptive SLA breach scenario in Hadgaon under ${slowCat.category}`,
        locationText: "Hadgaon",
        lat: 19.495,
        lng: 77.665,
        severity: 4,
      }),
    });
    const d4Json = await d4Res.json();
    assert.ok(d4Res.ok && d4Json.success);
    createdReportIds.push(d4Json.data.id);
    const d4Db = await prisma.report.findUniqueOrThrow({ where: { id: d4Json.data.id } });
    if (d4Db.clusterId) createdIncidentIds.add(d4Db.clusterId);

    await prisma.escalation.deleteMany({ where: { reportId: d4Db.id } });
    await prisma.report.update({
      where: { id: d4Db.id },
      data: {
        slaDueAt: new Date(Date.now() + 2 * 60 * 60 * 1000),
        escalationFlag: false,
      },
    });
    const d4CronRes = await fetch(`${BASE_URL}/api/cron/sla?reportId=${d4Db.id}`, {
      method: "POST",
    });
    const d4CronJson = await d4CronRes.json();
    const d4Item = d4CronJson.data.results[0];
    assert.ok(d4Item.escalationCreated === true && d4Item.breachRisk >= 0.7);

    // -------------------------------------------------------------------------
    // DEMO 5: Disputed resolution -> reopened into human review queue
    // -------------------------------------------------------------------------
    await fetch(`${BASE_URL}/api/incidents/${d3aDb.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        status: "RESOLVED",
        actor: "HUMAN_OFFICER",
        userId: "officer-demo",
      }),
    });
    const d5DisputeRes = await fetch(`${BASE_URL}/api/grievances/${d3aDb.id}/dispute`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        reason: "Water leak restarted within 24 hours after temporary clamp repair",
      }),
    });
    const d5DisputeJson = await d5DisputeRes.json();
    assert.ok(d5DisputeRes.ok && d5DisputeJson.success);
    assert.equal(d5DisputeJson.data.report.status, "REOPENED");
    assert.equal(d5DisputeJson.data.report.disputeCount, 1);

    console.log("\n=== ALL 5 DEMO SCENARIO OUTPUTS ===");
    console.log(
      JSON.stringify(
        {
          scenario1_sensitive: {
            trackingRef: d1Json.data.trackingRef,
            traceId: d1Json.data.traceId,
            policyDecision: d1Json.data.policyDecision,
            policyReason: d1Json.data.policyReason,
            status: d1Db.status,
          },
          scenario2_identityHiding: {
            trackingRef: d2Json.data.trackingRef,
            traceId: d2Json.data.traceId,
            identityHidden: true,
            maskedCitizenIdentity: d2QueueJson.data[0].citizenIdentity,
            maskedWebhookCitizen: JSON.parse(d2Webhook.requestPayload).citizen,
          },
          scenario3_duplicatePair: {
            ref1: d3aDb.trackingRef,
            traceId1: d3aDb.traceId,
            ref2: d3bDb.trackingRef,
            traceId2: d3bDb.traceId,
            sharedClusterId: d3aDb.clusterId,
            semanticScore: d3bDb.clusterSemanticScore,
            geoScore: d3bDb.clusterGeoScore,
            timeScore: d3bDb.clusterTimeScore,
            notifs1: d3aNotifs,
            notifs2: d3bNotifs,
          },
          scenario4_likelyBreach: {
            trackingRef: d4Json.data.trackingRef,
            traceId: d4Json.data.traceId,
            breachRisk: d4Item.breachRisk,
            breachRiskLabel: d4Item.breachRiskLabel,
            escalationId: d4Item.escalationId,
            webhookEventId: d4Item.webhookEventId,
          },
          scenario5_disputedResolution: {
            trackingRef: d3aDb.trackingRef,
            traceId: d3aDb.traceId,
            reopenedStatus: d5DisputeJson.data.report.status,
            disputeCount: d5DisputeJson.data.report.disputeCount,
            webhookEventType: d5DisputeJson.data.webhookEvent.eventType,
          },
        },
        null,
        2
      )
    );
    console.log("\n✅ All 5 DEMO scenarios passed!");
  } finally {
    if (createdReportIds.length > 0) {
      await prisma.webhookEvent.deleteMany({ where: { reportId: { in: createdReportIds } } });
      await prisma.report.deleteMany({ where: { id: { in: createdReportIds } } });
    }
    for (const cid of createdIncidentIds) {
      const cnt = await prisma.report.count({ where: { clusterId: cid } });
      if (cnt === 0) {
        await prisma.incident.deleteMany({ where: { id: cid } }).catch(() => {});
      }
    }
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error("Demo scenarios verification failed:", err);
  process.exit(1);
});
