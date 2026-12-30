import { prisma } from "@/lib/db/prisma";
import { haversineDistance } from "./distance";
import { generateEmbedding } from "@/lib/ai/llm";
import {
  generateClusterSummary,
  buildFallbackClusterSummary,
} from "@/lib/ai/cluster-summary";
import {
  scrubIdentityFromText,
  type RawIdentityInput,
} from "@/lib/privacy/identity";
import { forwardGeocode } from "./geocode";
import {
  getClusterConfigForCategory,
  type ResolvedClusterConfig,
} from "./cluster-config";
import { isRustCoreEnabled, rustPostJson } from "@/lib/rust/client";

interface ReportForClustering {
  id: string;
  category: string;
  categoryId?: string | null;
  lat: number | null;
  lng: number | null;
  severity: number;
  escalationFlag: boolean;
  structuredDescription: string;
  citizenVoiceSummary: string;
  safetyRisk: boolean;
  locationText: string | null;
  durationText: string | null;
  createdAt: Date;
  identityHidden?: boolean;
  citizenIdentity?: RawIdentityInput | null;
  textEmbedding?: string | null;
}

export interface ClusterMatchScores {
  grouped: boolean;
  geoPass: boolean;
  timePass: boolean;
  semanticPass: boolean;
  geoScore: number;
  distanceMeters: number;
  timeScore: number;
  timeHoursGap: number;
  semanticScore: number;
  reason: string;
}

export interface EvaluateClusterResult {
  incidentId: string;
  grouped: boolean;
  scores: ClusterMatchScores;
  config: ResolvedClusterConfig;
}

export function cosineSimilarity(a: number[], b: number[]): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < len; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  if (normA === 0 || normB === 0) return 0;
  const raw = dot / (Math.sqrt(normA) * Math.sqrt(normB));
  return Math.round(Math.min(Math.max(raw, 0), 1) * 10000) / 10000;
}

/**
 * Fallback deterministic hashed token+bigram vector ONLY if embedding provider is unavailable.
 */
function buildDeterministicFallbackVector(text: string, dims = 64): number[] {
  const vec = new Array<number>(dims).fill(0);
  const tokens = text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter((t) => t.length >= 2);
  for (const tok of tokens) {
    let h = 2166136261;
    for (let i = 0; i < tok.length; i++) {
      h ^= tok.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    const idx = Math.abs(h) % dims;
    vec[idx] += 1;
  }
  return vec;
}

function parseVectorJson(raw: string | null | undefined): number[] | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length > 0 && typeof parsed[0] === "number") {
      return parsed;
    }
  } catch {
    // ignore malformed json
  }
  return null;
}

export async function getOrComputeReportEmbedding(input: {
  id: string;
  text: string;
  cachedEmbeddingJson?: string | null;
}): Promise<number[]> {
  const cached = parseVectorJson(input.cachedEmbeddingJson);
  if (cached) return cached;

  let vec: number[];
  try {
    const res = await generateEmbedding(input.text);
    vec = res.embedding;
  } catch (err) {
    console.warn(
      "[Cluster] Embedding provider failed, falling back to token vector:",
      err instanceof Error ? err.message : err
    );
    vec = buildDeterministicFallbackVector(input.text);
  }

  await prisma.report
    .update({
      where: { id: input.id },
      data: { textEmbedding: JSON.stringify(vec) },
    })
    .catch(() => {});

  return vec;
}

function averageEmbeddings(vectors: number[][]): number[] {
  if (vectors.length === 0) return [];
  if (vectors.length === 1) return vectors[0];
  const dims = vectors[0].length;
  const out = new Array<number>(dims).fill(0);
  for (const v of vectors) {
    for (let i = 0; i < dims && i < v.length; i++) {
      out[i] += v[i];
    }
  }
  for (let i = 0; i < dims; i++) {
    out[i] /= vectors.length;
  }
  return out;
}

