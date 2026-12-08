import { Prisma, PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";
import { writeAudit } from "@/lib/audit/audit";
import { getActiveTrace, withSpan, type GrievanceTraceContext } from "@/lib/observability/langfuse";
import { sendWebhookTool, type SendWebhookResult } from "./send_webhook";

type ToolTx = Prisma.TransactionClient | PrismaClient;

export type EscalationLevel =
  | "SUPERVISOR"
  | "DEPARTMENT_HEAD"
  | "DISTRICT_COMMISSIONER";

export interface PrefetchedEscalationReport {
  id: string;
  trackingRef: string;
  clusterId: string | null;
  categoryId: string | null;
  category: string;
  subcategory: string | null;
  departmentId: string | null;
  locationText: string | null;
  severity: number;
  policyDecision: string | null;
  policyReason: string | null;
  identityHidden: boolean;
}

export interface RaiseEscalationInput {
  reportId: string;
  reason: string;
  level?: EscalationLevel;
  severity?: number;
  prefetchedReport?: PrefetchedEscalationReport;
  prefetchedDepartment?: {
    department_id: string;
    mock_webhook_id: string | null;
    is_real_contact?: boolean;
  } | null;
  prefetchedIdentity?: { name: string | null; phone: string | null; email: string | null } | null;
  actor?: "AI_SYSTEM" | "HUMAN_OFFICER";
  userId?: string | null;
  model?: string | null;
  confidence?: number | null;
  trace?: GrievanceTraceContext | null;
  tx?: ToolTx;
}

export interface RaiseEscalationResult {
  escalationId: string;
  reportId: string;
  trackingRef: string;
  level: EscalationLevel;
  departmentId: string | null;
  mockWebhookId: string | null;
  auditId: string;
  webhook: SendWebhookResult;
}

async function runRaiseEscalation(
  db: ToolTx,
  input: RaiseEscalationInput
): Promise<RaiseEscalationResult> {
  const actor = input.actor ?? "AI_SYSTEM";

  const report =
    input.prefetchedReport ??
    (await db.report.findUnique({
      where: { id: input.reportId },
      select: {
        id: true,
        trackingRef: true,
        clusterId: true,
        categoryId: true,
        category: true,
        subcategory: true,
        departmentId: true,
        locationText: true,
        severity: true,
        policyDecision: true,
        policyReason: true,
        identityHidden: true,
      },
    }));

  if (!report) {
    throw new Error(`Report not found for escalation: ${input.reportId}`);
  }

  const department =
    input.prefetchedDepartment !== undefined
      ? input.prefetchedDepartment
      : report.departmentId
        ? await db.department.findUnique({
            where: { department_id: report.departmentId },
            select: { department_id: true, mock_webhook_id: true, is_real_contact: true },
          })
        : null;

  const effectiveSeverity = input.severity ?? report.severity;
  const level: EscalationLevel =
    input.level ??
    (effectiveSeverity >= 5
      ? "DISTRICT_COMMISSIONER"
      : effectiveSeverity >= 4
        ? "DEPARTMENT_HEAD"
        : "SUPERVISOR");

  const escalation = await db.escalation.create({
    data: {
      reportId: report.id,
      trackingRef: report.trackingRef,
      reason: input.reason,
      severity: effectiveSeverity,
      level,
      departmentId: report.departmentId,
      mockWebhookId: department?.mock_webhook_id ?? null,
      actor,
      userId: actor === "HUMAN_OFFICER" ? (input.userId ?? "OFFICER") : null,
      status: "OPEN",
    },
  });

  await db.report.update({
    where: { id: report.id },
    data: { escalationFlag: true },
  });

  if (report.clusterId) {
    await db.incident.update({
      where: { id: report.clusterId },
      data: { hasEscalation: true },
    });
  }

  const audit = await writeAudit(
    {
      actor,
      userId: actor === "HUMAN_OFFICER" ? (input.userId ?? "OFFICER") : null,
      model: actor === "AI_SYSTEM" ? (input.model ?? "action-escalation-tool") : null,
      confidence: actor === "AI_SYSTEM" ? (input.confidence ?? null) : null,
      action: "TOOL_RAISE_ESCALATION",
      grievanceId: report.id,
      reasoning: `Raised ${level} escalation (${escalation.id}) for ${report.trackingRef}: ${input.reason}`,
      metadata: {
        escalationId: escalation.id,
        trackingRef: report.trackingRef,
        level,
        severity: effectiveSeverity,
        departmentId: report.departmentId,
        mockWebhookId: department?.mock_webhook_id ?? null,
      },
    },
    db
  );

  const webhook = await sendWebhookTool({
    reportId: report.id,
    trackingRef: report.trackingRef,
    departmentId: report.departmentId,
    mockWebhookId: department?.mock_webhook_id ?? null,
    isRealContact: department?.is_real_contact,
    prefetchedIdentity: input.prefetchedIdentity,
    eventType: "ESCALATION_TRIGGERED",
    categoryId: report.categoryId,
    category: report.category,
    subcategory: report.subcategory,
    locationText: report.locationText,
    severity: effectiveSeverity,
    policyDecision: report.policyDecision,
    policyReason: report.policyReason,
    identityHidden: report.identityHidden,
    extra: {
      escalationId: escalation.id,
      escalationLevel: level,
      escalationReason: input.reason,
    },
    actor,
    userId: input.userId,
    model: input.model,
    confidence: input.confidence,
    trace: input.trace,
    tx: db,
  });

  return {
    escalationId: escalation.id,
    reportId: report.id,
    trackingRef: report.trackingRef,
    level,
    departmentId: report.departmentId,
    mockWebhookId: department?.mock_webhook_id ?? null,
    auditId: audit.id,
    webhook,
  };
}

/**
 * Tool: raise_escalation
 * Creates an Escalation record, flags Report & Incident, writes AuditLog,
 * and fires the ESCALATION_TRIGGERED mock webhook inside a Langfuse span.
 */
export async function raiseEscalationTool(
  input: RaiseEscalationInput
): Promise<RaiseEscalationResult> {
  const trace = input.trace ?? getActiveTrace();

  return withSpan(
    trace,
    "tool:raise_escalation",
    async () => {
      if (input.tx) {
        return runRaiseEscalation(input.tx, input);
      }
      return prisma.$transaction(
        (tx: Prisma.TransactionClient) => runRaiseEscalation(tx, input),
        { timeout: 20000, maxWait: 10000 }
      );
    },
    {
      reportId: input.reportId,
      level: input.level ?? "AUTO",
      severity: input.severity ?? null,
    }
  );
}
