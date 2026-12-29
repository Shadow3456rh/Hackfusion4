import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db/prisma";
import { authErrorResponse, requireSuperAdmin } from "@/lib/auth/session";
import {
  advanceClockMs,
  getClockOffsetMs,
  getEffectiveNow,
  resetClock,
  setClockOffsetMs,
} from "@/lib/clock/sim-clock";
import { runSlaMonitoringSweep } from "@/lib/sla/cron-runner";
import { scheduleAndProcessReminders } from "@/lib/reminders/silent-citizen";
import { emitOverviewChange } from "@/lib/realtime/overview-bus";

const ClockActionSchema = z.object({
  action: z.enum([
    "ADVANCE_1H",
    "ADVANCE_24H",
    "ADVANCE_CUSTOM",
    "JUMP_NEXT_DEADLINE",
    "RESET",
  ]),
  hours: z.number().min(0.1).max(24 * 90).optional(),
  runSweep: z.boolean().optional().default(false),
});

function isLocalDemoAllowed(): boolean {
  return process.env.NODE_ENV !== "production" || process.env.ENABLE_LOCAL_DEMO_MODE === "true";
}

export async function GET() {
  try {
    await requireSuperAdmin();
    const [offsetMs, effectiveNow] = await Promise.all([
      getClockOffsetMs(true),
      getEffectiveNow(true),
    ]);
    return NextResponse.json({
      success: true,
      data: {
        offsetMs,
        offsetHours: Math.round((offsetMs / 3_600_000) * 100) / 100,
        effectiveNow: effectiveNow.toISOString(),
        simulated: offsetMs !== 0,
        localDemoAllowed: isLocalDemoAllowed(),
      },
    });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    return NextResponse.json({ success: false, error: "Failed to read clock" }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const admin = await requireSuperAdmin();
    if (!isLocalDemoAllowed()) {
      return NextResponse.json(
        { success: false, error: "Simulated clock controls are restricted to local demo mode." },
        { status: 403 }
      );
    }

    const raw = await request.json().catch(() => null);
    const parsed = ClockActionSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        { success: false, error: parsed.error.errors.map((e) => e.message).join("; ") },
        { status: 400 }
      );
    }

    const actor = { userId: admin.id, email: admin.email };
    let state;

    if (parsed.data.action === "RESET") {
      state = await resetClock(actor);
    } else if (parsed.data.action === "ADVANCE_1H") {
      state = await advanceClockMs(3_600_000, actor);
    } else if (parsed.data.action === "ADVANCE_24H") {
      state = await advanceClockMs(24 * 3_600_000, actor);
    } else if (parsed.data.action === "ADVANCE_CUSTOM") {
      const hrs = parsed.data.hours ?? 1;
      state = await advanceClockMs(Math.round(hrs * 3_600_000), actor);
    } else {
      // JUMP_NEXT_DEADLINE
      const now = await getEffectiveNow(true);
      const nextDue = await prisma.report.findFirst({
        where: {
          status: { notIn: ["RESOLVED", "CLOSED", "REJECTED"] },
          rejectedAt: null,
          slaDueAt: { gt: now },
        },
        orderBy: { slaDueAt: "asc" },
        select: { slaDueAt: true },
      });
      if (!nextDue?.slaDueAt) {
        return NextResponse.json(
          { success: false, error: "No upcoming future deadline found among open reports." },
          { status: 404 }
        );
      }
      const targetOffset = nextDue.slaDueAt.getTime() - Date.now() + 60_000;
      state = await setClockOffsetMs(targetOffset, actor);
    }

    let sweep = null;
    let reminders = null;
    if (parsed.data.runSweep) {
      [sweep, reminders] = await Promise.all([
        runSlaMonitoringSweep(),
        scheduleAndProcessReminders(state.effectiveNow),
      ]);
    }

    emitOverviewChange("CLOCK_CHANGED");

    return NextResponse.json({
      success: true,
      data: {
        offsetMs: state.offsetMs,
        offsetHours: Math.round((state.offsetMs / 3_600_000) * 100) / 100,
        effectiveNow: state.effectiveNow.toISOString(),
        simulated: state.simulated,
        sweep,
        reminders,
      },
    });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    console.error("[Clock POST] Error:", error);
    return NextResponse.json({ success: false, error: "Failed to update simulated clock" }, { status: 500 });
  }
}
