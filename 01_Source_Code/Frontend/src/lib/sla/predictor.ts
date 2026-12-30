import { prisma } from "@/lib/db/prisma";
import type { SlaBenchmarkRecord } from "./benchmarks";

export const BREACH_RISK_UNVERIFIED_LABEL = "AI-generated, unverified";
export const SLA_HIGH_RISK_THRESHOLD = Number(
  process.env.SLA_HIGH_RISK_THRESHOLD ?? 0.7
);

export const BREACH_RISK_FORMULA_DOC =
  "breachRisk (0–1) = 0.45 × elapsedRatioVsSLA + 0.30 × historicalP90Pressure (cat/taluka p90 ÷ sla_days) + 0.15 × deptBacklogPressure + 0.10 × reopenPenalty, with pre-deadline early warning boost when <= 25% of SLA window remains and p90 >= sla_days. Score >= 0.70 before slaDueAt triggers proactive supervisor escalation.";

export type BreachRiskBand =
  | "NONE"
  | "LOW"
  | "MEDIUM"
  | "HIGH"
  | "CRITICAL"
  | "BREACHED";

export interface BreachRiskBreakdown {
  elapsedScore: number;
  historicalScore: number;
  backlogScore: number;
  reopenScore: number;
  p90ResolutionDays: number | null;
  medianResolutionDays: number | null;
  slaDays: number;
  departmentBacklogCount: number;
  disputeCount: number;
  hoursRemaining: number | null;
  benchmarkKey: string | null;
  formula: string;
}

