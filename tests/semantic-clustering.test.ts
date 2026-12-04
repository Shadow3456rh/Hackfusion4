import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";
import { evaluateAndClusterReport } from "../src/lib/geo/cluster";

const BASE_URL = process.env.TEST_BASE_URL || "http://127.0.0.1:3099";
const prisma = new PrismaClient();

async function main() {
  console.log("Running 3-Factor Semantic+Geo+Time Clustering & Unlink verification...");
  const createdReportIds: string[] = [];
  const createdIncidentIds = new Set<string>();
  let configuredCatId: string | null = null;
  let hadPrevConfig = false;
  let prevConfig: {
    category: string;
    radiusMeters: number;
    timeWindowDays: number;
    minSemanticSimilarity: number;
  } | null = null;

  try {
    const cat = await prisma.category.findFirst({
      where: { sensitive: false, identity_hiding: false },
    });
    assert.ok(cat, "Expected a non-sensitive category in DB");
    configuredCatId = cat.category_id;

    const existingConfig = await prisma.clusterConfig.findUnique({
      where: { category_id: cat.category_id },
    });
    if (existingConfig) {
      hadPrevConfig = true;
      prevConfig = {
        category: existingConfig.category,
        radiusMeters: existingConfig.radiusMeters,
        timeWindowDays: existingConfig.timeWindowDays,
        minSemanticSimilarity: existingConfig.minSemanticSimilarity,
      };
    }

    // Ensure baseline config for this category (150m, 14d, 0.87 semantic)
    await fetch(`${BASE_URL}/api/clusters/config`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        category_id: cat.category_id,
        category: cat.category,
        radiusMeters: 150,
        timeWindowDays: 14,
        minSemanticSimilarity: 0.87,
      }),
    });

    // VERIFY 3 (Before): Print initial Report count & distinct trackingRef check
    const beforeTotal = await prisma.report.count();
    const beforeRefs = await prisma.report.findMany({ select: { trackingRef: true } });
    assert.equal(
      new Set(beforeRefs.map((r) => r.trackingRef)).size,
      beforeTotal,
      "Expected all existing trackingRefs to be unique before test"
    );

    // Use isolated synthetic coordinates in Nagpur far from existing demo seed clusters
    const baseLat = 21.051;
    const baseLng = 79.151;
    const farLat = 21.081; // ~3.3 km away
    const farLng = 79.181;

    async function submitDirect(opts: {
      desc: string;
      lat: number;
      lng: number;
      loc: string;
    }) {
      const res = await fetch(`${BASE_URL}/api/report`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          originalText: opts.desc,
          originalLanguage: "en",
          categoryId: cat!.category_id,
          category: cat!.category,
          subcategory: cat!.subcategory,
          confidence: 0.92,
          model: "cluster-verify",
          structuredDescription: opts.desc,
          locationText: opts.loc,
          lat: opts.lat,
          lng: opts.lng,
          severity: 3,
        }),
      });
      const json = await res.json();
      assert.ok(res.ok && json.success, `Report submit failed: ${JSON.stringify(json)}`);
      const row = await prisma.report.findUniqueOrThrow({ where: { id: json.data.id } });
      createdReportIds.push(row.id);
      if (row.clusterId) createdIncidentIds.add(row.clusterId);
      return row;
    }

    // 1. Anchor report
    const anchor = await submitDirect({
      desc: "Deep waterlogged pothole near Hingna Gate 2 causing two wheeler accidents",
      lat: baseLat,
      lng: baseLng,
      loc: "Hingna Gate 2",
    });

    // Pair A: Similar text at SAME place and time -> MUST GROUP
    const similarSamePlace = await submitDirect({
      desc: "Dangerous deep pothole near Hingna Gate 2 making bikes skid and fall",
      lat: baseLat + 0.0002, // ~22m
      lng: baseLng + 0.0002,
      loc: "Hingna Gate 2",
    });

    // Pair B: SAME place and time, DIFFERENT text -> MUST NOT GROUP
    const diffSamePlace = await submitDirect({
      desc: "Pedestrian zebra crossing paint completely faded and missing signboard near Hingna Gate 2",
      lat: baseLat + 0.0001,
      lng: baseLng + 0.0001,
      loc: "Hingna Gate 2",
    });

    // Pair C: Similar text, FAR APART -> MUST NOT GROUP
    const similarFarApart = await submitDirect({
      desc: "Deep waterlogged pothole near Hingna Gate 2 causing two wheeler accidents",
      lat: farLat,
      lng: farLng,
      loc: "Distant Ward B",
    });

    assert.equal(similarSamePlace.clusterId, anchor.clusterId, "Pair A must group with anchor");
    assert.notEqual(diffSamePlace.clusterId, anchor.clusterId, "Pair B (different text) must NOT group");
    assert.notEqual(similarFarApart.clusterId, anchor.clusterId, "Pair C (far apart) must NOT group");

    console.log("\n=== VERIFY 2: 3 Acceptance Pairs (Scores & Decisions) ===");
    console.log(
      JSON.stringify(
        [
          {
            pair: "A: Similar text + Same place & time",
            grouped: similarSamePlace.clusterId === anchor.clusterId,
            anchorClusterId: anchor.clusterId,
            reportClusterId: similarSamePlace.clusterId,
            semanticScore: similarSamePlace.clusterSemanticScore,
            geoScore: similarSamePlace.clusterGeoScore,
            distanceMeters: similarSamePlace.clusterGeoDistanceMeters,
            timeScore: similarSamePlace.clusterTimeScore,
            timeHoursGap: similarSamePlace.clusterTimeHoursGap,
            reason: similarSamePlace.clusterLinkReason,
          },
          {
            pair: "B: Different text + Same place & time",
            grouped: diffSamePlace.clusterId === anchor.clusterId,
            anchorClusterId: anchor.clusterId,
            reportClusterId: diffSamePlace.clusterId,
            semanticScore: diffSamePlace.clusterSemanticScore,
            geoScore: diffSamePlace.clusterGeoScore,
            distanceMeters: diffSamePlace.clusterGeoDistanceMeters,
            timeScore: diffSamePlace.clusterTimeScore,
            timeHoursGap: diffSamePlace.clusterTimeHoursGap,
            reason: diffSamePlace.clusterLinkReason,
          },
          {
            pair: "C: Similar text + Far apart",
            grouped: similarFarApart.clusterId === anchor.clusterId,
            anchorClusterId: anchor.clusterId,
            reportClusterId: similarFarApart.clusterId,
            semanticScore: similarFarApart.clusterSemanticScore,
            geoScore: similarFarApart.clusterGeoScore,
            distanceMeters: similarFarApart.clusterGeoDistanceMeters,
            timeScore: similarFarApart.clusterTimeScore,
            timeHoursGap: similarFarApart.clusterTimeHoursGap,
            reason: similarFarApart.clusterLinkReason,
          },
        ],
        null,
        2
      )
    );

    // =========================================================================
    // VERIFY 3 (After): Report count & distinct trackingRefs
    // =========================================================================
    const afterTotal = await prisma.report.count();
    const afterRefs = await prisma.report.findMany({ select: { trackingRef: true } });
    const distinctAfter = new Set(afterRefs.map((r) => r.trackingRef));
    assert.equal(afterTotal, beforeTotal + 4, "All 4 submitted reports must exist");
    assert.equal(distinctAfter.size, afterTotal, "No shared trackingRef allowed");
    const newTrackingRefs = [
      anchor.trackingRef,
      similarSamePlace.trackingRef,
      diffSamePlace.trackingRef,
      similarFarApart.trackingRef,
    ];
    assert.equal(new Set(newTrackingRefs).size, 4, "Each grievance kept unique trackingRef");

    console.log("\n=== VERIFY 3: Report Count & Distinct TrackingRefs ===");
    console.log(
      JSON.stringify(
        {
          beforeReportCount: beforeTotal,
          afterReportCount: afterTotal,
          distinctAfterCount: distinctAfter.size,
          submittedTrackingRefs: newTrackingRefs,
        },
        null,
        2
      )
    );

    // =========================================================================
    // VERIFY 4: Modify category ClusterConfig radiusMeters & prove decision flips
    // =========================================================================
    const configPutRes = await fetch(`${BASE_URL}/api/clusters/config`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        category_id: cat.category_id,
        category: cat.category,
        radiusMeters: 10, // Shrink radius from 150m to 10m (similarSamePlace is ~22m away!)
        timeWindowDays: 14,
        minSemanticSimilarity: 0.87,
      }),
    });
    assert.ok(configPutRes.ok);

    // Clear clusterId on similarSamePlace and re-evaluate under tight 10m radius
    const evalTight = await evaluateAndClusterReport(
      {
        ...similarSamePlace,
        citizenVoiceSummary: similarSamePlace.citizenVoiceSummary || "",
      },
      { skipAiSummary: true }
    );
    if (evalTight.incidentId) createdIncidentIds.add(evalTight.incidentId);
    assert.equal(
      evalTight.grouped,
      false,
      `Expected report ~${evalTight.scores.distanceMeters}m away NOT to group under radius=10m`
    );

    // Restore radius=150m and re-group back cleanly so VERIFY 5 can unlink!
    await fetch(`${BASE_URL}/api/clusters/config`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        category_id: cat.category_id,
        category: cat.category,
        radiusMeters: 150,
        timeWindowDays: 14,
        minSemanticSimilarity: 0.87,
      }),
    });
    // Cleanup the intermediate standalone incident before re-grouping into anchor
    if (evalTight.incidentId && evalTight.incidentId !== anchor.clusterId) {
      await prisma.report.update({
        where: { id: similarSamePlace.id },
        data: { clusterId: null },
      });
      await prisma.incident.deleteMany({ where: { id: evalTight.incidentId } });
      createdIncidentIds.delete(evalTight.incidentId);
    }
    const evalRestored = await evaluateAndClusterReport(
      {
        ...similarSamePlace,
        citizenVoiceSummary: similarSamePlace.citizenVoiceSummary || "",
      },
      { skipAiSummary: true }
    );
    assert.equal(evalRestored.grouped, true, "Expected regrouping after restoring radius=150m");
    assert.equal(evalRestored.incidentId, anchor.clusterId);

    console.log("\n=== VERIFY 4: Config Change Flipped Grouping Decision ===");
    console.log(
      JSON.stringify(
        {
          tightRadiusConfig: { radiusMeters: 10, grouped: evalTight.grouped, reason: evalTight.scores.reason },
          restoredRadiusConfig: { radiusMeters: 150, grouped: evalRestored.grouped, reason: evalRestored.scores.reason },
        },
        null,
        2
      )
    );

    // =========================================================================
    // VERIFY 5: Unlink report -> print AuditLog, both remain & get own notifications
    // =========================================================================
    const unlinkRes = await fetch(
      `${BASE_URL}/api/incidents/${anchor.clusterId}/unlink`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          reportId: similarSamePlace.id,
          userId: "officer-verify",
          reason: "Separate repair crew needed for Gate 2 sub-lane",
        }),
      }
    );
    const unlinkJson = await unlinkRes.json();
    assert.ok(unlinkRes.ok && unlinkJson.success, `Unlink failed: ${JSON.stringify(unlinkJson)}`);
    createdIncidentIds.add(unlinkJson.data.newIncidentId);
    assert.equal(unlinkJson.data.auditLog.actor, "HUMAN_OFFICER");
    assert.equal(unlinkJson.data.auditLog.action, "CLUSTER_UNLINK");
    assert.notEqual(unlinkJson.data.newIncidentId, anchor.clusterId);

    // Trigger status update on anchor's incident & verify anchor retains its own notification, while unlinked has its own notifications
    await fetch(`${BASE_URL}/api/incidents/${anchor.clusterId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        status: "IN_PROGRESS",
        note: "Work crew started on primary Gate 2 pothole",
        actor: "HUMAN_OFFICER",
        userId: "officer-verify",
      }),
    });

    const [anchorNotifs, unlinkedNotifs] = await Promise.all([
      prisma.notification.findMany({ where: { reportId: anchor.id } }),
      prisma.notification.findMany({ where: { reportId: similarSamePlace.id } }),
    ]);
    assert.ok(anchorNotifs.length >= 2, "Anchor report retained independent notifications");
    assert.ok(unlinkedNotifs.length >= 2, "Unlinked report retained independent notifications");
    assert.ok(
      anchorNotifs.every((n) => n.trackingRef === anchor.trackingRef) &&
        unlinkedNotifs.every((n) => n.trackingRef === similarSamePlace.trackingRef),
      "Each report's notifications preserved its distinct trackingRef"
    );

    console.log("\n=== VERIFY 5: Unlink Audit & Independent Notifications ===");
    console.log(
      JSON.stringify(
        {
          unlinkAuditLog: unlinkJson.data.auditLog,
          anchorIncidentId: anchor.clusterId,
          unlinkedNewIncidentId: unlinkJson.data.newIncidentId,
          anchorNotifCount: anchorNotifs.length,
          unlinkedNotifCount: unlinkedNotifs.length,
          anchorTrackingRef: anchor.trackingRef,
          unlinkedTrackingRef: similarSamePlace.trackingRef,
        },
        null,
        2
      )
    );

    // =========================================================================
    // VERIFY 6: /api/clusters response includes cluster scores + aiSummary for map & drawer
    // =========================================================================
    const clustersRes = await fetch(`${BASE_URL}/api/clusters`);
    const clustersJson = await clustersRes.json();
    assert.ok(clustersRes.ok && clustersJson.success && Array.isArray(clustersJson.data));
    const sampleCluster = clustersJson.data.find(
      (c: { id: string }) => c.id === unlinkJson.data.newIncidentId
    );
    assert.ok(sampleCluster, "Expected unlinked incident in /api/clusters");
    assert.ok("clusterSemanticScore" in sampleCluster.reports[0]);
    assert.ok("clusterGeoScore" in sampleCluster.reports[0]);
    assert.ok("clusterTimeScore" in sampleCluster.reports[0]);
    assert.ok("clusterLinkReason" in sampleCluster.reports[0]);

    console.log("\n=== VERIFY 6: /api/clusters Sample Incident ===");
    console.log(
      JSON.stringify(
        {
          totalClustersReturned: clustersJson.data.length,
          sampleIncident: {
            id: sampleCluster.id,
            category: sampleCluster.category,
            reportCount: sampleCluster.reportCount,
            centroidLat: sampleCluster.centroidLat,
            centroidLng: sampleCluster.centroidLng,
            aiSummary: sampleCluster.aiSummary,
            firstReportLinkMetadata: {
              trackingRef: sampleCluster.reports[0].trackingRef,
              clusterSemanticScore: sampleCluster.reports[0].clusterSemanticScore,
              clusterGeoScore: sampleCluster.reports[0].clusterGeoScore,
              clusterGeoDistanceMeters: sampleCluster.reports[0].clusterGeoDistanceMeters,
              clusterTimeScore: sampleCluster.reports[0].clusterTimeScore,
              clusterTimeHoursGap: sampleCluster.reports[0].clusterTimeHoursGap,
              clusterLinkReason: sampleCluster.reports[0].clusterLinkReason,
            },
          },
        },
        null,
        2
      )
    );

    console.log("\n✅ All 3-Factor Semantic+Geo+Time Clustering & Unlink checks passed!");
  } finally {
    if (configuredCatId) {
      if (hadPrevConfig && prevConfig) {
        await prisma.clusterConfig
          .update({
            where: { category_id: configuredCatId },
            data: prevConfig,
          })
          .catch(() => {});
      } else {
        await prisma.clusterConfig
          .deleteMany({ where: { category_id: configuredCatId } })
          .catch(() => {});
      }
    }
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
  console.error("Clustering verification failed:", err);
  process.exit(1);
});
