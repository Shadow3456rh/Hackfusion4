import { NextResponse } from "next/server";
import { prisma } from "@/lib/db/prisma";
import { authErrorResponse, requireStaff } from "@/lib/auth/session";
import { ensureActivePolicyVersion } from "@/lib/policy/engine";

export async function GET() {
  try {
    await requireStaff();
    await ensureActivePolicyVersion();
    const versions = await prisma.policyVersion.findMany({
      orderBy: { versionNumber: "desc" },
      include: {
        schemaFields: {
          orderBy: [{ categoryId: "asc" }, { displayOrder: "asc" }],
        },
      },
    });
    return NextResponse.json({ success: true, data: versions });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    console.error("[Policy Versions API] Error:", error);
    return NextResponse.json(
      { success: false, error: "Failed to load policy versions" },
      { status: 500 }
    );
  }
}
