import { generateJson } from "./llm";
import { ClusterSummarySchema, type ClusterSummaryResult } from "./schemas";
import { isDeterministicClusterSummaryEnabled } from "@/lib/rust/ml";

const CLUSTER_SUMMARY_PROMPT = `You generate concise summaries for incident clusters in Civitas Lens, a civic reporting system.

Given a list of citizen reports about the same area and issue type, produce a single-paragraph summary that:
1. States the total number of reports
2. Identifies the common issue and location
3. Notes the time span
4. Highlights key safety concerns if any
5. Mentions if accident risk has been reported
6. Is written in professional English suitable for authorities

You MUST return valid JSON matching this exact shape:
{ "aiSummary": "<single-paragraph summary string>" }

Example:
{ "aiSummary": "7 reports of a civic infrastructure issue near Main Market over 3 weeks; 3 mention safety risk. Multiple citizens report the condition has worsened and remains unresolved." }`;

export function buildFallbackClusterSummary(
  reports: Array<{
    structuredDescription: string;
    severity: number;
    safetyRisk: boolean;
    locationText: string | null;
  }>
): ClusterSummaryResult {
  if (reports.length === 1) {
    return { aiSummary: reports[0].structuredDescription };
  }
  const locations = Array.from(
    new Set(reports.map((r) => r.locationText).filter(Boolean))
  ).slice(0, 2);
  const locText = locations.length > 0 ? ` near ${locations.join(", ")}` : "";
  const safetyCount = reports.filter((r) => r.safetyRisk).length;
  const maxSev = Math.max(...reports.map((r) => r.severity));
  const safetyNote =
    safetyCount > 0 ? `; ${safetyCount} report(s) flag safety risk` : "";
  return {
    aiSummary: `${reports.length} citizen reports${locText} (max severity ${maxSev}/5${safetyNote}). Latest: ${reports[0].structuredDescription}`,
  };
}

export async function generateClusterSummary(
  reports: Array<{
    structuredDescription: string;
    citizenVoiceSummary: string;
    severity: number;
    safetyRisk: boolean;
    locationText: string | null;
    durationText: string | null;
    createdAt: string;
  }>
): Promise<ClusterSummaryResult> {
  if (reports.length <= 1) {
    return buildFallbackClusterSummary(reports);
  }

  if (isDeterministicClusterSummaryEnabled() && reports.length < 5) {
    return buildFallbackClusterSummary(reports);
  }

  const userPrompt = `Reports in this cluster (${reports.length} total):

${reports
  .map(
    (r, i) =>
      `Report ${i + 1}: ${r.structuredDescription}
  Location: ${r.locationText || "unspecified"}
  Duration: ${r.durationText || "unspecified"}
  Severity: ${r.severity}/5
  Safety risk: ${r.safetyRisk}
  Date: ${r.createdAt}`
  )
  .join("\n\n")}

Return JSON with key "aiSummary".`;

  try {
    return await generateJson(CLUSTER_SUMMARY_PROMPT, userPrompt, ClusterSummarySchema, {
      temperature: 0.3,
    });
  } catch {
    return buildFallbackClusterSummary(reports);
  }
}
