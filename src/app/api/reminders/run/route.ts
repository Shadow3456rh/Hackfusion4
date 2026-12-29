import { NextResponse } from "next/server";
import { authErrorResponse, requireSuperAdmin } from "@/lib/auth/session";
import { scheduleAndProcessReminders } from "@/lib/reminders/silent-citizen";

export async function POST() {
  try {
    await requireSuperAdmin();
    const summary = await scheduleAndProcessReminders();
    return NextResponse.json({ success: true, data: summary });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    console.error("[Reminders Run POST] Error:", error);
    return NextResponse.json({ success: false, error: "Reminder processing failed" }, { status: 500 });
  }
}
