import { NextResponse } from "next/server";
import { prisma } from "@/lib/db/prisma";
import { serializeReportForOfficer } from "@/lib/privacy/identity";

/**
 * Sanitized public showcase feed for the landing page (/).
 * Excludes sensitive and identity-hidden grievances, and strips all PII/citizenIdentity.
 */
export async function GET() {
  try {
    const reports = await prisma.report.findMany({
      where: {
        identityHidden: false,
        OR: [
          { categoryMaster: { is: null } },
          { categoryMaster: { is: { sensitive: false } } },
        ],
      },
      orderBy: { createdAt: "desc" },
      take: 12,
      include: {
        cluster: {
          select: { reportCount: true },
        },
        categoryMaster: {
          select: { sensitive: true },
        },
      },
    });

    const formatted = reports.map((r) => {
      const safe = serializeReportForOfficer({
        ...r,
        citizenIdentity: null,
      });
      return {
        id: safe.id,
        trackingRef: safe.trackingRef,
        structuredDescription: safe.structuredDescription,
        citizenVoiceSummary: safe.citizenVoiceSummary,
        originalText: safe.originalText,
        emotionIntensity: safe.emotionIntensity,
        locationText: safe.locationText,
        createdAt: safe.createdAt,
        category: safe.category,
        severity: safe.severity,
        status: safe.status,
        sensitive: r.categoryMaster?.sensitive ?? false,
        identityHidden: safe.identityHidden,
        cluster: r.cluster ? { reportCount: r.cluster.reportCount } : null,
      };
    });

    return NextResponse.json({ success: true, data: formatted });
  } catch (error) {
    console.error("[Public Reports API] GET Error:", error);
    return NextResponse.json(
      { success: false, error: "Internal server error" },
      { status: 500 }
    );
  }
}