export function computeClusterAgreementScores(params: {
  latA: number;
  lngA: number;
  timeA: Date;
  embeddingA: number[];
  latB: number;
  lngB: number;
  timeB: Date;
  embeddingB: number[];
  radiusMeters: number;
  timeWindowDays: number;
  minSemanticSimilarity: number;
}): ClusterMatchScores {
  const safeRadius = Math.max(1, params.radiusMeters);
  const safeWindowHours = Math.max(1, params.timeWindowDays * 24);

  const rawDist = haversineDistance(
    params.latA,
    params.lngA,
    params.latB,
    params.lngB
  );
  const distanceMeters = Math.round(rawDist * 10) / 10;
  const geoPass = distanceMeters <= safeRadius;
  const geoScore =
    Math.round(Math.max(0, Math.min(1, 1 - distanceMeters / safeRadius)) * 10000) /
    10000;

  const rawHours =
    Math.abs(params.timeA.getTime() - params.timeB.getTime()) / (60 * 60 * 1000);
  const timeHoursGap = Math.round(rawHours * 100) / 100;
  const timePass = timeHoursGap <= safeWindowHours;
  const timeScore =
    Math.round(
      Math.max(0, Math.min(1, 1 - timeHoursGap / safeWindowHours)) * 10000
    ) / 10000;

  const semanticScore = cosineSimilarity(params.embeddingA, params.embeddingB);
  const semanticPass = semanticScore >= params.minSemanticSimilarity;

  const grouped = geoPass && timePass && semanticPass;

  const failedFactors: string[] = [];
  if (!geoPass)
    failedFactors.push(`geo (${distanceMeters}m > ${safeRadius}m)`);
  if (!timePass)
    failedFactors.push(`time (${timeHoursGap}h > ${safeWindowHours}h)`);
  if (!semanticPass)
    failedFactors.push(
      `semantic (${semanticScore.toFixed(3)} < ${params.minSemanticSimilarity.toFixed(3)})`
    );

  const reason = grouped
    ? `Grouped: semantic=${semanticScore.toFixed(3)} (>=${params.minSemanticSimilarity.toFixed(2)}), geo=${geoScore.toFixed(3)} (${distanceMeters}m <= ${safeRadius}m), time=${timeScore.toFixed(3)} (${timeHoursGap}h <= ${safeWindowHours}h)`
    : `Not grouped — failed ${failedFactors.join(", ")}`;

  return {
    grouped,
    geoPass,
    timePass,
    semanticPass,
    geoScore,
    distanceMeters,
    timeScore,
    timeHoursGap,
    semanticScore,
    reason,
  };
}

