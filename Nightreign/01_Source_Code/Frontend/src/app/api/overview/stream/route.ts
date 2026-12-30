import { NextRequest } from "next/server";
import { prisma } from "@/lib/db/prisma";
import { authErrorResponse, requireAdmin } from "@/lib/auth/session";
import { isSuperAdminRole } from "@/lib/auth/roles";
import {
  getLatestOverviewEventId,
  subscribeOverviewChanges,
} from "@/lib/realtime/overview-bus";

export const dynamic = "force-dynamic";

async function computeOverviewSnapshot(includeSlaConsole: boolean) {
  const [
    totalReports,
    openReports,
    resolvedReports,
    rejectedReports,
    pendingReview,
    workOrdersOpen,
    latestReport,
    latestWorkOrder,
  ] = await Promise.all([
    prisma.report.count(),
    prisma.report.count({
      where: {
        status: { notIn: ["RESOLVED", "CLOSED", "REJECTED"] },
        rejectedAt: null,
      },
    }),
    prisma.report.count({
      where: { status: { in: ["RESOLVED", "CLOSED"] }, rejectedAt: null },
    }),
    prisma.report.count({
      where: {
        OR: [
          { rejectedAt: { not: null } },
          { policyReason: "OFFICER_REJECTED" },
          { status: "REJECTED" },
        ],
      },
    }),
    prisma.report.count({
      where: { needsManualReview: true, rejectedAt: null },
    }),
    prisma.workOrder.count({
      where: { status: { notIn: ["COMPLETED"] } },
    }),
    prisma.report.findFirst({
      orderBy: { updatedAt: "desc" },
      select: { updatedAt: true },
    }),
    prisma.workOrder.findFirst({
      orderBy: { updatedAt: "desc" },
      select: { updatedAt: true },
    }),
  ]);

  const base = {
    totalReports,
    openReports,
    resolvedReports,
    rejectedReports,
    pendingReview,
    workOrdersOpen,
    lastUpdatedAt: latestReport?.updatedAt?.toISOString() ?? null,
    lastWorkOrderUpdatedAt: latestWorkOrder?.updatedAt?.toISOString() ?? null,
    latestEventId: getLatestOverviewEventId(),
  };

  // Strictly omit SLA console / escalation analytics for non-Super-Admin users
  if (!includeSlaConsole) {
    return base;
  }

  const [openEscalations, humanInterventionCount] = await Promise.all([
    prisma.escalation.count({ where: { status: "OPEN" } }),
    prisma.report.count({ where: { humanInterventionRequired: true } }),
  ]);

  return {
    ...base,
    openEscalations,
    humanInterventionCount,
  };
}

export async function GET(request: NextRequest) {
  try {
    const user = await requireAdmin();
    const includeSlaConsole = isSuperAdminRole(user.role);
    const encoder = new TextEncoder();

    const stream = new ReadableStream({
      async start(controller) {
        let closed = false;
        let lastEventId = -1;
        let lastChecksum = "";

        const send = (event: string, data: unknown) => {
          if (closed) return;
          try {
            controller.enqueue(
              encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
            );
          } catch {
            closed = true;
          }
        };

        const pushSnapshot = async (reason: string, eventId: number) => {
          try {
            const snap = await computeOverviewSnapshot(includeSlaConsole);
            const checksum = JSON.stringify({ ...snap, latestEventId: 0 });
            if (reason === "poll" && checksum === lastChecksum) return;
            lastChecksum = checksum;
            send("snapshot", { reason, eventId, ...snap });
          } catch {
            // Transient DB error; next event or heartbeat will recover
          }
        };

        // Initial snapshot
        await pushSnapshot("init", getLatestOverviewEventId());

        // Real-time in-process committed change events (deduplicated by eventId)
        const unsubscribe = subscribeOverviewChanges((evt) => {
          if (evt.eventId <= lastEventId) return;
          lastEventId = evt.eventId;
          void pushSnapshot(evt.type, evt.eventId);
        });

        // 15s fallback DB poll catches direct DB edits & cross-instance changes
        const pollTimer = setInterval(() => {
          void pushSnapshot("poll", getLatestOverviewEventId());
        }, 15_000);

        // Keep-alive ping
        const pingTimer = setInterval(() => {
          if (!closed) {
            try {
              controller.enqueue(encoder.encode(": ping\n\n"));
            } catch {
              closed = true;
            }
          }
        }, 20_000);

        const cleanup = () => {
          if (closed) return;
          closed = true;
          unsubscribe();
          clearInterval(pollTimer);
          clearInterval(pingTimer);
          try {
            controller.close();
          } catch {
            // already closed
          }
        };

        request.signal.addEventListener("abort", cleanup);
      },
    });

    return new Response(stream, {
      headers: {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
      },
    });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    return new Response(JSON.stringify({ success: false, error: "Stream error" }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });
  }
}
