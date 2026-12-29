import { isRustCoreEnabled, rustPostJson } from "@/lib/rust/client";

export const PRIORITY_FORMULA_TOOLTIP =
  "Priority Score = (severity × 10) × urgency (1.0–2.2) × affected-population factor (1.0–2.0 from public/hazard scope). Report count is never multiplied in and acts strictly as a tiebreaker.";

export interface PriorityReportSignal {
  severity?: number;
  urgencyReason?: string | null;
  emotionIntensity?: string | null;
  safetyRisk?: boolean;
  escalationFlag?: boolean;
  locationText?: string | null;
}

export interface PriorityIncidentInput {
  maxSeverity: number;
  reportCount: number;
  hasEscalation?: boolean;
  reports?: PriorityReportSignal[];
}

export interface IncidentPriorityResult {
  score: number;
  severity: number;
  urgencyMultiplier: number;
  populationFactor: number;
  estimatedAffectedPopulation: number;
  tiebreakerReportCount: number;
  tier: string;
  tierClass: string;
  formulaTooltip: string;
}

const HIGH_SCOPE_LOC_KEYWORDS = [
  "road",
  "highway",
  "chowk",
  "square",
  "junction",
  "market",
  "hospital",
  "school",
  "college",
  "bridge",
  "pipeline",
  "station",
  "main",
  "ward",
];

/**
 * Replaces reports × severity × days with:
 * severity × urgency × affected-population estimate,
 * using reportCount strictly as a tiebreaker so high-severity single reports
 * always outrank low-severity clusters of many reports.
 */
export function computeIncidentPriority(
  incident: PriorityIncidentInput
): IncidentPriorityResult {
  const reports = incident.reports ?? [];
  const severity = Math.min(5, Math.max(1, incident.maxSeverity || 1));
  const tiebreakerReportCount = Math.max(
    1,
    incident.reportCount || reports.length || 1
  );

  const hasSafetyRisk = reports.some((r) => Boolean(r.safetyRisk));
  const hasEscalation =
    Boolean(incident.hasEscalation) ||
    reports.some((r) => Boolean(r.escalationFlag));
  const hasHighEmotion = reports.some(
    (r) =>
      r.emotionIntensity?.toLowerCase() === "high" ||
      Boolean(r.urgencyReason && r.urgencyReason.trim().length > 0)
  );
  const hasMediumEmotion = reports.some(
    (r) => r.emotionIntensity?.toLowerCase() === "medium"
  );

  let urgency = 1.0;
  if (hasSafetyRisk) urgency += 0.5;
  if (hasEscalation) urgency += 0.4;
  if (hasHighEmotion) urgency += 0.3;
  else if (hasMediumEmotion) urgency += 0.15;
  urgency = Math.round(Math.min(2.2, urgency) * 100) / 100;

  const hasBroadLocationScope = reports.some((r) => {
    const loc = (r.locationText || "").toLowerCase();
    return HIGH_SCOPE_LOC_KEYWORDS.some((kw) => loc.includes(kw));
  });

  let populationFactor = 1.0;
  if (hasSafetyRisk || hasBroadLocationScope) populationFactor += 0.4;
  if (severity >= 4 && (hasSafetyRisk || hasEscalation)) populationFactor += 0.4;
  populationFactor = Math.round(Math.min(2.0, populationFactor) * 100) / 100;

  const estimatedAffectedPopulation = Math.round(populationFactor * 100);
  const score =
    Math.round(severity * 10 * urgency * populationFactor * 10) / 10;

  let tier = "Low Priority";
  let tierClass = "bg-green-100 text-green-700";
  if (score >= 95 || severity >= 5) {
    tier = "Critical Priority";
    tierClass = "bg-red-100 text-red-700";
  } else if (score >= 60 || severity === 4) {
    tier = "High Priority";
    tierClass = "bg-orange-100 text-orange-700";
  } else if (score >= 30 || severity === 3) {
    tier = "Moderate Priority";
    tierClass = "bg-amber-100 text-amber-700";
  }

  return {
    score,
    severity,
    urgencyMultiplier: urgency,
    populationFactor,
    estimatedAffectedPopulation,
    tiebreakerReportCount,
    tier,
    tierClass,
    formulaTooltip: PRIORITY_FORMULA_TOOLTIP,
  };
}

/**
 * Ranks incidents by Priority Score descending, using reportCount strictly as tiebreaker.
 */
export function compareIncidentPriority(
  a: PriorityIncidentInput,
  b: PriorityIncidentInput
): number {
  const pa = computeIncidentPriority(a);
  const pb = computeIncidentPriority(b);
  if (pb.score !== pa.score) {
    return pb.score - pa.score;
  }
  return pb.tiebreakerReportCount - pa.tiebreakerReportCount;
}

/**
 * Batch priority scorer backed by parallel Rust execution (`rayon`) when enabled,
 * falling back seamlessly to `computeIncidentPriority`.
 */
export async function computeIncidentPrioritiesAsync(
  incidents: Array<PriorityIncidentInput & { id?: string }>,
  env?: Record<string, string | undefined>
): Promise<IncidentPriorityResult[]> {
  if (incidents.length === 0) return [];

  if (isRustCoreEnabled(env)) {
    const res = await rustPostJson<
      { incidents: Array<PriorityIncidentInput & { id?: string }> },
      { results: IncidentPriorityResult[] }
    >(
      "/v1/priority/batch-score",
      { incidents },
      { env }
    );
    if (res?.results?.length === incidents.length) {
      return res.results;
    }
  }

  return incidents.map((inc) => computeIncidentPriority(inc));
}