export async function evaluateAndClusterReport(
  report: ReportForClustering,
  options?: { skipAiSummary?: boolean }
): Promise<EvaluateClusterResult> {
  let lat = report.lat;
  let lng = report.lng;

  if (lat == null || lng == null) {
    const resolved = await forwardGeocode(report.locationText);
    lat = resolved.lat;
    lng = resolved.lng;

    await prisma.report.update({
      where: { id: report.id },
      data: { lat, lng },
    });
  }

  const config = await getClusterConfigForCategory(
    report.categoryId ?? null,
    report.category
  );

  const reportEmbedding = await getOrComputeReportEmbedding({
    id: report.id,
    text: report.structuredDescription || report.citizenVoiceSummary || report.category,
    cachedEmbeddingJson: report.textEmbedding,
  });

  const minWindowDate = new Date(
    report.createdAt.getTime() - config.timeWindowDays * 24 * 60 * 60 * 1000
  );
  const maxWindowDate = new Date(
    report.createdAt.getTime() + config.timeWindowDays * 24 * 60 * 60 * 1000
  );

  const candidateIncidents = await prisma.incident.findMany({
    where: {
      category: report.category,
      lastReportedAt: { gte: minWindowDate, lte: maxWindowDate },
      reports: { some: { id: { not: report.id } } },
    },
    include: {
      reports: {
        where: { id: { not: report.id } },
        select: {
          id: true,
          structuredDescription: true,
          citizenVoiceSummary: true,
          severity: true,
          safetyRisk: true,
          locationText: true,
          durationText: true,
          createdAt: true,
          textEmbedding: true,
        },
      },
    },
  });

  let bestReject: ClusterMatchScores | null = null;
  let matchedCandidate: {
    incident: (typeof candidateIncidents)[number];
    scores: ClusterMatchScores;
  } | null = null;

  const nonEmptyCandidates = candidateIncidents.filter(
    (inc) => inc.reports.length > 0
  );

  // Pre-hydrate embeddings once for either Rust parallel scoring or JS fallback
  const hydratedCandidates = await Promise.all(
    nonEmptyCandidates.map(async (incident) => {
      const memberEmbeddings = await Promise.all(
        incident.reports.map((m) =>
          getOrComputeReportEmbedding({
            id: m.id,
            text:
              m.structuredDescription || m.citizenVoiceSummary || report.category,
            cachedEmbeddingJson: m.textEmbedding,
          })
        )
      );
      return { incident, memberEmbeddings };
    })
  );

  let usedRustMatch = false;
  if (hydratedCandidates.length > 0 && isRustCoreEnabled()) {
    const rustRes = await rustPostJson<
      {
        reportLat: number;
        reportLng: number;
        reportTimeMs: number;
        reportEmbedding: number[];
        radiusMeters: number;
        timeWindowDays: number;
        minSemanticSimilarity: number;
        candidates: Array<{
          incidentId: string;
          centroidLat: number;
          centroidLng: number;
          lastReportedAtMs: number;
          memberEmbeddings: number[][];
        }>;
      },
      {
        matchedIncidentId: string | null;
        matchedScores: ClusterMatchScores | null;
        bestReject: ClusterMatchScores | null;
      }
    >("/v1/geo/cluster-match", {
      reportLat: lat,
      reportLng: lng,
      reportTimeMs: report.createdAt.getTime(),
      reportEmbedding,
      radiusMeters: config.radiusMeters,
      timeWindowDays: config.timeWindowDays,
      minSemanticSimilarity: config.minSemanticSimilarity,
      candidates: hydratedCandidates.map(({ incident, memberEmbeddings }) => ({
        incidentId: incident.id,
        centroidLat: incident.centroidLat,
        centroidLng: incident.centroidLng,
        lastReportedAtMs: incident.lastReportedAt.getTime(),
        memberEmbeddings,
      })),
    });

    if (rustRes) {
      usedRustMatch = true;
      if (rustRes.matchedIncidentId && rustRes.matchedScores) {
        const inc = nonEmptyCandidates.find(
          (c) => c.id === rustRes.matchedIncidentId
        );
        if (inc) {
          matchedCandidate = { incident: inc, scores: rustRes.matchedScores };
        }
      } else {
        bestReject = rustRes.bestReject;
      }
    }
  }

  if (!usedRustMatch) {
    for (const { incident, memberEmbeddings } of hydratedCandidates) {
      const prelimDist = haversineDistance(
        lat,
        lng,
        incident.centroidLat,
        incident.centroidLng
      );
      const incidentEmbedding = averageEmbeddings(memberEmbeddings);

      const scores = computeClusterAgreementScores({
        latA: lat,
        lngA: lng,
        timeA: report.createdAt,
        embeddingA: reportEmbedding,
        latB: incident.centroidLat,
        lngB: incident.centroidLng,
        timeB: incident.lastReportedAt,
        embeddingB: incidentEmbedding,
        radiusMeters: config.radiusMeters,
        timeWindowDays: config.timeWindowDays,
        minSemanticSimilarity: config.minSemanticSimilarity,
      });

      if (scores.grouped) {
        matchedCandidate = { incident, scores };
        break;
      }

      if (!bestReject || prelimDist < bestReject.distanceMeters) {
        bestReject = scores;
      }
    }
  }

  if (matchedCandidate) {
    const { incident, scores } = matchedCandidate;
    const newReportCount = incident.reportCount + 1;
    const newMaxSeverity = Math.max(incident.maxSeverity, report.severity);
    const hasEscalation = incident.hasEscalation || report.escalationFlag;

    const newCentroidLat =
      (incident.centroidLat * incident.reportCount + lat) / newReportCount;
    const newCentroidLng =
      (incident.centroidLng * incident.reportCount + lng) / newReportCount;

    let aiSummary = incident.aiSummary;
    try {
      const allReports = [
        ...incident.reports.map((r) => ({
          ...r,
          citizenVoiceSummary: r.citizenVoiceSummary || "",
          createdAt: r.createdAt.toISOString(),
        })),
        {
          structuredDescription: report.structuredDescription,
          citizenVoiceSummary: report.citizenVoiceSummary || "",
          severity: report.severity,
          safetyRisk: report.safetyRisk,
          locationText: report.locationText,
          durationText: report.durationText,
          createdAt: report.createdAt.toISOString(),
        },
      ];
      const summary = options?.skipAiSummary
        ? buildFallbackClusterSummary(allReports)
        : await generateClusterSummary(allReports);
      aiSummary = report.identityHidden
        ? scrubIdentityFromText(summary.aiSummary, report.citizenIdentity) ||
          summary.aiSummary
        : summary.aiSummary;
    } catch (e) {
      console.warn("[Cluster] Failed to generate AI summary:", e);
    }

    await prisma.incident.update({
      where: { id: incident.id },
      data: {
        reportCount: newReportCount,
        maxSeverity: newMaxSeverity,
        hasEscalation,
        centroidLat: newCentroidLat,
        centroidLng: newCentroidLng,
        lastReportedAt:
          report.createdAt > incident.lastReportedAt
            ? report.createdAt
            : incident.lastReportedAt,
        aiSummary,
      },
    });

    await prisma.report.update({
      where: { id: report.id },
      data: {
        clusterId: incident.id,
        clusterGeoScore: scores.geoScore,
        clusterGeoDistanceMeters: scores.distanceMeters,
        clusterTimeScore: scores.timeScore,
        clusterTimeHoursGap: scores.timeHoursGap,
        clusterSemanticScore: scores.semanticScore,
        clusterLinkReason: scores.reason,
      },
    });

    return { incidentId: incident.id, grouped: true, scores, config };
  }

  // No candidate met all 3 factors -> create independent cluster keeping grievance's own trackingRef
  let aiSummary: string | null = null;
  try {
    const single = [
      {
        structuredDescription: report.structuredDescription,
        citizenVoiceSummary: report.citizenVoiceSummary || "",
        severity: report.severity,
        safetyRisk: report.safetyRisk,
        locationText: report.locationText,
        durationText: report.durationText,
        createdAt: report.createdAt.toISOString(),
      },
    ];
    const summary = options?.skipAiSummary
      ? buildFallbackClusterSummary(single)
      : await generateClusterSummary(single);
    aiSummary = report.identityHidden
      ? scrubIdentityFromText(summary.aiSummary, report.citizenIdentity) ||
        summary.aiSummary
      : summary.aiSummary;
  } catch (e) {
    console.warn("[Cluster] Failed to generate initial AI summary:", e);
  }

  const incident = await prisma.incident.create({
    data: {
      category: report.category,
      centroidLat: lat,
      centroidLng: lng,
      reportCount: 1,
      maxSeverity: report.severity,
      hasEscalation: report.escalationFlag,
      firstReportedAt: report.createdAt,
      lastReportedAt: report.createdAt,
      aiSummary,
    },
  });

  const anchorScores: ClusterMatchScores = bestReject
    ? { ...bestReject, grouped: false }
    : {
        grouped: false,
        geoPass: true,
        timePass: true,
        semanticPass: true,
        geoScore: 1,
        distanceMeters: 0,
        timeScore: 1,
        timeHoursGap: 0,
        semanticScore: 1,
        reason: "Primary cluster anchor (first matching report in area/window)",
      };

  await prisma.report.update({
    where: { id: report.id },
    data: {
      clusterId: incident.id,
      clusterGeoScore: anchorScores.geoScore,
      clusterGeoDistanceMeters: anchorScores.distanceMeters,
      clusterTimeScore: anchorScores.timeScore,
      clusterTimeHoursGap: anchorScores.timeHoursGap,
      clusterSemanticScore: anchorScores.semanticScore,
      clusterLinkReason: anchorScores.reason,
    },
  });

  return {
    incidentId: incident.id,
    grouped: false,
    scores: anchorScores,
    config,
  };
}

export async function clusterReport(
  report: ReportForClustering,
  options?: { skipAiSummary?: boolean }
): Promise<string> {
  const res = await evaluateAndClusterReport(report, options);
  return res.incidentId;
}

export async function clusterUnassignedReports(): Promise<number> {
  const unassigned = await prisma.report.findMany({
    where: { clusterId: null },
    orderBy: { createdAt: "asc" },
    select: {
      id: true,
      category: true,
      categoryId: true,
      lat: true,
      lng: true,
      severity: true,
      escalationFlag: true,
      structuredDescription: true,
      citizenVoiceSummary: true,
      safetyRisk: true,
      locationText: true,
      durationText: true,
      createdAt: true,
      textEmbedding: true,
    },
  });

  for (const rep of unassigned) {
    try {
      await clusterReport(
        {
          ...rep,
          citizenVoiceSummary: rep.citizenVoiceSummary || "",
        },
        { skipAiSummary: true }
      );
    } catch (e) {
      console.warn(`[Cluster] Failed to backfill report ${rep.id}:`, e);
    }
  }

  return unassigned.length;
}
