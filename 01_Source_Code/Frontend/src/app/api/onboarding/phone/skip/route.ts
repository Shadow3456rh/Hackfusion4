import { NextResponse } from "next/server";
import { prisma } from "@/lib/db/prisma";
import { authErrorResponse, requireUser } from "@/lib/auth/session";

export async function POST() {
  try {
    const current = await requireUser();

    await prisma.profile.upsert({
      where: { id: current.id },
      create: {
        id: current.id,
        fullName: current.fullName,
        email: current.email,
        phoneVerified: false,
        phonePromptSkipped: true,
      },
      update: {
        phonePromptSkipped: true,
      },
    });

    return NextResponse.json({
      success: true,
      data: { phonePromptSkipped: true },
    });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    console.error("[Phone Skip API] POST Error:", error);
    return NextResponse.json(
      { success: false, error: "Unable to skip phone verification." },
      { status: 500 }
    );
  }
}
