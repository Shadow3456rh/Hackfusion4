import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db/prisma";
import { getCachedSlaBenchmarks } from "@/lib/sla/benchmarks";
import {
  BREACH_RISK_FORMULA_DOC,
  BREACH_RISK_UNVERIFIED_LABEL,
  SLA_HIGH_RISK_THRESHOLD,
} from "@/lib/sla/predictor";
import { scrubIdentityTextsAsync } from "@/lib/privacy/identity";
import { authErrorResponse, requireSuperAdmin } from "@/lib/auth/session";

export async function GET(request: NextRequest) {
  try {
    await requireSuperAdmin();
    const forceRefresh =
      request.nextUrl.searchParams.get("refresh") === "true";

    const [benchmarks, departments, openReports, pendingEscalations] =
      await Promise.all([
        getCachedSlaBenchmarks(forceRefresh),
        prisma.department.findMany({
          orderBy: { department_id: "asc" },
        }),
        prisma.report.findMany({
          where: { status: { notIn: ["RESOLVED", "CLOSED"] } },
          select: {
            id: true,
            trackingRef: true,
            categoryId: true,
            category: true,
            departmentId: true,
            locationText: true,
            status: true,
            severity: true,
            slaDueAt: true,
            breachRisk: true,
            breachRiskScore: true,
            chronicRecurrence: true,
            identityHidden: true,
          },
        }),
        prisma.escalation.findMany({
          where: { status: "OPEN" },
          orderBy: { createdAt: "desc" },
          take: 100,
          include: {
            report: {
              select: {
                id: true,
                trackingRef: true,
                category: true,
                categoryId: true,
                status: true,
                slaDueAt: true,
                breachRisk: true,
                breachRiskScore: true,
                chronicRecurrence: true,
                identityHidden: true,
                traceId: true,
                citizenIdentity: {
                  select: { name: true, phone: true, email: true },
                },
              },
            },
          },
        }),
      ]);

    const categoryBenchmarks = benchmarks.filter((b) => b.scope === "CATEGORY");
    const talukaBenchmarks = benchmarks.filter(
      (b) => b.scope === "CATEGORY_TALUKA"
    );

    const openByCat = new Map<string, typeof openReports>();
    const openByDept = new Map<string, typeof openReports>();
    const chronicMap = new Map<
      string,
      { categoryId: string | null; category: string; locality: string; count: number; refs: string[] }
    >();

    for (const r of openReports) {
      if (r.categoryId) {
        const list = openByCat.get(r.categoryId) || [];
        list.push(r);
        openByCat.set(r.categoryId, list);
      }
      if (r.departmentId) {
        const list = openByDept.get(r.departmentId) || [];
        list.push(r);
        openByDept.set(r.departmentId, list);
      }
      if (r.chronicRecurrence) {
        const loc = (r.locationText || "Unspecified").split(",")[0].trim();
        const k = `${r.categoryId || r.category}::${loc.toLowerCase()}`;
        const cur = chronicMap.get(k) || {
          categoryId: r.categoryId,
          category: r.category,
          locality: loc,
          count: 0,
          refs: [],
        };
        cur.count += 1;
        cur.refs.push(r.trackingRef);
        chronicMap.set(k, cur);
      }
    }

    const worstCategories = categoryBenchmarks
      .map((b) => {
        const live = openByCat.get(b.category_id) || [];
        const liveWithScore = live.filter(
          (r) => typeof r.breachRiskScore === "number"
        );
        const liveAvgBreachRisk =
          liveWithScore.length > 0
            ? Math.round(
                (liveWithScore.reduce(
                  (acc, r) => acc + (r.breachRiskScore ?? 0),
                  0
                ) /
                  liveWithScore.length) *
                  1000
              ) / 1000
            : null;
        return {
          ...b,
          liveOpenCount: live.length,
          liveAvgBreachRisk,
          breachRiskLabel: BREACH_RISK_UNVERIFIED_LABEL,
        };
      })
      .sort(
        (a, b) =>
          b.predicted_breach_rate - a.predicted_breach_rate ||
          b.p90_resolution_days - b.sla_days - (a.p90_resolution_days - a.sla_days)
      );

    const benchByDept = new Map<string, typeof categoryBenchmarks>();
    for (const b of categoryBenchmarks) {
      const list = benchByDept.get(b.department_id) || [];
      list.push(b);
      benchByDept.set(b.department_id, list);
    }

    const worstDepartments = departments
      .map((d) => {
        const deptBench = benchByDept.get(d.department_id) || [];
        const live = openByDept.get(d.department_id) || [];
        const totalResolved = deptBench.reduce((s, b) => s + b.resolved_count, 0);
        const weightedBreachRate =
          totalResolved > 0
            ? Math.round(
                (deptBench.reduce(
                  (s, b) => s + b.predicted_breach_rate * b.resolved_count,
                  0
                ) /
                  totalResolved) *
                  1000
              ) / 1000
            : 0;
        const weightedMedian =
          totalResolved > 0
            ? Math.round(
                (deptBench.reduce(
                  (s, b) => s + b.median_resolution_days * b.resolved_count,
                  0
                ) /
                  totalResolved) *
                  100
              ) / 100
            : 0;
        const maxP90 =
          deptBench.length > 0
            ? Math.max(...deptBench.map((b) => b.p90_resolution_days))
            : 0;
        const liveWithScore = live.filter(
          (r) => typeof r.breachRiskScore === "number"
        );
        const avgLiveRisk =
          liveWithScore.length > 0
            ? Math.round(
                (liveWithScore.reduce(
                  (acc, r) => acc + (r.breachRiskScore ?? 0),
                  0
                ) /
                  liveWithScore.length) *
                  1000
              ) / 1000
            : null;
        const highRiskOpenCount = live.filter(
          (r) =>
            (r.breachRiskScore ?? 0) >= SLA_HIGH_RISK_THRESHOLD ||
            ["HIGH", "CRITICAL", "BREACHED"].includes(String(r.breachRisk))
        ).length;

        return {
          department_id: d.department_id,
          department_name: d.department_name,
          historicalSampleCount: deptBench.reduce(
            (s, b) => s + b.sample_count,
            0
          ),
          historicalResolvedCount: totalResolved,
          historicalPredictedBreachRate: weightedBreachRate,
          historicalMedianDays: weightedMedian,
          historicalMaxP90Days: maxP90,
          openBacklogCount: live.length,
          highRiskOpenCount,
          avgLiveBreachRisk: avgLiveRisk,
          breachRiskLabel: BREACH_RISK_UNVERIFIED_LABEL,
        };
      })
      .sort(
        (a, b) =>
          b.historicalPredictedBreachRate - a.historicalPredictedBreachRate ||
          b.openBacklogCount - a.openBacklogCount
      );

    const serializedEscalations = await Promise.all(
      pendingEscalations.map(async (e) => {
        const hidden = Boolean(e.report?.identityHidden);
        const reason = hidden
          ? (
              await scrubIdentityTextsAsync(
                [e.reason],
                e.report?.citizenIdentity
              )
            )[0] || e.reason
          : e.reason;
        return {
          id: e.id,
          reportId: e.reportId,
          trackingRef: e.trackingRef,
          level: e.level,
          status: e.status,
          severity: e.severity,
          departmentId: e.departmentId,
          mockWebhookId: e.mockWebhookId,
          actor: e.actor,
          reason,
          createdAt: e.createdAt,
          category: e.report?.category ?? null,
          reportStatus: e.report?.status ?? null,
          slaDueAt: e.report?.slaDueAt ?? null,
          breachRisk: e.report?.breachRiskScore ?? null,
          breachRiskBand: e.report?.breachRisk ?? null,
          breachRiskLabel: BREACH_RISK_UNVERIFIED_LABEL,
          chronicRecurrence: e.report?.chronicRecurrence ?? false,
          identityHidden: hidden,
        };
      })
    );

    return NextResponse.json({
      success: true,
      data: {
        computedAt: categoryBenchmarks[0]?.computedAt ?? new Date(),
        queryDescription:
          "Computed via Prisma queries over HistoricalGrievance (submission_date, resolution_date, category_id, broad_location_taluka, sla_days) cached in HistoricalSlaBenchmark (continuous median/p90 percentiles and resolved_days > sla_days breach ratio), joined with live open Report rows and OPEN Escalation alerts.",
        breachRiskLabel: BREACH_RISK_UNVERIFIED_LABEL,
        breachRiskFormula: BREACH_RISK_FORMULA_DOC,
        summary: {
          cachedCategoryCount: categoryBenchmarks.length,
          cachedTalukaCount: talukaBenchmarks.length,
          openReportCount: openReports.length,
          pendingEscalationCount: serializedEscalations.length,
          chronicHotspotCount: chronicMap.size,
        },
        worstDepartments,
        worstCategories,
        talukaBenchmarks,
        pendingEscalations: serializedEscalations,
        chronicHotspots: Array.from(chronicMap.values()).sort(
          (a, b) => b.count - a.count
        ),
      },
    });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    console.error("[SLA Bottlenecks API] GET Error:", error);
    return NextResponse.json(
      { success: false, error: "Failed to load bottleneck insights" },
      { status: 500 }
    );
  }
}
