import { Prisma, PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";
import { writeAudit } from "@/lib/audit/audit";
import { getActiveTrace, withSpan, type GrievanceTraceContext } from "@/lib/observability/langfuse";
import { buildMaskedNotification, maskFieldValue } from "@/lib/privacy/identity";

type ToolTx = Prisma.TransactionClient | PrismaClient;

export type NotificationChannel = "MOCK_EMAIL" | "MOCK_WHATSAPP";

export interface SendNotificationInput {
  reportId: string;
  trackingRef: string;
  status: string;
  category: string;
  note?: string | null;
  departmentId?: string | null;
  deptIsRealContact?: boolean;
  prefetchedIdentity?: { name: string | null; phone: string | null; email: string | null } | null;
  identityHidden: boolean;
  channels?: NotificationChannel[];
  actor?: "AI_SYSTEM" | "HUMAN_OFFICER";
  userId?: string | null;
  model?: string | null;
  confidence?: number | null;
  trace?: GrievanceTraceContext | null;
  tx?: ToolTx;
}

export interface SendNotificationItem {
  id: string;
  channel: NotificationChannel;
  recipient: string;
  subject: string | null;
  body: string;
  status: string;
  identityMasked: boolean;
  isRealContact: boolean;
}

export interface SendNotificationResult {
  reportId: string;
  notifications: SendNotificationItem[];
  blockedRealContact: boolean;
  auditId: string;
}

function buildSimulatedRecipient(
  channel: NotificationChannel,
  identityHidden: boolean,
  rawIdentity: { name: string | null; phone: string | null; email: string | null } | null,
  trackingRef: string
): string {
  if (identityHidden) {
    return channel === "MOCK_EMAIL"
      ? `protected-citizen+${trackingRef.toLowerCase()}@mock.civitas.local`
      : `whatsapp-protected:${trackingRef}`;
  }

  if (channel === "MOCK_EMAIL") {
    const maskedEmail = maskFieldValue(rawIdentity?.email, "email");
    return maskedEmail
      ? `mock-outbox://${maskedEmail}`
      : `mock-outbox://citizen-${trackingRef.toLowerCase()}@civitas.local`;
  }

  const maskedPhone = maskFieldValue(rawIdentity?.phone, "phone");
  return maskedPhone
    ? `mock-whatsapp://${maskedPhone}`
    : `mock-whatsapp://${trackingRef}`;
}

function renderChannelTemplate(
  channel: NotificationChannel,
  base: { recipient: string; subject: string; body: string; identityMasked: boolean },
  trackingRef: string,
  status: string,
  category: string,
  note?: string | null
): { subject: string | null; body: string } {
  if (channel === "MOCK_EMAIL") {
    return {
      subject: `[Civitas Lens] ${base.subject}`,
      body: `${base.body} Department updates can be tracked using reference ${trackingRef}.`,
    };
  }

  return {
    subject: null,
    body: `[WhatsApp Mock] Hi ${base.recipient}, grievance ${trackingRef} (${category}) status is now ${status}.${note ? ` Note: ${note}` : ""} [Simulated Outbox - Not Sent]`,
  };
}

async function runSendNotification(
  db: ToolTx,
  input: SendNotificationInput
): Promise<SendNotificationResult> {
  const actor = input.actor ?? "AI_SYSTEM";
  const channels: NotificationChannel[] =
    input.channels && input.channels.length > 0
      ? input.channels
      : ["MOCK_EMAIL", "MOCK_WHATSAPP"];

  const hasPrefetchedDepartment =
    !input.departmentId || input.deptIsRealContact !== undefined;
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

  // Respect is_real_contact: if department flags a real contact, we strictly isolate to simulated mock outbox and never attempt external delivery.
  const deptIsReal =
    input.deptIsRealContact !== undefined
      ? Boolean(input.deptIsRealContact)
      : Boolean(department?.is_real_contact);
  const effectiveIsRealContact = false; // Outbox never triggers real external email/WhatsApp providers.

  const baseNotification = buildMaskedNotification({
    trackingRef: input.trackingRef,
    status: input.status,
    category: input.category,
    note: input.note ?? null,
    identityHidden: input.identityHidden,
    citizenIdentity: input.identityHidden ? null : rawIdentity,
  });

  const outboxStatus = deptIsReal ? "QUEUED" : "SIMULATED";
  const sentAt = outboxStatus === "SIMULATED" ? new Date() : null;

  const notificationRows = channels.map((channel) => {
    const recipient = buildSimulatedRecipient(
      channel,
      input.identityHidden,
      rawIdentity,
      input.trackingRef
    );
    const rendered = renderChannelTemplate(
      channel,
      baseNotification,
      input.trackingRef,
      input.status,
      input.category,
      input.note
    );

    return {
      reportId: input.reportId,
      trackingRef: input.trackingRef,
      channel,
      recipient,
      subject: rendered.subject,
      body: rendered.body,
      status: outboxStatus,
      identityMasked: input.identityHidden,
      isRealContact: effectiveIsRealContact,
      sentAt,
    };
  });

  const insertedRows = await db.notification.createManyAndReturn({
    data: notificationRows,
  });

  const createdNotifications: SendNotificationItem[] = insertedRows.map((row) => ({
    id: row.id,
    channel: row.channel as NotificationChannel,
    recipient: row.recipient,
    subject: row.subject,
    body: row.body,
    status: row.status,
    identityMasked: row.identityMasked,
    isRealContact: row.isRealContact,
  }));

  const audit = await writeAudit(
    {
      actor,
      userId: actor === "HUMAN_OFFICER" ? (input.userId ?? "OFFICER") : null,
      model: actor === "AI_SYSTEM" ? (input.model ?? "action-notification-tool") : null,
      confidence: actor === "AI_SYSTEM" ? (input.confidence ?? null) : null,
      action: "TOOL_SEND_NOTIFICATION",
      grievanceId: input.reportId,
      reasoning: `Queued ${createdNotifications.length} simulated outbox notification(s) [${channels.join(", ")}] for ${input.trackingRef} on status=${input.status}; identityMasked=${input.identityHidden}, deptIsRealContact=${deptIsReal}, externalSent=false.`,
      metadata: {
        trackingRef: input.trackingRef,
        status: input.status,
        channels,
        notificationIds: createdNotifications.map((n) => n.id),
        identityMasked: input.identityHidden,
        deptIsRealContact: deptIsReal,
        isRealContact: effectiveIsRealContact,
      },
    },
    db
  );

  return {
    reportId: input.reportId,
    notifications: createdNotifications,
    blockedRealContact: deptIsReal,
    auditId: audit.id,
  };
}

/**
 * Tool: send_notification
 * Writes simulated MOCK_EMAIL and MOCK_WHATSAPP notifications to Notification outbox,
 * masks citizen PII when identityHidden is true, never sends to real addresses/numbers,
 * and logs AuditLog + Langfuse span.
 */
export async function sendNotificationTool(
  input: SendNotificationInput
): Promise<SendNotificationResult> {
  const trace = input.trace ?? getActiveTrace();

  return withSpan(
    trace,
    "tool:send_notification",
    async () => {
      if (input.tx) {
        return runSendNotification(input.tx, input);
      }
      return prisma.$transaction(
        (tx: Prisma.TransactionClient) => runSendNotification(tx, input),
        { timeout: 20000, maxWait: 10000 }
      );
    },
    {
      reportId: input.reportId,
      status: input.status,
      identityHidden: input.identityHidden,
    }
  );
}
