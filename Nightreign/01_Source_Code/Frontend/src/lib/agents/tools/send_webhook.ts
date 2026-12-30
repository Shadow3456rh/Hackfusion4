import { createHash } from "crypto";
import { Prisma, PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";
import { writeAudit } from "@/lib/audit/audit";
import { getActiveTrace, withSpan, type GrievanceTraceContext } from "@/lib/observability/langfuse";
import { buildMaskedWebhookPayload } from "@/lib/privacy/identity";
import { receiveMockWebhook, type MockWebhookReceiveResult } from "@/lib/mock/webhook-receiver";

type ToolTx = Prisma.TransactionClient | PrismaClient;

export type WebhookEventType =
  | "WORK_ORDER_ROUTED"
  | "WORK_ORDER_RESOLVED"
  | "ESCALATION_TRIGGERED"
  | string;

export interface SendWebhookInput {
  reportId: string;
  trackingRef: string;
  departmentId: string | null;
  mockWebhookId?: string | null;
  isRealContact?: boolean;
  prefetchedIdentity?: { name: string | null; phone: string | null; email: string | null } | null;
  eventType: WebhookEventType;
  categoryId?: string | null;
  category: string;
  subcategory?: string | null;
  locationText?: string | null;
  severity: number;
  policyDecision?: string | null;
  policyReason?: string | null;
  identityHidden: boolean;
  extra?: Record<string, unknown>;
  actor?: "AI_SYSTEM" | "HUMAN_OFFICER";
  userId?: string | null;
  model?: string | null;
  confidence?: number | null;
  trace?: GrievanceTraceContext | null;
  tx?: ToolTx;
}

export interface SendWebhookResult {
  id: string;
  webhookEventId: string;
  mockWebhookId: string;
  eventType: string;
  status: "DELIVERED" | "FAILED";
  httpStatus: number;
  identityMasked: boolean;
  isRealContact: boolean;
  requestPayload: Record<string, unknown>;
  responsePayload: MockWebhookReceiveResult;
  auditId: string;
}

const ALLOWED_LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1"]);

function resolveInternalLoopbackWebhookUrl(mockWebhookId: string): string | null {
  const configured =
    process.env.INTERNAL_APP_URL?.trim() ||
    process.env.NEXT_PUBLIC_APP_URL?.trim() ||
    "";
  if (!configured) return null;
  try {
    const parsed = new URL(configured);
    if (
      (parsed.protocol === "http:" || parsed.protocol === "https:") &&
      ALLOWED_LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase())
    ) {
      return `${parsed.origin}/api/mock/webhook/${encodeURIComponent(mockWebhookId)}`;
    }
  } catch {
    return null;
  }
  return null;
}

async function dispatchToInternalMockReceiver(params: {
  mockWebhookId: string;
  eventType: string;
  reportId: string;
  departmentId: string | null;
  isRealContact: boolean;
  payload: Record<string, unknown>;
}): Promise<MockWebhookReceiveResult> {
  if (params.isRealContact) {
    return receiveMockWebhook(params);
  }

  const loopbackUrl = resolveInternalLoopbackWebhookUrl(params.mockWebhookId);
  if (loopbackUrl) {
    try {
      const res = await fetch(loopbackUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          eventType: params.eventType,
          reportId: params.reportId,
          departmentId: params.departmentId,
          isRealContact: params.isRealContact,
          payload: params.payload,
        }),
        signal: AbortSignal.timeout(2500),
      });
      const json = (await res.json().catch(() => null)) as MockWebhookReceiveResult | null;
      if (json && typeof json.accepted === "boolean") {
        return json;
      }
    } catch {
      // Loopback server may not be listening (e.g. CLI/test run); fall back to in-process internal mock receiver.
    }
  }

  return receiveMockWebhook(params);
}

