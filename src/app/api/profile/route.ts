import { NextRequest, NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/db/prisma";
import { authErrorResponse, requireUser } from "@/lib/auth/session";
import {
  getPhoneMockHint,
  getPhoneVerificationMode,
} from "@/lib/auth/phone-server";

const ProfileUpdateSchema = z.object({
  fullName: z.string().trim().min(1).max(120).optional(),
  preferences: z
    .object({
      preferredLanguage: z.string().max(60).optional(),
      autoDetectLocation: z.boolean().optional(),
      autoReadBack: z.boolean().optional(),
    })
    .optional(),
});

export async function GET() {
  try {
    const current = await requireUser();
    const phoneMode = getPhoneVerificationMode();
    const mockHint = phoneMode === "mock" ? getPhoneMockHint() : null;

    return NextResponse.json({
      success: true,
      data: {
        id: current.id,
        fullName: current.fullName || "",
        email: current.email || "",
        phone: current.phone || "",
        phoneVerified: current.phoneVerified,
        phonePromptSkipped: current.phonePromptSkipped,
        preferences: current.preferences,
        role: current.role,
        phoneMode,
        mockHint,
      },
    });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    console.error("[Profile API] GET Error:", error);
    return NextResponse.json(
      { success: false, error: "Internal server error" },
      { status: 500 }
    );
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const current = await requireUser();
    const body = await request.json();
    const parsed = ProfileUpdateSchema.parse(body);

    const mergedPrefs: Prisma.InputJsonValue = {
      ...current.preferences,
      ...(parsed.preferences ?? {}),
    };

    const updated = await prisma.profile.upsert({
      where: { id: current.id },
      create: {
        id: current.id,
        fullName: parsed.fullName ?? current.fullName,
        email: current.email,
        phone: current.phone,
        phoneVerified: current.phoneVerified,
        phonePromptSkipped: current.phonePromptSkipped,
        preferences: mergedPrefs,
      },
      update: {
        ...(parsed.fullName !== undefined ? { fullName: parsed.fullName } : {}),
        ...(parsed.preferences !== undefined
          ? { preferences: mergedPrefs }
          : {}),
      },
    });

    return NextResponse.json({
      success: true,
      data: {
        fullName: updated.fullName || "",
        email: updated.email || current.email || "",
        phone: updated.phone || "",
        phoneVerified: Boolean(
          current.user.phone_confirmed_at || updated.phoneVerified
        ),
        phonePromptSkipped: updated.phonePromptSkipped,
        preferences: updated.preferences,
      },
    });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    if (error instanceof z.ZodError) {
      return NextResponse.json(
        { success: false, error: "Invalid profile data." },
        { status: 400 }
      );
    }
    console.error("[Profile API] PATCH Error:", error);
    return NextResponse.json(
      { success: false, error: "Internal server error" },
      { status: 500 }
    );
  }
}
