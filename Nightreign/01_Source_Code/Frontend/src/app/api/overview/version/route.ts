import { NextResponse } from "next/server";
import { prisma } from "@/lib/db/prisma";
import { authErrorResponse, requireAdmin } from "@/lib/auth/session";
import { getLatestOverviewEventId } from "@/lib/realtime/overview-bus";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await requireAdmin();

    const [totalReports, rejectedReports, latestReport, latestWorkOrder] =
      await Promise.all([
        prisma.report.count(),
        prisma.report.count({
          where: {
            OR: [
              { rejectedAt: { not: null } },
              { policyReason: "OFFICER_REJECTED" },
              { status: "REJECTED" },
            ],
          },
        }),
        prisma.report.findFirst({
          orderBy: { updatedAt: "desc" },
          select: { updatedAt: true },
        }),
        prisma.workOrder.findFirst({
          orderBy: { updatedAt: "desc" },
          select: { updatedAt: true },
        }),
      ]);

    const signature = `${totalReports}:${rejectedReports}:${latestReport?.updatedAt?.toISOString() ?? "none"}:${latestWorkOrder?.updatedAt?.toISOString() ?? "none"}`;

    return NextResponse.json(
      {
        success: true,
        data: {
          signature,
          latestEventId: getLatestOverviewEventId(),
        },
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    return NextResponse.json(
      { success: false, error: "Failed to check overview version" },
      { status: 500 }
    );
  }
}
