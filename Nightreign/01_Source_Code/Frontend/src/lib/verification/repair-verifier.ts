import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { prisma } from "@/lib/db/prisma";
import { rustPostJson } from "@/lib/rust/client";
import { emitOverviewChange } from "@/lib/realtime/overview-bus";

export interface RepairVerificationFindings {
  status:
    | "PLAUSIBLE_REPAIR"
    | "SUSPICIOUS_EVIDENCE"
    | "INSUFFICIENT_EVIDENCE"
    | "LOCATION_MISMATCH"
    | "HUMAN_REVIEW_REQUIRED";
  afterSha256: string;
  afterPhash: string;
  exactReuseDetected: boolean;
  cropSimilarityDetected: boolean;
  minPhashDistance: number | null;
  distanceMeters: number | null;
  blurScore: number;
  isBlurry: boolean;
  isBlank: boolean;
  visibleChanges: string[];
  matchingInfo: string[];
  suspiciousInfo: string[];
  missingEvidence: string[];
  uncertainty: string[];
  recommendedNextAction: string;
}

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

async function loadImageBufferSafe(urlOrPath: string | null | undefined): Promise<Buffer | null> {
  if (!urlOrPath) return null;
  try {
    if (urlOrPath.startsWith("/uploads/")) {
      const safeName = path.basename(urlOrPath);
      const fullPath = path.join(process.cwd(), "public", "uploads", safeName);
      return await fs.readFile(fullPath);
    }
    if (urlOrPath.startsWith("data:image/")) {
      const idx = urlOrPath.indexOf(",");
      if (idx === -1) return null;
      return Buffer.from(urlOrPath.slice(idx + 1), "base64");
    }
    if (urlOrPath.startsWith("https://") || urlOrPath.startsWith("http://")) {
      const res = await fetch(urlOrPath, { signal: AbortSignal.timeout(5000) });
      if (!res.ok) return null;
      const arr = await res.arrayBuffer();
      if (arr.byteLength > 10 * 1024 * 1024) return null;
      return Buffer.from(arr);
    }
  } catch {
    return null;
  }
  return null;
}

function fallbackVerify(params: {
  beforeBuffer: Buffer | null;
  afterBuffer: Buffer;
  knownSha256s: string[];
  reportLat?: number | null;
  reportLng?: number | null;
  captureLat?: number | null;
  captureLng?: number | null;
  exifPresent: boolean;
}): RepairVerificationFindings {
  const afterSha256 = crypto.createHash("sha256").update(params.afterBuffer).digest("hex");
  const beforeSha256 = params.beforeBuffer
    ? crypto.createHash("sha256").update(params.beforeBuffer).digest("hex")
    : null;

  const exactReuse =
    params.knownSha256s.includes(afterSha256) ||
    (beforeSha256 !== null && beforeSha256 === afterSha256);

  const visibleChanges: string[] = [];
  const matchingInfo: string[] = [];
  const suspiciousInfo: string[] = [];
  const missingEvidence: string[] = [];
  const uncertainty: string[] = [];

  if (exactReuse) {
    suspiciousInfo.push("After-repair photo matches an existing image hash exactly.");
  } else if (beforeSha256) {
    visibleChanges.push("After-repair image bytes differ from before-repair photo.");
  } else {
    missingEvidence.push("No before-repair photo available for direct comparison.");
  }

  let distanceMeters: number | null = null;
  let gpsMismatch = false;
  if (
    params.reportLat != null &&
    params.reportLng != null &&
    params.captureLat != null &&
    params.captureLng != null
  ) {
    distanceMeters =
      Math.round(
        haversineMeters(
          params.reportLat,
          params.reportLng,
          params.captureLat,
          params.captureLng
        ) * 10
      ) / 10;
    if (distanceMeters > 300) {
      gpsMismatch = true;
      suspiciousInfo.push(
        `Capture GPS is ${Math.round(distanceMeters)}m from the reported site (>300m threshold).`
      );
    } else {
      matchingInfo.push(`Capture GPS consistent (${Math.round(distanceMeters)}m away).`);
    }
  } else {
    missingEvidence.push(
      "Capture GPS missing; location consistency could not be verified."
    );
  }

  if (!params.exifPresent) {
    missingEvidence.push(
      "Image metadata (EXIF) absent; treated as uncertainty, not fraud."
    );
    uncertainty.push("Cannot confirm capture timestamp from file metadata.");
  }

  const status: RepairVerificationFindings["status"] = exactReuse
    ? "SUSPICIOUS_EVIDENCE"
    : gpsMismatch
      ? "LOCATION_MISMATCH"
      : !beforeSha256
        ? "INSUFFICIENT_EVIDENCE"
        : missingEvidence.length > 0
          ? "HUMAN_REVIEW_REQUIRED"
          : "PLAUSIBLE_REPAIR";

  return {
    status,
    afterSha256,
    afterPhash: "",
    exactReuseDetected: exactReuse,
    cropSimilarityDetected: false,
    minPhashDistance: null,
    distanceMeters,
    blurScore: 100,
    isBlurry: false,
    isBlank: false,
    visibleChanges,
    matchingInfo,
    suspiciousInfo,
    missingEvidence,
    uncertainty,
    recommendedNextAction:
      status === "SUSPICIOUS_EVIDENCE"
        ? "Hold closure and route to Admin human review; request fresh on-site photo."
        : status === "LOCATION_MISMATCH"
          ? "Confirm site coordinates with field officer."
          : status === "INSUFFICIENT_EVIDENCE"
            ? "Request clearer after-repair or before-repair comparison photo."
            : "Automated checks complete; Admin human sign-off required before closing.",
  };
}

