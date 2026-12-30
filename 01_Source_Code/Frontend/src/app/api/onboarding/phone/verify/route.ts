import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db/prisma";
import { authErrorResponse, requireUser } from "@/lib/auth/session";
import { maskPhoneForLog, validateE164Phone } from "@/lib/auth/phone";
import {
  getPhoneVerificationMode,
  verifyPendingMockOtp,
} from "@/lib/auth/phone-server";
import { createSupabaseServerClient } from "@/lib/supabase/server";

const VerifyPhoneSchema = z.object({
  phone: z.string().min(1),
  token: z.string().optional(),
});

function digitsOnly(value: string | null | undefined): string {
  return (value ?? "").replace(/\D/g, "");
}

export async function POST(request: NextRequest) {
  try {
    const current = await requireUser();
    const body = await request.json();
    const { phone, token } = VerifyPhoneSchema.parse(body);

    const validated = validateE164Phone(phone);
    if (!validated.valid || !validated.e164) {
      return NextResponse.json(
        { success: false, error: validated.error || "Invalid phone number." },
        { status: 400 }
      );
    }

    const mode = getPhoneVerificationMode();
    let verifiedPhone = validated.e164;

    if (mode === "mock") {
      const cleanToken = (token ?? "").replace(/\s+/g, "");
      if (!/^\d{6}$/.test(cleanToken)) {
        return NextResponse.json(
          { success: false, error: "Please enter the 6-digit verification code." },
          { status: 400 }
        );
      }
      const mockResult = verifyPendingMockOtp(
        current.id,
        validated.e164,
        cleanToken
      );
      if (!mockResult.valid) {
        return NextResponse.json(
          { success: false, error: mockResult.error || "Invalid code." },
          { status: 400 }
        );
      }
    } else {
      // In supabase mode, phone_verified can ONLY be written after confirming
      // phone_confirmed_at directly from the verified Supabase Auth user.
      const supabase = await createSupabaseServerClient();
      const {
        data: { user: freshUser },
        error: userError,
      } = await supabase.auth.getUser();

      if (userError || !freshUser || !freshUser.phone_confirmed_at) {
        return NextResponse.json(
          {
            success: false,
            error: "Phone verification is not confirmed by Supabase Auth yet.",
          },
          { status: 403 }
        );
      }

      if (
        freshUser.phone &&
        digitsOnly(freshUser.phone) !== digitsOnly(validated.e164)
      ) {
        return NextResponse.json(
          {
            success: false,
            error: "Verified phone number does not match the submitted number.",
          },
          { status: 400 }
        );
      }

      verifiedPhone = freshUser.phone
        ? freshUser.phone.startsWith("+")
          ? freshUser.phone
          : `+${freshUser.phone}`
        : validated.e164;
    }

    await prisma.profile.upsert({
      where: { id: current.id },
      create: {
        id: current.id,
        fullName: current.fullName,
        email: current.email,
        phone: verifiedPhone,
        phoneVerified: true,
        phonePromptSkipped: false,
      },
      update: {
        phone: verifiedPhone,
        phoneVerified: true,
        phonePromptSkipped: false,
      },
    });

    console.info(
      `[Phone Onboarding] Phone verified (${mode}) for user=${current.id} phone=${maskPhoneForLog(verifiedPhone)}`
    );

    return NextResponse.json({
      success: true,
      data: {
        phone: verifiedPhone,
        phoneVerified: true,
      },
    });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    if (error instanceof z.ZodError) {
      return NextResponse.json(
        { success: false, error: "Invalid verification payload." },
        { status: 400 }
      );
    }
    console.error("[Phone Verify API] POST Error:", error);
    return NextResponse.json(
      { success: false, error: "Unable to verify phone number." },
      { status: 500 }
    );
  }
}
