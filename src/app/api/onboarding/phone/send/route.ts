import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db/prisma";
import { authErrorResponse, requireUser } from "@/lib/auth/session";
import {
  PHONE_OTP_COOLDOWN_SECONDS,
  maskPhoneForLog,
  validateE164Phone,
} from "@/lib/auth/phone";
import {
  checkAndRecordPhoneSend,
  getPhoneVerificationMode,
  setPendingMockPhone,
} from "@/lib/auth/phone-server";

const SendPhoneSchema = z.object({
  phone: z.string().min(1),
});

export async function POST(request: NextRequest) {
  try {
    const current = await requireUser();
    const body = await request.json();
    const { phone } = SendPhoneSchema.parse(body);

    const validated = validateE164Phone(phone);
    if (!validated.valid || !validated.e164) {
      return NextResponse.json(
        { success: false, error: validated.error || "Invalid phone number." },
        { status: 400 }
      );
    }

    const allowance = checkAndRecordPhoneSend(current.id);
    if (!allowance.allowed) {
      const errorMsg =
        allowance.reason === "cooldown"
          ? `Please wait ${allowance.retryAfterSeconds}s before requesting another code.`
          : "Hourly verification limit reached (max 5 codes per hour). Please try again later.";
      return NextResponse.json(
        {
          success: false,
          reason: allowance.reason,
          retryAfterSeconds: allowance.retryAfterSeconds,
          error: errorMsg,
        },
        { status: 429 }
      );
    }

    const mode = getPhoneVerificationMode();

    // Changing or starting verification resets phone_verified to false until re-verified
    await prisma.profile.upsert({
      where: { id: current.id },
      create: {
        id: current.id,
        fullName: current.fullName,
        email: current.email,
        phone: validated.e164,
        phoneVerified: false,
      },
      update: {
        phone: validated.e164,
        phoneVerified: false,
      },
    });

    if (mode === "mock") {
      setPendingMockPhone(current.id, validated.e164);
    }

    console.info(
      `[Phone Onboarding] OTP requested (${mode}) for user=${current.id} phone=${maskPhoneForLog(validated.e164)}`
    );

    return NextResponse.json({
      success: true,
      data: {
        mode,
        phone: validated.e164,
        cooldownSeconds: PHONE_OTP_COOLDOWN_SECONDS,
        remainingThisHour: allowance.remainingThisHour,
      },
    });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    if (error instanceof z.ZodError) {
      return NextResponse.json(
        { success: false, error: "Phone number is required." },
        { status: 400 }
      );
    }
    console.error("[Phone Send API] POST Error:", error);
    return NextResponse.json(
      { success: false, error: "Unable to send verification code." },
      { status: 500 }
    );
  }
}
