import { NextResponse } from "next/server";
import { authErrorResponse, requireUser } from "@/lib/auth/session";
import {
  getPhoneMockHint,
  getPhoneVerificationMode,
} from "@/lib/auth/phone-server";

export async function GET() {
  try {
    const current = await requireUser();
    const mode = getPhoneVerificationMode();
    const mockHint = mode === "mock" ? getPhoneMockHint() : null;

    return NextResponse.json({
      success: true,
      data: {
        mode,
        mockHint,
        phone: current.phone,
        phoneVerified: current.phoneVerified,
        phonePromptSkipped: current.phonePromptSkipped,
      },
    });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    console.error("[Phone Status API] GET Error:", error);
    return NextResponse.json(
      { success: false, error: "Internal server error" },
      { status: 500 }
    );
  }
}
