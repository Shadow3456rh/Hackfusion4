import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db/prisma";
import { scrubIdentityTextsAsync } from "@/lib/privacy/identity";
import { authErrorResponse, requireRole } from "@/lib/auth/session";

function safeParseJson(raw: string | null): unknown {
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

export async function GET(request: NextRequest) {
  try {
    await requireRole("admin");
    const limitParam = Number(request.nextUrl.searchParams.get("limit") || 100);
    const limit = Number.isFinite(limitParam)
      ? Math.min(Math.max(limitParam, 1), 250)
      : 100;

    const [notifications, webhookEvents, escalations] = await Promise.all([
      prisma.notification.findMany({
        orderBy: { createdAt: "desc" },
        take: limit,
        include: {
          report: {
            select: {
              id: true,
              trackingRef: true,
              category: true,
              categoryId: true,
              departmentId: true,
              status: true,
              identityHidden: true,
              citizenIdentity: true,
            },
          },
        },
      }),
      prisma.webhookEvent.findMany({
        orderBy: { createdAt: "desc" },
        take: limit,
        include: {
          report: {
            select: {
              id: true,
              trackingRef: true,
              category: true,
              categoryId: true,
              identityHidden: true,
            },
          },
        },
      }),
      prisma.escalation.findMany({
        orderBy: { createdAt: "desc" },
        take: limit,
        include: {
          report: {
            select: {
              id: true,
              trackingRef: true,
              category: true,
              categoryId: true,
              status: true,
              identityHidden: true,
            },
          },
        },
      }),
    ]);

    const serializedNotifications = await Promise.all(
      notifications.map(async (n) => {
        const hidden = Boolean(n.identityMasked || n.report?.identityHidden);
        const rawIdentity = n.report?.citizenIdentity ?? null;
        let subject: string | null = n.subject;
        let body: string | null = n.body;
        if (hidden) {
          [subject, body] = await scrubIdentityTextsAsync(
            [n.subject, n.body],
            rawIdentity
          );
        }
        return {
          id: n.id,
          reportId: n.reportId,
          trackingRef: n.trackingRef,
          channel: n.channel,
          recipient: hidden
            ? `protected-citizen+${n.trackingRef.toLowerCase()}@mock.civitas.local`
            : n.recipient,
          subject,
          body,
          status: n.status,
          identityMasked: hidden,
          isRealContact: n.isRealContact,
          createdAt: n.createdAt,
          sentAt: n.sentAt,
          category: n.report?.category ?? null,
          departmentId: n.report?.departmentId ?? null,
          reportStatus: n.report?.status ?? null,
        };
      })
    );

    const serializedWebhooks = webhookEvents.map((w) => ({
      id: w.id,
      reportId: w.reportId,
      trackingRef: w.report?.trackingRef ?? null,
      category: w.report?.category ?? null,
      departmentId: w.departmentId,
      mockWebhookId: w.mockWebhookId,
      eventType: w.eventType,
      status: w.status,
      httpStatus: w.httpStatus,
      isRealContact: w.isRealContact,
      identityHidden: Boolean(w.report?.identityHidden),
      requestPayload: safeParseJson(w.requestPayload),
      responsePayload: safeParseJson(w.responsePayload),
      createdAt: w.createdAt,
    }));

    return NextResponse.json({
      success: true,
      counts: {
        notifications: serializedNotifications.length,
        webhookEvents: serializedWebhooks.length,
        escalations: escalations.length,
      },
      notifications: serializedNotifications,
      webhookEvents: serializedWebhooks,
      escalations,
    });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    console.error("[Outbox API] GET Error:", error);
    return NextResponse.json(
      { success: false, error: "Failed to load outbox events" },
      { status: 500 }
    );
  }
}
