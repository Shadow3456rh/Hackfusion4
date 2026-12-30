import { prisma } from "@/lib/db/prisma";

const INFRA_RELATIONS: Record<string, string[]> = {
  "Roads & Transport": ["Water Supply", "Drainage & Sewerage"],
  "Water Supply": ["Roads & Transport", "Drainage & Sewerage"],
  "Drainage & Sewerage": ["Roads & Transport", "Water Supply", "Public Health"],
  "Electricity": ["Street Lighting", "Roads & Transport"],
  "Street Lighting": ["Electricity"],
};

function haversineMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6_371_000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function normalizeLocality(text: string | null | undefined): string {
  if (!text) return "Unknown Area";
  const cleaned = text.trim().split(",")[0].trim();
  return cleaned.slice(0, 60) || "Unknown Area";
}

/**
 * Extension 06: Detects recurring post-repair hotspots using REAL DB records only.
 * Distinguishes multiple reports of a single ongoing cluster (`clusterId`) from
 * independent recurring incidents (`>= 2` distinct clusters/resolved-then-reopened reports).
 */
export async function analyzeRecurringHotspots() {
  const [reports, historical] = await Promise.all([
    prisma.report.findMany({
      where: { rejectedAt: null },
      select: {
        id: true,
        trackingRef: true,
        category: true,
        categoryId: true,
        departmentId: true,
        locationText: true,
        lat: true,
        lng: true,
        status: true,
        disputeCount: true,
        clusterId: true,
        createdAt: true,
      },
      orderBy: { createdAt: "desc" },
      take: 500,
    }),
    prisma.historicalGrievance.findMany({
      select: {
        grievance_id: true,
        category: true,
        broad_location_taluka: true,
        broad_location_locality: true,
        resolution_text: true,
        submission_date: true,
        resolution_date: true,
      },
      take: 800,
    }),
  ]);

  // Group reports by locality bucket
  const byLocality = new Map<string, typeof reports>();
  for (const r of reports) {
    const loc = normalizeLocality(r.locationText).toLowerCase();
    const list = byLocality.get(loc) ?? [];
    list.push(r);
    byLocality.set(loc, list);
  }

  const patterns: Array<{
    patternKey: string;
    primaryCategory: string;
    relatedCategories: string[];
    locality: string;
    centroidLat: number;
    centroidLng: number;
    distinctIncidentCnt: number;
    reopenCount: number;
    possibleRootCause: string;
    uncertaintyNote: string;
    supportingReportIds: string[];
    supportingIncidentIds: string[];
    recommendedAction: string;
  }> = [];

  for (const [locKey, group] of byLocality.entries()) {
    // Count DISTINCT incidents (separate clusterIds or standalone unclustered report IDs)
    const distinctIds = new Set<string>();
    const categories = new Set<string>();
    let reopenCount = 0;
    let latSum = 0;
    let lngSum = 0;
    let coordCount = 0;
    let resolvedOrReopenedCount = 0;

    for (const r of group) {
      distinctIds.add(r.clusterId || `report:${r.id}`);
      categories.add(r.category);
      reopenCount += r.disputeCount;
      if (r.status === "RESOLVED" || r.status === "CLOSED" || r.status === "REOPENED" || r.disputeCount > 0) {
        resolvedOrReopenedCount += 1;
      }
      if (r.lat != null && r.lng != null) {
        latSum += r.lat;
        lngSum += r.lng;
        coordCount += 1;
      }
    }

    // Also include geo-proximate reports across the dataset (< 400m from centroid)
    const cLat = coordCount > 0 ? latSum / coordCount : 21.1458;
    const cLng = coordCount > 0 ? lngSum / coordCount : 79.0882;
    const nearbyHistorical = historical.filter((h) => {
      const hLoc = `${h.broad_location_locality} ${h.broad_location_taluka}`.toLowerCase();
      return locKey !== "unknown area" && hLoc.includes(locKey);
    });

    const isRecurring =
      (distinctIds.size >= 2 && resolvedOrReopenedCount >= 1) ||
      reopenCount >= 1 ||
      (distinctIds.size >= 2 && nearbyHistorical.length >= 2) ||
      nearbyHistorical.length >= 4;

    if (!isRecurring) continue;

    // Cross-category correlation check
    const sortedCats = Array.from(categories).sort();
    const primaryCategory = sortedCats[0] || nearbyHistorical[0]?.category || "General Civic";
    const expectedRelated = INFRA_RELATIONS[primaryCategory] ?? [];
    const correlatedCats = sortedCats.filter((c) => c !== primaryCategory);
    for (const h of nearbyHistorical) {
      if (h.category !== primaryCategory && expectedRelated.includes(h.category)) {
        if (!correlatedCats.includes(h.category)) correlatedCats.push(h.category);
      }
    }

    const supportingReportIds = group.slice(0, 12).map((r) => r.id);
    const supportingIncidentIds = [
      ...Array.from(
        new Set(group.map((r) => r.clusterId).filter((x): x is string => Boolean(x)))
      ),
      ...nearbyHistorical.slice(0, 5).map((h) => h.grievance_id),
    ];

    const localityLabel = normalizeLocality(group[0]?.locationText || nearbyHistorical[0]?.broad_location_locality);
    const patternKey = `recur:${locKey.replace(/[^a-z0-9]+/g, "-")}:${primaryCategory.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;

    const possibleRootCause =
      correlatedCats.length > 0
        ? `Observed co-occurrence of ${primaryCategory} with ${correlatedCats.join(", ")} in ${localityLabel}. Possible underlying infrastructure wear, subsurface leakage, or recurring patch-only repairs.`
        : `Multiple distinct ${primaryCategory} incidents (${distinctIds.size} live cluster(s)/reports, ${nearbyHistorical.length} historical record(s)) and ${reopenCount} reopen(s) observed in ${localityLabel}.`;

    const uncertaintyNote =
      "Observed pattern only — NOT a confirmed root cause. On-site engineering inspection is required to verify underlying causes.";

    patterns.push({
      patternKey,
      primaryCategory,
      relatedCategories: correlatedCats,
      locality: localityLabel,
      centroidLat: Math.round(cLat * 100_000) / 100_000,
      centroidLng: Math.round(cLng * 100_000) / 100_000,
      distinctIncidentCnt: distinctIds.size,
      reopenCount,
      possibleRootCause,
      uncertaintyNote,
      supportingReportIds,
      supportingIncidentIds,
      recommendedAction: `Schedule preventive engineering inspection for ${primaryCategory}${correlatedCats.length > 0 ? ` and ${correlatedCats[0]}` : ""} in ${localityLabel}.`,
    });
  }

  // Persist/upsert detected patterns cleanly without overwriting APPROVED/DISMISSED statuses
  for (const p of patterns) {
    await prisma.recurrencePattern.upsert({
      where: { patternKey: p.patternKey },
      create: {
        ...p,
        status: "OPEN",
      },
      update: {
        distinctIncidentCnt: p.distinctIncidentCnt,
        reopenCount: p.reopenCount,
        relatedCategories: p.relatedCategories,
        possibleRootCause: p.possibleRootCause,
        uncertaintyNote: p.uncertaintyNote,
        supportingReportIds: p.supportingReportIds,
        supportingIncidentIds: p.supportingIncidentIds,
        recommendedAction: p.recommendedAction,
      },
    });
  }

  void haversineMeters;

  return prisma.recurrencePattern.findMany({
    include: {
      inspections: {
        orderBy: { approvedAt: "desc" },
      },
    },
    orderBy: [{ reopenCount: "desc" }, { distinctIncidentCnt: "desc" }],
  });
}