export interface BreachPredictionResult {
  breachRisk: number; // 0 to 1
  breachRiskBand: BreachRiskBand;
  breachRiskLabel: typeof BREACH_RISK_UNVERIFIED_LABEL;
  shouldEscalateBeforeDeadline: boolean;
  breakdown: BreachRiskBreakdown;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const MIN_RECURRENCE_COUNT = 3;
const RECURRENCE_WINDOW_DAYS = 30;

export function predictBreachRisk(input: {
  status: string;
  createdAt: Date;
  slaDueAt: Date | null;
  slaDays: number;
  disputeCount: number;
  departmentBacklogCount: number;
  benchmark: SlaBenchmarkRecord | null;
  now?: Date;
}): BreachPredictionResult {
  const now = input.now ?? new Date();
  const safeSlaDays = input.slaDays > 0 ? input.slaDays : 7;

  if (input.status === "RESOLVED" || input.status === "CLOSED") {
    return {
      breachRisk: 0,
      breachRiskBand: "NONE",
      breachRiskLabel: BREACH_RISK_UNVERIFIED_LABEL,
      shouldEscalateBeforeDeadline: false,
      breakdown: {
        elapsedScore: 0,
        historicalScore: 0,
        backlogScore: 0,
        reopenScore: 0,
        p90ResolutionDays: input.benchmark?.p90_resolution_days ?? null,
        medianResolutionDays: input.benchmark?.median_resolution_days ?? null,
        slaDays: safeSlaDays,
        departmentBacklogCount: input.departmentBacklogCount,
        disputeCount: input.disputeCount,
        hoursRemaining: null,
        benchmarkKey: input.benchmark?.benchmarkKey ?? null,
        formula: BREACH_RISK_FORMULA_DOC,
      },
    };
  }

  const slaWindowMs = safeSlaDays * DAY_MS;
  const remainingMs = input.slaDueAt
    ? input.slaDueAt.getTime() - now.getTime()
    : slaWindowMs - (now.getTime() - input.createdAt.getTime());
  const hoursRemaining = Math.round((remainingMs / (60 * 60 * 1000)) * 10) / 10;

  // 1. Elapsed ratio vs slaDueAt (handles both backdated createdAt and near-future slaDueAt)
  const remainingFraction = Math.min(Math.max(remainingMs / slaWindowMs, 0), 1);
  const elapsedFromRemaining = 1 - remainingFraction;
  const elapsedFromAge = Math.min(
    Math.max((now.getTime() - input.createdAt.getTime()) / slaWindowMs, 0),
    1
  );
  const effectiveElapsed =
    remainingMs <= 0 ? 1 : Math.max(elapsedFromRemaining, elapsedFromAge);
  const elapsedScore = Math.min(1, Math.pow(effectiveElapsed, 0.9));

  // 2. Historical p90 vs category.sla_days
  const p90 = input.benchmark?.p90_resolution_days ?? null;
  const median = input.benchmark?.median_resolution_days ?? null;
  const p90Ratio = p90 !== null ? p90 / safeSlaDays : 0.7;
  const historicalScore =
    p90 !== null ? Math.min(1, Math.max(0, (p90Ratio - 0.5) / 1.25)) : 0.25;

  // 3. Department backlog pressure (open grievances in responsible department)
  const backlogScore = Math.min(1, Math.max(0, input.departmentBacklogCount / 20));

  // 4. Reopen / dispute penalty
  const reopenScore = Math.min(
    1,
    input.disputeCount * 0.5 + (input.status === "REOPENED" ? 0.5 : 0)
  );

  let rawScore =
    0.45 * elapsedScore +
    0.3 * historicalScore +
    0.15 * backlogScore +
    0.1 * reopenScore;

  // Early-warning boost: if deadline is within 25% of SLA window (or < 12h) and history shows slow p90
  if (remainingMs > 0 && remainingFraction <= 0.25 && (p90 === null || p90 >= safeSlaDays)) {
    rawScore = Math.max(rawScore, 0.74);
  }
  if (remainingMs <= 0) {
    rawScore = Math.max(rawScore, 0.9);
  }

  const breachRisk = Math.round(Math.min(Math.max(rawScore, 0), 1) * 1000) / 1000;
  const threshold = Number.isFinite(SLA_HIGH_RISK_THRESHOLD)
    ? SLA_HIGH_RISK_THRESHOLD
    : 0.7;

  let breachRiskBand: BreachRiskBand = "LOW";
  if (remainingMs <= 0) {
    breachRiskBand = "BREACHED";
  } else if (breachRisk >= 0.85) {
    breachRiskBand = "CRITICAL";
  } else if (breachRisk >= threshold) {
    breachRiskBand = "HIGH";
  } else if (breachRisk >= 0.4) {
    breachRiskBand = "MEDIUM";
  }

  const shouldEscalateBeforeDeadline =
    remainingMs > 0 && breachRisk >= threshold;

  return {
    breachRisk,
    breachRiskBand,
    breachRiskLabel: BREACH_RISK_UNVERIFIED_LABEL,
    shouldEscalateBeforeDeadline,
    breakdown: {
      elapsedScore: Math.round(elapsedScore * 1000) / 1000,
      historicalScore: Math.round(historicalScore * 1000) / 1000,
      backlogScore: Math.round(backlogScore * 1000) / 1000,
      reopenScore: Math.round(reopenScore * 1000) / 1000,
      p90ResolutionDays: p90,
      medianResolutionDays: median,
      slaDays: safeSlaDays,
      departmentBacklogCount: input.departmentBacklogCount,
      disputeCount: input.disputeCount,
      hoursRemaining,
      benchmarkKey: input.benchmark?.benchmarkKey ?? null,
      formula: BREACH_RISK_FORMULA_DOC,
    },
  };
}

/**
 * Checks whether the same category + locality has recurred >= 3 times inside the rolling window.
 */
export async function detectChronicRecurrence(input: {
  categoryId: string | null;
  category: string;
  locationText: string | null;
  excludeReportId?: string;
}): Promise<{ isChronic: boolean; recentCount: number; localityKey: string | null }> {
  const normalizedLoc = (input.locationText || "")
    .split(",")[0]
    .trim()
    .toLowerCase();

  if (!normalizedLoc) {
    return { isChronic: false, recentCount: 0, localityKey: null };
  }

  const since = new Date(Date.now() - RECURRENCE_WINDOW_DAYS * DAY_MS);
  const candidates = await prisma.report.findMany({
    where: {
      createdAt: { gte: since },
      ...(input.categoryId
        ? { categoryId: input.categoryId }
        : { category: input.category }),
    },
    select: { id: true, locationText: true, clusterId: true },
    take: 100,
  });

  const matching = candidates.filter((r) => {
    const loc = (r.locationText || "").toLowerCase();
    return loc.includes(normalizedLoc) || normalizedLoc.includes(loc.split(",")[0].trim());
  });

  const totalMatches = matching.length;
  return {
    isChronic: totalMatches >= MIN_RECURRENCE_COUNT,
    recentCount: totalMatches,
    localityKey: normalizedLoc,
  };
}

export function formatNumericOrBandRisk(
  breachRiskScore: number | null | undefined,
  bandFallback?: string | null
): { score: number | null; band: string; label: string } {
  const score =
    typeof breachRiskScore === "number" && Number.isFinite(breachRiskScore)
      ? Math.round(breachRiskScore * 1000) / 1000
      : null;
  const band =
    bandFallback ||
    (score === null
      ? "LOW"
      : score >= 0.85
        ? "CRITICAL"
        : score >= 0.7
          ? "HIGH"
          : score >= 0.4
            ? "MEDIUM"
            : "LOW");
  return { score, band, label: BREACH_RISK_UNVERIFIED_LABEL };
}
