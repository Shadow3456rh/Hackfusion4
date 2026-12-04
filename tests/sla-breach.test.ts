import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";
import { computePercentile } from "../src/lib/sla/benchmarks";

const BASE_URL = process.env.TEST_BASE_URL || "http://127.0.0.1:3099";
const prisma = new PrismaClient();

async function main() {
  console.log("Running Predictive SLA Benchmarks, Cron, Pre-Breach Escalation & Bottleneck tests...");
  const createdReportIds: string[] = [];

  try {
    // Call /api/cron/sla?refresh=true first to populate/refresh HistoricalSlaBenchmark cache
    const initCronRes = await fetch(`${BASE_URL}/api/cron/sla?refresh=true`, {
      method: "POST",
    });
    const initCronJson = await initCronRes.json();
    assert.ok(initCronRes.ok && initCronJson.success, `Initial SLA cron failed: ${JSON.stringify(initCronJson)}`);

    // =========================================================================
    // VERIFY 2: Compare cached median & p90 for 3 categories vs direct HistoricalGrievance query
    // =========================================================================
    const cachedCats = await prisma.historicalSlaBenchmark.findMany({
      where: { scope: "CATEGORY" },
      orderBy: [{ predicted_breach_rate: "desc" }, { p90_resolution_days: "desc" }],
    });
    assert.ok(cachedCats.length >= 3, "Expected at least 3 cached category benchmarks");

    const checkCategories = [
      cachedCats[0],
      cachedCats[Math.floor(cachedCats.length / 2)],
      cachedCats[cachedCats.length - 1],
    ];

    const comparisonRows = [];
    for (const bench of checkCategories) {
      const directRows = await prisma.historicalGrievance.findMany({
        where: {
          category_id: bench.category_id,
          resolution_date: { not: null },
        },
        select: { submission_date: true, resolution_date: true },
      });
      const durations = directRows
        .map(
          (r) =>
            Math.max(
              0,
              (r.resolution_date!.getTime() - r.submission_date.getTime()) /
                (24 * 60 * 60 * 1000)
            )
        )
        .sort((a, b) => a - b);

      const expectedMedian = Math.round(computePercentile(durations, 0.5) * 100) / 100;
      const expectedP90 = Math.round(computePercentile(durations, 0.9) * 100) / 100;

      assert.equal(bench.resolved_count, durations.length);
      assert.equal(bench.median_resolution_days, expectedMedian);
      assert.equal(bench.p90_resolution_days, expectedP90);

      comparisonRows.push({
        category_id: bench.category_id,
        category: bench.category,
        sla_days: bench.sla_days,
        resolved_count: bench.resolved_count,
        cachedMedianDays: bench.median_resolution_days,
        directQueryMedianDays: expectedMedian,
        cachedP90Days: bench.p90_resolution_days,
        directQueryP90Days: expectedP90,
        predictedBreachRate: bench.predicted_breach_rate,
      });
    }

    console.log("\n=== VERIFY 2: Median & p90 for 3 Categories vs Direct History Query ===");
    console.log(JSON.stringify(comparisonRows, null, 2));

    // Pick a slow category (highest p90 / sla ratio) & a fast category
    const slowBench = cachedCats[0];
    const fastBench = cachedCats[cachedCats.length - 1];
    const [slowCat, fastCat] = await Promise.all([
      prisma.category.findUniqueOrThrow({ where: { category_id: slowBench.category_id } }),
      prisma.category.findUniqueOrThrow({ where: { category_id: fastBench.category_id } }),
    ]);

    // =========================================================================
    // VERIFY 3: Craft high-risk report with slaDueAt in 2 hours (BEFORE deadline passes)
    // =========================================================================
    const submitHighRes = await fetch(`${BASE_URL}/api/report`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        originalText: `Urgent SLA test case under ${slowCat.category}`,
        originalLanguage: "en",
        categoryId: slowCat.category_id,
        category: slowCat.category,
        subcategory: slowCat.subcategory,
        confidence: 0.91,
        model: "sla-verify-test",
        structuredDescription: `Pre-deadline SLA stress test under ${slowCat.category}`,
        locationText: "Kinwat",
        lat: 19.63,
        lng: 78.2,
        severity: 3,
      }),
    });
    const submitHighJson = await submitHighRes.json();
    assert.ok(submitHighRes.ok && submitHighJson.success);
    const highReportId: string = submitHighJson.data.id;
    createdReportIds.push(highReportId);

    // Move slaDueAt close (2 hours BEFORE deadline passes) and remove any initial escalation so cron tests clean trigger
    const nearDeadline = new Date(Date.now() + 2 * 60 * 60 * 1000);
    await prisma.escalation.deleteMany({ where: { reportId: highReportId } });
    await prisma.report.update({
      where: { id: highReportId },
      data: {
        slaDueAt: nearDeadline,
        createdAt: new Date(Date.now() - Math.max(1, slowCat.sla_days * 24 - 2) * 60 * 60 * 1000),
        escalationFlag: false,
      },
    });

    const cronHighRes = await fetch(
      `${BASE_URL}/api/cron/sla?reportId=${highReportId}`,
      { method: "POST" }
    );
    const cronHighJson = await cronHighRes.json();
    assert.ok(cronHighRes.ok && cronHighJson.success);
    const highCronItem = cronHighJson.data.results.find(
      (r: { reportId: string }) => r.reportId === highReportId
    );
    assert.ok(highCronItem, "Expected high-risk report in cron results");
    assert.ok(highCronItem.breachRisk >= 0.7, `Expected breachRisk >= 0.7, got ${highCronItem.breachRisk}`);
    assert.equal(highCronItem.breachRiskLabel, "AI-generated, unverified");
    assert.equal(highCronItem.escalationCreated, true);

    const [escalations, webhooks, notifications] = await Promise.all([
      prisma.escalation.findMany({ where: { reportId: highReportId } }),
      prisma.webhookEvent.findMany({
        where: { reportId: highReportId, eventType: "ESCALATION_TRIGGERED" },
      }),
      prisma.notification.findMany({
        where: { reportId: highReportId, body: { contains: "SUPERVISOR SLA ALERT" } },
      }),
    ]);

    assert.equal(escalations.length, 1);
    assert.ok(
      escalations[0].createdAt.getTime() < nearDeadline.getTime(),
      "Escalation must be created BEFORE slaDueAt passes!"
    );
    assert.ok(webhooks.length >= 1, "Expected ESCALATION_TRIGGERED webhook");
    assert.ok(notifications.length >= 1, "Expected supervisor SLA alert notification");

    console.log("\n=== VERIFY 3: Pre-Deadline High Breach Risk Escalation ===");
    console.log(
      JSON.stringify(
        {
          breachRisk: highCronItem.breachRisk,
          breachRiskBand: highCronItem.breachRiskBand,
          breachRiskLabel: highCronItem.breachRiskLabel,
          slaDueAt: nearDeadline.toISOString(),
          escalationCreatedAt: escalations[0].createdAt.toISOString(),
          createdBeforeDeadline:
            escalations[0].createdAt.getTime() < nearDeadline.getTime(),
          escalationRecord: escalations[0],
          webhookEvent: {
            id: webhooks[0].id,
            eventType: webhooks[0].eventType,
            mockWebhookId: webhooks[0].mockWebhookId,
            status: webhooks[0].status,
            httpStatus: webhooks[0].httpStatus,
          },
          supervisorNotification: {
            id: notifications[0].id,
            channel: notifications[0].channel,
            body: notifications[0].body,
            status: notifications[0].status,
          },
        },
        null,
        2
      )
    );

    // =========================================================================
    // VERIFY 4: Low-risk report creates NO escalation
    // =========================================================================
    const submitLowRes = await fetch(`${BASE_URL}/api/report`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        originalText: `Routine low-risk request under ${fastCat.category}`,
        originalLanguage: "en",
        categoryId: fastCat.category_id,
        category: fastCat.category,
        subcategory: fastCat.subcategory,
        confidence: 0.94,
        model: "sla-verify-test",
        structuredDescription: `Routine low-risk check under ${fastCat.category}`,
        locationText: "Nanded",
        lat: 19.16,
        lng: 77.31,
        severity: 2,
      }),
    });
    const submitLowJson = await submitLowRes.json();
    assert.ok(submitLowRes.ok && submitLowJson.success);
    const lowReportId: string = submitLowJson.data.id;
    createdReportIds.push(lowReportId);

    // Set slaDueAt comfortably 10 days ahead & ensure clean slate
    await prisma.escalation.deleteMany({ where: { reportId: lowReportId } });
    await prisma.report.update({
      where: { id: lowReportId },
      data: {
        slaDueAt: new Date(Date.now() + 10 * 24 * 60 * 60 * 1000),
        escalationFlag: false,
      },
    });

    const cronLowRes = await fetch(
      `${BASE_URL}/api/cron/sla?reportId=${lowReportId}`,
      { method: "POST" }
    );
    const cronLowJson = await cronLowRes.json();
    assert.ok(cronLowRes.ok && cronLowJson.success);
    const lowItem = cronLowJson.data.results.find(
      (r: { reportId: string }) => r.reportId === lowReportId
    );
    assert.ok(lowItem.breachRisk < 0.7, `Expected low risk < 0.7, got ${lowItem.breachRisk}`);
    assert.equal(lowItem.escalationCreated, false);

    const lowEscalations = await prisma.escalation.count({
      where: { reportId: lowReportId },
    });
    assert.equal(lowEscalations, 0, "Expected 0 escalations for low-risk report");

    console.log("\n=== VERIFY 4: Low-Risk Report No Escalation ===");
    console.log(
      JSON.stringify(
        {
          reportId: lowReportId,
          breachRisk: lowItem.breachRisk,
          breachRiskBand: lowItem.breachRiskBand,
          escalationCreated: lowItem.escalationCreated,
          dbEscalationCount: lowEscalations,
        },
        null,
        2
      )
    );

    // =========================================================================
    // VERIFY 5: Re-running cron does NOT create duplicate escalations
    // =========================================================================
    const cronRepeatRes = await fetch(
      `${BASE_URL}/api/cron/sla?reportId=${highReportId}`,
      { method: "POST" }
    );
    const cronRepeatJson = await cronRepeatRes.json();
    assert.ok(cronRepeatRes.ok && cronRepeatJson.success);
    const repeatItem = cronRepeatJson.data.results.find(
      (r: { reportId: string }) => r.reportId === highReportId
    );
    assert.equal(repeatItem.escalationCreated, false);
    assert.equal(repeatItem.skippedDuplicateEscalation, true);

    const escalationCountAfterRepeat = await prisma.escalation.count({
      where: { reportId: highReportId },
    });
    assert.equal(escalationCountAfterRepeat, 1, "Duplicate escalation was created!");

    console.log("\n=== VERIFY 5: Cron Idempotency (No Duplicate Escalations) ===");
    console.log(
      JSON.stringify(
        {
          secondRunEscalationsCreated: cronRepeatJson.data.escalationsCreated,
          skippedDuplicateEscalations: cronRepeatJson.data.skippedDuplicateEscalations,
          dbEscalationCountForHighReport: escalationCountAfterRepeat,
        },
        null,
        2
      )
    );

    // =========================================================================
    // VERIFY 6 & 7: Bottleneck insights API & "AI-generated, unverified" labels
    // =========================================================================
    const bottleRes = await fetch(`${BASE_URL}/api/sla/bottlenecks`);
    const bottleJson = await bottleRes.json();
    assert.ok(bottleRes.ok && bottleJson.success);
    assert.equal(bottleJson.data.breachRiskLabel, "AI-generated, unverified");
    assert.ok(bottleJson.data.worstDepartments.length > 0);
    assert.ok(bottleJson.data.worstCategories.length > 0);

    const queueRes = await fetch(`${BASE_URL}/api/officer/queue?reportId=${highReportId}`);
    const queueJson = await queueRes.json();
    assert.ok(queueRes.ok && queueJson.success);
    assert.equal(queueJson.data[0].breachRiskLabel, "AI-generated, unverified");
    assert.ok(typeof queueJson.data[0].breachRisk === "number");

    console.log("\n=== VERIFY 6 & 7: Bottleneck Insights & Unverified Labels ===");
    console.log(
      JSON.stringify(
        {
          queryDescription: bottleJson.data.queryDescription,
          breachRiskLabel: bottleJson.data.breachRiskLabel,
          queueItemBreachRisk: queueJson.data[0].breachRisk,
          queueItemBreachRiskLabel: queueJson.data[0].breachRiskLabel,
          top3WorstDepartments: bottleJson.data.worstDepartments.slice(0, 3),
          top3WorstCategories: bottleJson.data.worstCategories.slice(0, 3),
        },
        null,
        2
      )
    );

    console.log("\n✅ All Predictive SLA, Cron, Escalation & Bottleneck verification checks passed!");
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
  console.error("SLA verification failed:", err);
  process.exit(1);
});
