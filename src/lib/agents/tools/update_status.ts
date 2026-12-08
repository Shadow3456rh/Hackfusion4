import { Prisma, PrismaClient } from "@prisma/client";
import { getActiveTrace, withSpan, type GrievanceTraceContext } from "@/lib/observability/langfuse";
import { transitionStatus, type TransitionableReport } from "@/lib/grievances/status-transition";
import { sendWebhookTool, type SendWebhookResult } from "./send_webhook";

type ToolTx = Prisma.TransactionClient | PrismaClient;

export interface UpdateStatusToolInput {
  reportId: string;
  newStatus: string;
  actor: "AI_SYSTEM" | "HUMAN_OFFICER";
  userId?: string | null;
  model?: string | null;
  confidence?: number | null;
  reasoning?: string;
  note?: string | null;
  assigneeId?: string | null;
  departmentId?: string | null;
  needsManualReview?: boolean;
  policyReason?: string | null;
  prefetchedReport?: TransitionableReport;
  skipIncidentUpdate?: boolean;
  fireWebhookOnTerminal?: boolean;
  trace?: GrievanceTraceContext | null;
  tx?: ToolTx;
}

export interface UpdateStatusToolResult {
  transition: Awaited<ReturnType<typeof transitionStatus>>;
  webhook: SendWebhookResult | null;
}

const WEBHOOK_STATUS_EVENTS: Record<string, string> = {
  ROUTED: "WORK_ORDER_ROUTED",
  RESOLVED: "WORK_ORDER_RESOLVED",
  CLOSED: "WORK_ORDER_RESOLVED",
};

/**
 * Tool: update_status
 * Executes status transition strictly through transitionStatus (enforcing sensitive non-auto-close
 * and atomic AuditLog + StatusUpdate), wrapped in a Langfuse span, and fires a work-order webhook
 * on resolved/closed transitions.
 */
export async function updateStatusTool(
  input: UpdateStatusToolInput
): Promise<UpdateStatusToolResult> {
  const trace = input.trace ?? getActiveTrace();

  return withSpan(
    trace,
    "tool:update_status",
    async () => {
      const transition = await transitionStatus(input.reportId, input.newStatus, input.actor, {
        tx: input.tx,
        userId: input.userId,
        model: input.model,
        confidence: input.confidence,
        reasoning: input.reasoning,
        note: input.note,
        assigneeId: input.assigneeId,
        departmentId: input.departmentId,
        needsManualReview: input.needsManualReview,
        policyReason: input.policyReason,
        prefetchedReport: input.prefetchedReport,
        skipIncidentUpdate: input.skipIncidentUpdate,
      });

      const newStatus = transition.report.status;
      const eventType = WEBHOOK_STATUS_EVENTS[newStatus];
      let webhook: SendWebhookResult | null = null;

      if (eventType && input.fireWebhookOnTerminal !== false) {
        const report = transition.report;
        webhook = await sendWebhookTool({
          reportId: report.id,
          trackingRef: report.trackingRef,
          departmentId: report.departmentId,
          eventType,
          categoryId: report.categoryId,
          category: report.category,
          subcategory: report.subcategory,
          locationText: report.locationText,
          severity: report.severity,
          policyDecision: report.policyDecision,
          policyReason: report.policyReason,
          identityHidden: report.identityHidden,
          extra: {
            newStatus,
          },
          actor: input.actor,
          userId: input.userId,
          model: input.model,
          confidence: input.confidence,
          trace,
          tx: input.tx,
        });
      }

      return { transition, webhook };
    },
    {
      reportId: input.reportId,
      newStatus: input.newStatus,
      actor: input.actor,
    }
  );
}
