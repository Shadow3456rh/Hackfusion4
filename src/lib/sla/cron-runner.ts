import { prisma } from "@/lib/db/prisma";
import { writeAudit } from "@/lib/audit/audit";
import { raiseEscalationTool, sendNotificationTool } from "@/lib/agents/tools";
import {
  flushLangfuse,
  startGrievanceTrace,
  withSpan,
} from "@/lib/observability/langfuse";
import {
  getCachedSlaBenchmarks,
  matchBenchmark,
} from "./benchmarks";
import {
  BREACH_RISK_FORMULA_DOC,
  BREACH_RISK_UNVERIFIED_LABEL,
  type BreachPredictionResult,
  predictBreachRisk,
  SLA_HIGH_RISK_THRESHOLD,
} from "./predictor";
import { isRustCoreEnabled, rustPostJson } from "@/lib/rust/client";
import {
  getSlaMlMode,
  predictSlaBatchViaRust,
  runSlaShadowComparison,
  type RustSlaMlItem,
} from "@/lib/rust/ml";
import { dispatchLiveCitizenEmail } from "@/lib/notifications/citizenEmail";
import { getEffectiveNow } from "@/lib/clock/sim-clock";
import { escalateGrievanceOnce } from "@/lib/escalation/engine";
import { scheduleAndProcessReminders } from "@/lib/reminders/silent-citizen";

const DAY_MS = 24 * 60 * 60 * 1000;

export interface SlaSweepItemResult {
  reportId: string;
  trackingRef: string;
  status: string;
  slaDueAt: string | null;
  breachRisk: number;
  breachRiskBand: string;
  breachRiskLabel: string;
  chronicRecurrence: boolean;
  preDeadlineAlert: boolean;
  escalationCreated: boolean;
  escalationId: string | null;
  webhookEventId: string | null;
  supervisorNotificationId: string | null;
  skippedDuplicateEscalation: boolean;
}

export interface SlaSweepSummary {
  ranAt: string;
  benchmarksCount: number;
  highRiskThreshold: number;
  formula: string;
  evaluatedCount: number;
  highRiskCount: number;
  escalationsCreated: number;
  skippedDuplicateEscalations: number;
  chronicRecurrences: number;
  results: SlaSweepItemResult[];
}

