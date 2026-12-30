import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";
import { receiveMockWebhook } from "../src/lib/mock/webhook-receiver";

const BASE_URL = process.env.TEST_BASE_URL || "http://127.0.0.1:3099";
const prisma = new PrismaClient();

async function main() {
  console.log("Running Capability 06 action tools, masking, outbox & cluster fan-out tests...");
  const createdReportIds: string[] = [];
  let createdIncidentId: string | null = null;

  try {
    // 0. Internal receiver blocks is_real_contact=true without any external network call
    const blocked = receiveMockWebhook({
      mockWebhookId: "MOCK-REAL-TEST",
      eventType: "WORK_ORDER_ROUTED",
      isRealContact: true,
      payload: { test: true },
    });
    assert.equal(blocked.accepted, false);
    assert.equal(blocked.httpStatus, 403);
    assert.equal(blocked.blockedRealContact, true);

    // 1. Dynamically discover categories from DB (nothing hardcoded)
    const normalCat = await prisma.category.findFirst({
      where: { identity_hiding: false, sensitive: false },
      include: { department: true },
    });
    const hiddenCat = await prisma.category.findFirst({
      where: { identity_hiding: true },
      include: { department: true },
    });
    assert.ok(normalCat, "Expected non-hidden non-sensitive category in DB");
    assert.ok(hiddenCat, "Expected identity_hiding category in DB");

    // 2. Submit normal report -> verify dept, assignee, WebhookEvent, Notification, AuditLog
    const resNormal = await fetch(`${BASE_URL}/api/report`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        originalText: `Cap06 test: civic maintenance request at Hingna under ${normalCat.category}.`,
        originalLanguage: "en",
        categoryId: normalCat.category_id,
        category: normalCat.category,
        subcategory: normalCat.subcategory,
        confidence: 0.92,
        model: "cap06-verify",
        structuredDescription: `Civic asset repair needed at Hingna (${normalCat.subcategory}).`,
        locationText: "Hingna Main Road, Hingna, Nagpur",
        lat: 21.089,
        lng: 78.965,
        severity: 3,
        citizenIdentity: {
          name: "Ramesh Patil",
          phone: "+91-9988776655",
          email: "ramesh.patil@example.test",
        },
      }),
    });
    const normalJson = await resNormal.json();
    assert.ok(resNormal.ok && normalJson.success, `Normal report API failed: ${JSON.stringify(normalJson)}`);

    const normalReportId: string = normalJson.data.id;
    createdReportIds.push(normalReportId);

    const normalDb = await prisma.report.findUniqueOrThrow({
      where: { id: normalReportId },
      include: {
        department: true,
        webhookEvents: { orderBy: { createdAt: "asc" } },
        notifications: { orderBy: { createdAt: "asc" } },
        auditLogs: { orderBy: { timestamp: "asc" } },
      },
    });
    if (normalDb.clusterId) createdIncidentId = normalDb.clusterId;

    assert.equal(normalDb.departmentId, normalCat.responsible_department_id);
    assert.equal(normalDb.assigneeId, normalCat.default_assignee);
    assert.ok(normalDb.webhookEvents.length >= 1, "Expected >=1 WebhookEvent");
    assert.ok(normalDb.notifications.length >= 2, "Expected >=2 Notifications (Email + WhatsApp)");
    assert.ok(normalDb.auditLogs.length >= 8, "Expected 5 STAGE_* + 3 TOOL_* AuditLog rows");

    console.log("\n=== VERIFY 2: Normal Report Assignment, Webhook, Notification, Audit ===");
    console.log(
      JSON.stringify(
        {
          reportId: normalDb.id,
          trackingRef: normalDb.trackingRef,
          departmentId: normalDb.departmentId,
          departmentName: normalDb.department?.department_name,
          assigneeId: normalDb.assigneeId,
          webhookEvents: normalDb.webhookEvents.map((w) => ({
            id: w.id,
            eventType: w.eventType,
            mockWebhookId: w.mockWebhookId,
            status: w.status,
            httpStatus: w.httpStatus,
            requestPayload: JSON.parse(w.requestPayload),
            responsePayload: w.responsePayload ? JSON.parse(w.responsePayload) : null,
          })),
          notifications: normalDb.notifications.map((n) => ({
            id: n.id,
            channel: n.channel,
            recipient: n.recipient,
            body: n.body,
            status: n.status,
            isRealContact: n.isRealContact,
          })),
          auditActions: normalDb.auditLogs.map((a) => ({
            action: a.action,
            actor: a.actor,
            reasoning: a.reasoning,
          })),
        },
        null,
        2
      )
    );

    // 3. Submit identity_hiding report -> verify webhook payload & notification mask PII
    const secretName = "Asha Kulkarni";
    const secretPhone = "9876543210";
    const secretEmail = "asha.kulkarni@secretmail.example";

    const resHidden = await fetch(`${BASE_URL}/api/report`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        originalText: `Protected grievance submitted by ${secretName} (${secretPhone}, ${secretEmail}) regarding ${hiddenCat.subcategory}.`,
        originalLanguage: "en",
        categoryId: hiddenCat.category_id,
        category: hiddenCat.category,
        subcategory: hiddenCat.subcategory,
        confidence: 0.91,
        model: "cap06-verify",
        structuredDescription: `Protected complaint near Umred regarding ${hiddenCat.subcategory}.`,
        locationText: "Umred Town, Nagpur",
        lat: 20.854,
        lng: 79.324,
        severity: 4,
        citizenIdentity: {
          name: secretName,
          phone: `+91-${secretPhone}`,
          email: secretEmail,
        },
      }),
    });
    const hiddenJson = await resHidden.json();
    assert.ok(resHidden.ok && hiddenJson.success, `Hidden report API failed: ${JSON.stringify(hiddenJson)}`);

    const hiddenReportId: string = hiddenJson.data.id;
    createdReportIds.push(hiddenReportId);

    const hiddenDb = await prisma.report.findUniqueOrThrow({
      where: { id: hiddenReportId },
      include: {
        webhookEvents: { orderBy: { createdAt: "asc" } },
        notifications: { orderBy: { createdAt: "asc" } },
      },
    });
    assert.equal(hiddenDb.identityHidden, true);
    assert.ok(hiddenDb.webhookEvents.length >= 1);
    assert.ok(hiddenDb.notifications.length >= 2);

    for (const w of hiddenDb.webhookEvents) {
      assert.ok(!w.requestPayload.includes(secretName), "Leaked citizen name in webhook payload!");
      assert.ok(!w.requestPayload.includes(secretPhone), "Leaked citizen phone in webhook payload!");
      assert.ok(!w.requestPayload.includes(secretEmail), "Leaked citizen email in webhook payload!");
    }
    for (const n of hiddenDb.notifications) {
      assert.ok(!n.recipient.includes(secretName), "Leaked name in notification recipient!");
      assert.ok(!n.recipient.includes(secretPhone), "Leaked phone in notification recipient!");
      assert.ok(!n.recipient.includes(secretEmail), "Leaked email in notification recipient!");
      assert.ok(!n.body.includes(secretName), "Leaked name in notification body!");
      assert.ok(!n.body.includes(secretPhone), "Leaked phone in notification body!");
      assert.ok(!n.body.includes(secretEmail), "Leaked email in notification body!");
      assert.equal(n.identityMasked, true);
    }

    console.log("\n=== VERIFY 3: Identity-Hiding Masking ===");
    console.log(
      JSON.stringify(
        {
          trackingRef: hiddenDb.trackingRef,
          identityHidden: hiddenDb.identityHidden,
          webhookRequestPayload: JSON.parse(hiddenDb.webhookEvents[0].requestPayload),
          notifications: hiddenDb.notifications.map((n) => ({
            channel: n.channel,
            recipient: n.recipient,
            body: n.body,
            identityMasked: n.identityMasked,
          })),
        },
        null,
        2
      )
    );

    // 4. Cluster fan-out: 2 reports in 1 incident -> change incident status
    const clusterRes = await fetch(`${BASE_URL}/api/report`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        originalText: `Second complaint for same Hingna issue under ${normalCat.category}.`,
        originalLanguage: "en",
        categoryId: normalCat.category_id,
        category: normalCat.category,
        subcategory: normalCat.subcategory,
        confidence: 0.9,
        model: "cap06-verify",
        structuredDescription: `Same Hingna issue (${normalCat.subcategory}).`,
        locationText: "Hingna Main Road, Hingna, Nagpur",
        lat: 21.0891,
        lng: 78.9651,
        severity: 3,
      }),
    });
    const clusterJson = await clusterRes.json();
    assert.ok(clusterRes.ok && clusterJson.success, `Second report failed: ${JSON.stringify(clusterJson)}`);
    const secondReportId: string = clusterJson.data.id;
    createdReportIds.push(secondReportId);

    const secondDbBefore = await prisma.report.findUniqueOrThrow({ where: { id: secondReportId } });
    let targetIncidentId = createdIncidentId || secondDbBefore.clusterId;
    if (!targetIncidentId) {
      const inc = await prisma.incident.create({
        data: {
          category: normalCat.category,
          centroidLat: 21.089,
          centroidLng: 78.965,
          reportCount: 2,
          maxSeverity: 3,
        },
      });
      targetIncidentId = inc.id;
    }
    createdIncidentId = targetIncidentId;

    await prisma.report.updateMany({
      where: { id: { in: [normalReportId, secondReportId] } },
      data: { clusterId: targetIncidentId },
    });
    await prisma.incident.update({
      where: { id: targetIncidentId },
      data: { reportCount: 2 },
    });

    const beforeCounts = await Promise.all(
      [normalReportId, secondReportId].map(async (id) => ({
        id,
        notifs: await prisma.notification.count({ where: { reportId: id } }),
        audits: await prisma.auditLog.count({ where: { grievanceId: id } }),
      }))
    );

    const fanoutRes = await fetch(`${BASE_URL}/api/incidents/${targetIncidentId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        status: "IN_PROGRESS",
        note: "Field engineer team dispatched to Hingna cluster.",
        actor: "HUMAN_OFFICER",
        userId: "officer-verify",
      }),
    });
    const fanoutJson = await fanoutRes.json();
    assert.ok(fanoutRes.ok && fanoutJson.success, `Incident PATCH failed: ${JSON.stringify(fanoutJson)}`);

    const afterCounts = await Promise.all(
      [normalReportId, secondReportId].map(async (id) => ({
        id,
        notifs: await prisma.notification.count({ where: { reportId: id } }),
        audits: await prisma.auditLog.count({ where: { grievanceId: id } }),
      }))
    );

    for (let i = 0; i < 2; i++) {
      assert.ok(
        afterCounts[i].notifs > beforeCounts[i].notifs,
        `Report ${beforeCounts[i].id} missing cluster fan-out Notification`
      );
      assert.ok(
        afterCounts[i].audits > beforeCounts[i].audits,
        `Report ${beforeCounts[i].id} missing cluster fan-out AuditLog`
      );
    }

    console.log("\n=== VERIFY 4: Cluster Fan-out ===");
    console.log(JSON.stringify({ incidentId: targetIncidentId, beforeCounts, afterCounts, fanoutJson }, null, 2));

    // 7. Trigger resolved and escalated webhooks (routed already fired on submission)
    const resolveRes = await fetch(`${BASE_URL}/api/incidents/${normalReportId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        status: "RESOLVED",
        note: "Verified resolved by field unit.",
        actor: "HUMAN_OFFICER",
        userId: "officer-verify",
      }),
    });
    const resolveJson = await resolveRes.json();
    assert.ok(resolveRes.ok && resolveJson.success, `Resolve PATCH failed: ${JSON.stringify(resolveJson)}`);

    const escalateRes = await fetch(`${BASE_URL}/api/incidents/${normalReportId}/escalate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        reason: "Verification drill escalation",
        level: "DEPARTMENT_HEAD",
        actor: "HUMAN_OFFICER",
        userId: "officer-verify",
      }),
    });
    const escalateJson = await escalateRes.json();
    assert.ok(escalateRes.ok && escalateJson.success, `Escalate POST failed: ${JSON.stringify(escalateJson)}`);

    const allWebhooks = await prisma.webhookEvent.findMany({
      where: { reportId: normalReportId },
      orderBy: { createdAt: "asc" },
    });
    const eventTypes = allWebhooks.map((w) => w.eventType);
    assert.ok(eventTypes.includes("WORK_ORDER_ROUTED"), "Missing WORK_ORDER_ROUTED webhook");
    assert.ok(eventTypes.includes("WORK_ORDER_RESOLVED"), "Missing WORK_ORDER_RESOLVED webhook");
    assert.ok(eventTypes.includes("ESCALATION_TRIGGERED"), "Missing ESCALATION_TRIGGERED webhook");

    console.log("\n=== VERIFY 7: Routed, Resolved & Escalated Webhooks ===");
    console.log(
      JSON.stringify(
        allWebhooks.map((w) => ({
          id: w.id,
          eventType: w.eventType,
          mockWebhookId: w.mockWebhookId,
          status: w.status,
          httpStatus: w.httpStatus,
        })),
        null,
        2
      )
    );

    // 6. Verify /api/outbox returns notifications & webhook events + masked PII
    const outboxRes = await fetch(`${BASE_URL}/api/outbox?limit=50`);
    const outboxJson = await outboxRes.json();
    assert.ok(outboxRes.ok && outboxJson.success, `Outbox GET failed: ${JSON.stringify(outboxJson)}`);
    const outboxStr = JSON.stringify(outboxJson);
    assert.ok(!outboxStr.includes(secretName), "Outbox leaked protected name!");
    assert.ok(!outboxStr.includes(secretPhone), "Outbox leaked protected phone!");
    assert.ok(!outboxStr.includes(secretEmail), "Outbox leaked protected email!");

    const foundRouted = outboxJson.webhookEvents.some(
      (w: { reportId?: string; eventType?: string }) =>
        w.reportId === normalReportId && w.eventType === "WORK_ORDER_ROUTED"
    );
    const foundResolved = outboxJson.webhookEvents.some(
      (w: { reportId?: string; eventType?: string }) =>
        w.reportId === normalReportId && w.eventType === "WORK_ORDER_RESOLVED"
    );
    const foundEscalated = outboxJson.webhookEvents.some(
      (w: { reportId?: string; eventType?: string }) =>
        w.reportId === normalReportId && w.eventType === "ESCALATION_TRIGGERED"
    );
    assert.ok(foundRouted && foundResolved && foundEscalated, "Outbox missing webhook events!");

    console.log("\n=== VERIFY 6: /api/outbox Summary ===");
    console.log(
      JSON.stringify(
        {
          counts: outboxJson.counts,
          verifiedWebhookEventsPresent: { foundRouted, foundResolved, foundEscalated },
        },
        null,
        2
      )
    );

    // Check /dashboard page HTTP 200
    const dashRes = await fetch(`${BASE_URL}/dashboard`);
    assert.ok(dashRes.ok, `/dashboard returned ${dashRes.status}`);
    console.log(`\nDashboard HTTP status: ${dashRes.status}`);
    console.log("✅ All Capability 06 end-to-end verification checks passed!");
  } finally {
    if (createdReportIds.length > 0) {
      await prisma.webhookEvent.deleteMany({ where: { reportId: { in: createdReportIds } } });
      await prisma.report.deleteMany({ where: { id: { in: createdReportIds } } });
    }
    if (createdIncidentId) {
      const remaining = await prisma.report.count({ where: { clusterId: createdIncidentId } });
      if (remaining === 0) {
        await prisma.incident.deleteMany({ where: { id: createdIncidentId } });
      }
    }
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error("Capability 06 verification failed:", err);
  process.exit(1);
});
