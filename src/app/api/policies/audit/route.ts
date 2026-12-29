import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db/prisma";
import { authErrorResponse, requireSuperadmin } from "@/lib/auth/session";

export async function GET(request: NextRequest) {
  try {
    await requireSuperadmin();
    const { searchParams } = new URL(request.url);
    const limitParam = Number(searchParams.get("limit") || 100);
    const limit = Number.isFinite(limitParam)
      ? Math.min(Math.max(limitParam, 1), 300)
      : 100;

    const logs = await prisma.policyAuditLog.findMany({
      orderBy: { createdAt: "desc" },
      take: limit,
    });
    return NextResponse.json({ success: true, data: logs });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    console.error("[Policy Audit API] Error:", error);
    return NextResponse.json(
      { success: false, error: "Failed to load policy audit logs" },
      { status: 500 }
    );
  }
}