export async function runRepairVerificationPipeline(params: {
  reportId: string;
  workOrderId?: string | null;
  submittedByUserId: string;
  beforePhotoUrl?: string | null;
  afterPhotoUrl: string;
  afterPhotoBuffer?: Buffer | null;
  beforePhotoBuffer?: Buffer | null;
  repairRemarks: string;
  captureLat?: number | null;
  captureLng?: number | null;
  capturedAt?: Date | null;
  exifPresent?: boolean;
}) {
  const report = await prisma.report.findUnique({
    where: { id: params.reportId },
    select: { id: true, lat: true, lng: true, photoUrls: true, trackingRef: true },
  });
  if (!report) throw new Error("Report not found");

  let parsedBeforeUrl = params.beforePhotoUrl ?? null;
  if (!parsedBeforeUrl) {
    try {
      const arr = JSON.parse(report.photoUrls || "[]");
      if (Array.isArray(arr) && typeof arr[0] === "string") {
        parsedBeforeUrl = arr[0];
      }
    } catch {
      parsedBeforeUrl = null;
    }
  }

  const [beforeBuf, afterBuf, previousHashes] = await Promise.all([
    params.beforePhotoBuffer !== undefined
      ? Promise.resolve(params.beforePhotoBuffer)
      : loadImageBufferSafe(parsedBeforeUrl),
    params.afterPhotoBuffer !== undefined && params.afterPhotoBuffer !== null
      ? Promise.resolve(params.afterPhotoBuffer)
      : loadImageBufferSafe(params.afterPhotoUrl),
    prisma.repairVerification.findMany({
      where: { afterPhotoSha256: { not: null } },
      select: { afterPhotoSha256: true, afterPhotoPhash: true },
      take: 200,
    }),
  ]);

  const knownSha256s = previousHashes
    .map((h) => h.afterPhotoSha256)
    .filter((x): x is string => Boolean(x));
  const knownPhashes = previousHashes
    .map((h) => h.afterPhotoPhash)
    .filter((x): x is string => Boolean(x));

  let findings: RepairVerificationFindings;
  if (afterBuf) {
    const rustRes = await rustPostJson<Record<string, unknown>, RepairVerificationFindings>(
      "/v1/media/verify-repair",
      {
        beforeBase64: beforeBuf ? beforeBuf.toString("base64") : null,
        afterBase64: afterBuf.toString("base64"),
        knownSha256s,
        knownPhashes,
        reportLat: report.lat,
        reportLng: report.lng,
        captureLat: params.captureLat ?? null,
        captureLng: params.captureLng ?? null,
        exifPresent: Boolean(params.exifPresent),
      }
    );
    findings =
      rustRes ??
      fallbackVerify({
        beforeBuffer: beforeBuf,
        afterBuffer: afterBuf,
        knownSha256s,
        reportLat: report.lat,
        reportLng: report.lng,
        captureLat: params.captureLat,
        captureLng: params.captureLng,
        exifPresent: Boolean(params.exifPresent),
      });
  } else {
    findings = {
      status: "INSUFFICIENT_EVIDENCE",
      afterSha256: "",
      afterPhash: "",
      exactReuseDetected: false,
      cropSimilarityDetected: false,
      minPhashDistance: null,
      distanceMeters: null,
      blurScore: 0,
      isBlurry: false,
      isBlank: false,
      visibleChanges: [],
      matchingInfo: [],
      suspiciousInfo: [],
      missingEvidence: ["Could not load image bytes for automated anti-spoofing analysis."],
      uncertainty: ["Manual Admin visual inspection required."],
      recommendedNextAction: "Inspect attached photo manually or request re-upload.",
    };
  }

  const saved = await prisma.$transaction(async (tx) => {
    const record = await tx.repairVerification.create({
      data: {
        reportId: report.id,
        workOrderId: params.workOrderId ?? null,
        submittedByUserId: params.submittedByUserId,
        beforePhotoUrl: parsedBeforeUrl,
        afterPhotoUrl: params.afterPhotoUrl,
        afterPhotoSha256: findings.afterSha256 || null,
        afterPhotoPhash: findings.afterPhash || null,
        repairRemarks: params.repairRemarks,
        captureLat: params.captureLat ?? null,
        captureLng: params.captureLng ?? null,
        capturedAt: params.capturedAt ?? null,
        exifPresent: Boolean(params.exifPresent),
        status: findings.status,
        findingsJson: JSON.parse(JSON.stringify(findings)),
      },
    });

    if (params.workOrderId) {
      await tx.workOrder.update({
        where: { id: params.workOrderId },
        data: {
          status:
            findings.status === "SUSPICIOUS_EVIDENCE"
              ? "AWAITING_VERIFICATION"
              : "AWAITING_VERIFICATION",
          meaningfulProgress: true,
        },
      });
    }

    await tx.report.update({
      where: { id: report.id },
      data: {
        needsManualReview: true,
        ...(findings.status === "SUSPICIOUS_EVIDENCE"
          ? { status: "UNDER_REVIEW" }
          : {}),
      },
    });

    await tx.auditLog.create({
      data: {
        grievanceId: report.id,
        actor: "AI_SYSTEM",
        action: "REPAIR_VERIFICATION_ANALYZED",
        reasoning: `Automated check status=${findings.status}; ${findings.recommendedNextAction}`,
        metadata: JSON.stringify({
          verificationId: record.id,
          status: findings.status,
          exactReuseDetected: findings.exactReuseDetected,
          cropSimilarityDetected: findings.cropSimilarityDetected,
          distanceMeters: findings.distanceMeters,
        }),
      },
    });

    return record;
  });

  emitOverviewChange("EVIDENCE_SUBMITTED", report.id);
  return { verification: saved, findings };
}