async function runSendWebhook(
  db: ToolTx,
  input: SendWebhookInput,
  insideTransaction = false
): Promise<SendWebhookResult> {
  const actor = input.actor ?? "AI_SYSTEM";

  const hasPrefetchedDepartment =
    !input.departmentId ||
    (input.mockWebhookId !== undefined && input.isRealContact !== undefined);
  const hasPrefetchedIdentity =
    input.identityHidden || input.prefetchedIdentity !== undefined;

  const [department, rawIdentity] = await Promise.all([
    hasPrefetchedDepartment
      ? Promise.resolve(null)
      : db.department.findUnique({ where: { department_id: input.departmentId! } }),
    hasPrefetchedIdentity
      ? Promise.resolve(input.identityHidden ? null : (input.prefetchedIdentity ?? null))
      : db.citizenIdentity.findUnique({ where: { reportId: input.reportId } }),
  ]);

  const resolvedWebhookId =
    input.mockWebhookId?.trim() || department?.mock_webhook_id || "MOCK-DEPT-DEFAULT";
  const isRealContact =
    input.isRealContact !== undefined
      ? Boolean(input.isRealContact)
      : Boolean(department?.is_real_contact);

  const basePayload = buildMaskedWebhookPayload({
    trackingRef: input.trackingRef,
    reportId: input.reportId,
    categoryId: input.categoryId ?? null,
    category: input.category,
    subcategory: input.subcategory ?? null,
    departmentId: input.departmentId ?? "UNASSIGNED",
    locationText: input.locationText ?? null,
    severity: input.severity,
    policyDecision: input.policyDecision ?? null,
    policyReason: input.policyReason ?? null,
    identityHidden: input.identityHidden,
    citizenIdentity: rawIdentity,
  });

  const payloadHash = createHash("sha256")
    .update(`${input.reportId}:${input.eventType}:${resolvedWebhookId}`)
    .digest("hex")
    .slice(0, 12);

  const requestPayload: Record<string, unknown> = {
    ...basePayload,
    eventType: input.eventType,
    mockWebhookId: resolvedWebhookId,
    targetEndpoint: `/api/mock/webhook/${resolvedWebhookId}`,
    payloadDigest: payloadHash,
    ...(input.extra ?? {}),
  };

  // Never block an open Prisma interactive transaction on a loopback HTTP fetch.
  const receiverResponse = insideTransaction
    ? receiveMockWebhook({
        mockWebhookId: resolvedWebhookId,
        eventType: input.eventType,
        reportId: input.reportId,
        departmentId: input.departmentId,
        isRealContact,
        payload: requestPayload,
      })
    : await dispatchToInternalMockReceiver({
        mockWebhookId: resolvedWebhookId,
        eventType: input.eventType,
        reportId: input.reportId,
        departmentId: input.departmentId,
        isRealContact,
        payload: requestPayload,
      });

  const status: "DELIVERED" | "FAILED" = receiverResponse.accepted
    ? "DELIVERED"
    : "FAILED";

  const webhookEvent = await db.webhookEvent.create({
    data: {
      reportId: input.reportId,
      departmentId: input.departmentId,
      mockWebhookId: resolvedWebhookId,
      eventType: input.eventType,
      requestPayload: JSON.stringify(requestPayload),
      responsePayload: JSON.stringify(receiverResponse),
      status,
      httpStatus: receiverResponse.httpStatus,
      isRealContact,
    },
  });

  const audit = await writeAudit(
    {
      actor,
      userId: actor === "HUMAN_OFFICER" ? (input.userId ?? "OFFICER") : null,
      model: actor === "AI_SYSTEM" ? (input.model ?? "action-webhook-tool") : null,
      confidence: actor === "AI_SYSTEM" ? (input.confidence ?? null) : null,
      action: "TOOL_SEND_WEBHOOK",
      grievanceId: input.reportId,
      reasoning: `Dispatched ${input.eventType} to internal mock webhook '${resolvedWebhookId}' -> ${status} (HTTP ${receiverResponse.httpStatus}); identityMasked=${input.identityHidden}, isRealContact=${isRealContact}.`,
      metadata: {
        webhookEventId: webhookEvent.id,
        mockWebhookId: resolvedWebhookId,
        eventType: input.eventType,
        status,
        httpStatus: receiverResponse.httpStatus,
        identityMasked: input.identityHidden,
        isRealContact,
      },
    },
    db
  );

  return {
    id: webhookEvent.id,
    webhookEventId: webhookEvent.id,
    mockWebhookId: resolvedWebhookId,
    eventType: input.eventType,
    status,
    httpStatus: receiverResponse.httpStatus,
    identityMasked: input.identityHidden,
    isRealContact,
    requestPayload,
    responsePayload: receiverResponse,
    auditId: audit.id,
  };
}

/**
 * Tool: send_webhook
 * Dispatches work-order or escalation events ONLY to the internal mock receiver
 * (/api/mock/webhook/[mock_webhook_id]), masks identity_hiding payloads, stores WebhookEvent,
 * and logs AuditLog + Langfuse span.
 */
export async function sendWebhookTool(
  input: SendWebhookInput
): Promise<SendWebhookResult> {
  const trace = input.trace ?? getActiveTrace();

  return withSpan(
    trace,
    "tool:send_webhook",
    async () => {
      if (input.tx) {
        return runSendWebhook(input.tx, input, true);
      }
      return prisma.$transaction(
        (tx: Prisma.TransactionClient) => runSendWebhook(tx, input, true),
        { timeout: 30000, maxWait: 10000 }
      );
    },
    {
      reportId: input.reportId,
      eventType: input.eventType,
      departmentId: input.departmentId,
      identityHidden: input.identityHidden,
    }
  );
}