export async function runSlaMonitoringSweep(options?: {
  forceRefreshBenchmarks?: boolean;
  reportId?: string;
}): Promise<SlaSweepSummary> {
  const benchmarks = await getCachedSlaBenchmarks(
    Boolean(options?.forceRefreshBenchmarks)
  );

  const [openReports, backlogGroups, openEscalations, recentReports] =
    await Promise.all([
      prisma.report.findMany({
        where: {
          status: { notIn: ["RESOLVED", "CLOSED"] },
          ...(options?.reportId
            ? {
                OR: [
                  { id: options.reportId },
                  { trackingRef: options.reportId },
                ],
              }
            : {}),
        },
        include: {
          categoryMaster: true,
          department: true,
        },
        orderBy: { createdAt: "desc" },
      }),
      prisma.report.groupBy({
        by: ["departmentId"],
        where: { status: { notIn: ["RESOLVED", "CLOSED"] } },
        _count: { id: true },
      }),
      prisma.escalation.findMany({
        where: { status: "OPEN" },
        select: { id: true, reportId: true },
      }),
      prisma.report.findMany({
        where: {
          createdAt: { gte: new Date(Date.now() - 30 * DAY_MS) },
        },
        select: {
          id: true,
          categoryId: true,
          category: true,
          locationText: true,
        },
      }),
    ]);

  const backlogByDept = new Map<string, number>();
  for (const g of backlogGroups) {
    if (g.departmentId) {
      backlogByDept.set(g.departmentId, g._count.id);
    }
  }

  const openEscalationByReport = new Map<string, string>();
  for (const esc of openEscalations) {
    openEscalationByReport.set(esc.reportId, esc.id);
  }

  // Build rolling 30-day locality frequency map by (categoryId|category, primaryLocality)
  const localityCounts = new Map<string, number>();
  for (const rr of recentReports) {
    const loc = (rr.locationText || "").split(",")[0].trim().toLowerCase();
    if (!loc) continue;
    const catKey = rr.categoryId || rr.category;
    const k = `${catKey}::${loc}`;
    localityCounts.set(k, (localityCounts.get(k) || 0) + 1);
  }

  const now = await getEffectiveNow();
  const results: SlaSweepItemResult[] = [];
  let highRiskCount = 0;
  let escalationsCreated = 0;
  let skippedDuplicateEscalations = 0;
  let chronicRecurrences = 0;

  // Pre-compute predictions in batch via parallel Rust sidecar when enabled
  const preparedInputs = openReports.map((report) => {
    const benchmark = matchBenchmark(
      benchmarks,
      report.categoryId,
      report.locationText
    );
    const slaDays =
      report.categoryMaster?.sla_days ?? benchmark?.sla_days ?? 7;
    const deptBacklog = report.departmentId
      ? backlogByDept.get(report.departmentId) ?? 0
      : 0;
    const locKey = (report.locationText || "").split(",")[0].trim().toLowerCase();
    const catKey = report.categoryId || report.category;
    const recurrenceCount = locKey
      ? localityCounts.get(`${catKey}::${locKey}`) ?? 0
      : 0;
    const isChronic = recurrenceCount >= 3;
    return { report, benchmark, slaDays, deptBacklog, locKey, recurrenceCount, isChronic };
  });

  const predictionsByReportId = new Map<string, BreachPredictionResult>();
  if (preparedInputs.length > 0 && isRustCoreEnabled()) {
    const threshold = Number.isFinite(SLA_HIGH_RISK_THRESHOLD)
      ? SLA_HIGH_RISK_THRESHOLD
      : 0.7;
    const rustBatch = await rustPostJson<
      {
        nowMs: number;
        highRiskThreshold: number;
        items: Array<{
          reportId: string;
          status: string;
          createdAtMs: number;
          slaDueAtMs: number | null;
          slaDays: number;
          disputeCount: number;
          departmentBacklogCount: number;
          p90ResolutionDays: number | null;
          medianResolutionDays: number | null;
          benchmarkKey: string | null;
        }>;
      },
      { results: Array<BreachPredictionResult & { reportId: string }> }
    >("/v1/sla/batch-predict", {
      nowMs: now.getTime(),
      highRiskThreshold: threshold,
      items: preparedInputs.map(({ report, benchmark, slaDays, deptBacklog }) => ({
        reportId: report.id,
        status: report.status,
        createdAtMs: report.createdAt.getTime(),
        slaDueAtMs: report.slaDueAt ? report.slaDueAt.getTime() : null,
        slaDays,
        disputeCount: report.disputeCount,
        departmentBacklogCount: deptBacklog,
        p90ResolutionDays: benchmark?.p90_resolution_days ?? null,
        medianResolutionDays: benchmark?.median_resolution_days ?? null,
        benchmarkKey: benchmark?.benchmarkKey ?? null,
      })),
    });

    if (rustBatch?.results?.length === preparedInputs.length) {
      for (const r of rustBatch.results) {
        predictionsByReportId.set(r.reportId, r);
      }
    }
  }

  const slaMlMode = getSlaMlMode();
  const slaMlItems: RustSlaMlItem[] =
    slaMlMode === "off" || preparedInputs.length === 0
      ? []
      : preparedInputs.map(({ report, benchmark, slaDays, deptBacklog }) => {
          const safeSlaDays = slaDays > 0 ? slaDays : 7;
          const windowMs = safeSlaDays * DAY_MS;
          const remainingMs = report.slaDueAt
            ? report.slaDueAt.getTime() - now.getTime()
            : windowMs - (now.getTime() - report.createdAt.getTime());
          const elapsedRatio =
            remainingMs <= 0
              ? 1
              : Math.max(
                  1 - Math.min(Math.max(remainingMs / windowMs, 0), 1),
                  Math.min(
                    Math.max(
                      (now.getTime() - report.createdAt.getTime()) / windowMs,
                      0
                    ),
                    1
                  )
                );
          const p90 = benchmark?.p90_resolution_days ?? null;
          return {
            reportId: report.id,
            elapsedRatio,
            p90Ratio: p90 !== null ? p90 / safeSlaDays : 0.7,
            backlogNorm: Math.min(1, Math.max(0, deptBacklog / 20)),
            reopenScore: Math.min(
              1,
              report.disputeCount * 0.5 + (report.status === "REOPENED" ? 0.5 : 0)
            ),
            slaDays: safeSlaDays,
            isSensitive: Boolean(report.categoryMaster?.sensitive),
            isHighOrCritical: report.severity >= 4,
            catBreachRate: benchmark?.predicted_breach_rate ?? 0.5,
          };
        });

  const activeMlProbsById = new Map<string, number>();
  if (slaMlMode === "active" && slaMlItems.length > 0) {
    const mlRes = await predictSlaBatchViaRust(slaMlItems);
    if (mlRes?.results?.length === slaMlItems.length) {
      for (const r of mlRes.results) {
        activeMlProbsById.set(r.reportId, r.breachProbability);
      }
    }
  } else if (slaMlMode === "shadow" && slaMlItems.length > 0) {
    const detScores = new Map<string, number>();
    for (const { report, benchmark, slaDays, deptBacklog } of preparedInputs) {
      const p =
        predictionsByReportId.get(report.id) ??
        predictBreachRisk({
          status: report.status,
          createdAt: report.createdAt,
          slaDueAt: report.slaDueAt,
          slaDays,
          disputeCount: report.disputeCount,
          departmentBacklogCount: deptBacklog,
          benchmark,
          now,
        });
      detScores.set(report.id, p.breachRisk);
    }
    runSlaShadowComparison({
      items: slaMlItems,
      deterministicScoresById: detScores,
    });
  }

  for (const { report, benchmark, slaDays, deptBacklog, locKey, recurrenceCount, isChronic } of preparedInputs) {
    if (isChronic) chronicRecurrences += 1;

    const basePrediction =
      predictionsByReportId.get(report.id) ??
      predictBreachRisk({
        status: report.status,
        createdAt: report.createdAt,
        slaDueAt: report.slaDueAt,
        slaDays,
        disputeCount: report.disputeCount,
        departmentBacklogCount: deptBacklog,
        benchmark,
        now,
      });

    const mlProb = activeMlProbsById.get(report.id);
    const prediction =
      typeof mlProb === "number" && basePrediction.breachRiskBand !== "BREACHED"
        ? {
            ...basePrediction,
            breachRisk: Math.round(Math.max(basePrediction.breachRisk, mlProb) * 1000) / 1000,
          }
        : basePrediction;

    await prisma.report.update({
      where: { id: report.id },
      data: {
        breachRiskScore: prediction.breachRisk,
        breachRisk: prediction.breachRiskBand,
        chronicRecurrence: isChronic,
        lastSlaCheckedAt: now,
      },
    });

    const isHighRisk =
      prediction.breachRisk >= SLA_HIGH_RISK_THRESHOLD ||
      prediction.breachRiskBand === "HIGH" ||
      prediction.breachRiskBand === "CRITICAL" ||
      prediction.breachRiskBand === "BREACHED";

    if (isHighRisk) highRiskCount += 1;

    const shouldTriggerAlert = prediction.shouldEscalateBeforeDeadline || isChronic;
    const existingOpenEscId = openEscalationByReport.get(report.id);

    if (shouldTriggerAlert && existingOpenEscId) {
      skippedDuplicateEscalations += 1;
      results.push({
        reportId: report.id,
        trackingRef: report.trackingRef,
        status: report.status,
        slaDueAt: report.slaDueAt?.toISOString() ?? null,
        breachRisk: prediction.breachRisk,
        breachRiskBand: prediction.breachRiskBand,
        breachRiskLabel: BREACH_RISK_UNVERIFIED_LABEL,
        chronicRecurrence: isChronic,
        preDeadlineAlert: prediction.shouldEscalateBeforeDeadline,
        escalationCreated: false,
        escalationId: existingOpenEscId,
        webhookEventId: null,
        supervisorNotificationId: null,
        skippedDuplicateEscalation: true,
      });
      continue;
    }

    if (shouldTriggerAlert && !existingOpenEscId) {
      const trace = startGrievanceTrace(report.trackingRef, {
        name: "sla-cron-predictive-escalation",
        input: {
          reportId: report.id,
          breachRisk: prediction.breachRisk,
          breachRiskBand: prediction.breachRiskBand,
          chronicRecurrence: isChronic,
          hoursRemaining: prediction.breakdown.hoursRemaining,
        },
      });

      const escReasonParts: string[] = [];
      if (prediction.shouldEscalateBeforeDeadline) {
        escReasonParts.push(
          `Pre-deadline high breach risk ${prediction.breachRisk} (${prediction.breachRiskBand}, ${prediction.breakdown.hoursRemaining ?? "?"}h remaining before slaDueAt) [${BREACH_RISK_UNVERIFIED_LABEL}]`
        );
      }
      if (isChronic) {
        escReasonParts.push(
          `Chronic recurrence detected (${recurrenceCount} reports in category ${report.category} at '${locKey}' in 30d)`
        );
      }
      const escReason = escReasonParts.join(" | ");

      const alertOutcome = await withSpan(
        trace,
        "sla:pre-breach-escalation",
        async () =>
          prisma.$transaction(
            async (tx) => {
              const esc = await raiseEscalationTool({
                reportId: report.id,
                reason: escReason,
                severity: Math.max(report.severity, 4),
                level:
                  prediction.breachRisk >= 0.85
                    ? "DEPARTMENT_HEAD"
                    : "SUPERVISOR",
                actor: "AI_SYSTEM",
                model: "sla-predictor-v1",
                trace,
                tx,
              });

              const notifRes = await sendNotificationTool({
                reportId: report.id,
                trackingRef: report.trackingRef,
                status: report.status,
                category: report.category,
                note: `[SUPERVISOR SLA ALERT] ${escReason}`,
                departmentId: report.departmentId,
                identityHidden: report.identityHidden,
                channels: ["MOCK_EMAIL", "MOCK_WHATSAPP"],
                actor: "AI_SYSTEM",
                model: "sla-predictor-v1",
                trace,
                tx,
              });

              await writeAudit(
                {
                  actor: "AI_SYSTEM",
                  model: "sla-predictor-v1",
                  action: "SLA_PREDICTIVE_ALERT",
                  grievanceId: report.id,
                  reasoning: escReason,
                  metadata: {
                    breachRisk: prediction.breachRisk,
                    breachRiskBand: prediction.breachRiskBand,
                    breachRiskLabel: BREACH_RISK_UNVERIFIED_LABEL,
                    breakdown: prediction.breakdown,
                    escalationId: esc.escalationId,
                    webhookEventId: esc.webhook.webhookEventId,
                  },
                },
                tx
              );

              return {
                escalationId: esc.escalationId,
                webhookEventId: esc.webhook.webhookEventId,
                supervisorNotificationId:
                  notifRes.notifications[0]?.id ?? null,
              };
            },
            { timeout: 30000, maxWait: 10000 }
          )
      );

      await flushLangfuse();
      await dispatchLiveCitizenEmail({
        reportId: report.id,
        notificationId: alertOutcome.supervisorNotificationId,
        status: report.status,
        note: `Pre-emptive SLA escalation raised: ${escReason}`,
      });
      openEscalationByReport.set(report.id, alertOutcome.escalationId);
      escalationsCreated += 1;

      results.push({
        reportId: report.id,
        trackingRef: report.trackingRef,
        status: report.status,
        slaDueAt: report.slaDueAt?.toISOString() ?? null,
        breachRisk: prediction.breachRisk,
        breachRiskBand: prediction.breachRiskBand,
        breachRiskLabel: BREACH_RISK_UNVERIFIED_LABEL,
        chronicRecurrence: isChronic,
        preDeadlineAlert: prediction.shouldEscalateBeforeDeadline,
        escalationCreated: true,
        escalationId: alertOutcome.escalationId,
        webhookEventId: alertOutcome.webhookEventId,
        supervisorNotificationId: alertOutcome.supervisorNotificationId,
        skippedDuplicateEscalation: false,
      });
      continue;
    }

    results.push({
      reportId: report.id,
      trackingRef: report.trackingRef,
      status: report.status,
      slaDueAt: report.slaDueAt?.toISOString() ?? null,
      breachRisk: prediction.breachRisk,
      breachRiskBand: prediction.breachRiskBand,
      breachRiskLabel: BREACH_RISK_UNVERIFIED_LABEL,
      chronicRecurrence: isChronic,
      preDeadlineAlert: false,
      escalationCreated: false,
      escalationId: null,
      webhookEventId: null,
      supervisorNotificationId: null,
      skippedDuplicateEscalation: false,
    });
  }

  // Process missed deadlines via exactly-once Escalation Ladder & silent-citizen reminders
  for (const report of openReports) {
    if (report.slaDueAt && report.slaDueAt.getTime() <= now.getTime()) {
      await escalateGrievanceOnce({
        reportId: report.id,
        triggerType: "MISSED_DEADLINE",
        triggerKey: `deadline:${report.id}:${report.slaDueAt.toISOString()}`,
        reason: `Active SLA deadline (${report.slaDueAt.toISOString().slice(0, 16)}) missed.`,
        now,
      }).catch(() => {});
    }
  }
  await scheduleAndProcessReminders(now).catch(() => {});

  return {
    ranAt: now.toISOString(),
    benchmarksCount: benchmarks.length,
    highRiskThreshold: SLA_HIGH_RISK_THRESHOLD,
    formula: BREACH_RISK_FORMULA_DOC,
    evaluatedCount: openReports.length,
    highRiskCount,
    escalationsCreated,
    skippedDuplicateEscalations,
    chronicRecurrences,
    results,
  };
}
