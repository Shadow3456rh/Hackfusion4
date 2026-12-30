import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db/prisma";
import { authErrorResponse, requireAdmin } from "@/lib/auth/session";

export async function GET(request: NextRequest) {
  try {
    await requireAdmin();
    const limit = Math.min(200, Math.max(1, Number(request.nextUrl.searchParams.get("limit") || 50)));
    const eventType = request.nextUrl.searchParams.get("eventType")?.trim() || undefined;

    const events = await prisma.securityEvent.findMany({
      where: eventType ? { eventType } : undefined,
      orderBy: { createdAt: "desc" },
      take: limit,
    });

    return NextResponse.json({
      success: true,
      data: events,
    });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    console.error("[Security Events GET] Error:", error);
    return NextResponse.json(
      { success: false, error: "Failed to load security events" },
      { status: 500 }
    );
  }
}
