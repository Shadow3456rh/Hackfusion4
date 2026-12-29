import type { Prisma, PrismaClient, Report } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";
import { writeAudit, type AuditActor } from "@/lib/audit/audit";
import {
  buildMaskedNotification,
  type RawIdentityInput,
} from "@/lib/privacy/identity";
import { checkParentCanClose } from "@/lib/workflow/work-orders";
import { computeBreachRisk } from "@/lib/grievances/policy";

export const VALID_GRIEVANCE_STATUSES = [
  "RECEIVED",
  "ACKNOWLEDGED",
  "UNDER_REVIEW",
  "IN_PROGRESS",
  "RESOLVED",
  "REOPENED",
  "CLOSED",
] as const;

export type GrievanceStatus = (typeof VALID_GRIEVANCE_STATUSES)[number];
export type ActorType = AuditActor;

export class StatusTransitionError extends Error {
  public readonly statusCode: number;

  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = "StatusTransitionError";
    this.statusCode = statusCode;
  }
}

export function validateStatusTransition(input: {
  actor: ActorType;
  targetStatus: string;
  categorySensitive: boolean;
}): GrievanceStatus {
  const normalized = input.targetStatus.trim().toUpperCase();

  // Rule 3: No automated rejection branch
  if (normalized === "REJECTED" || normalized === "REJECT") {
    throw new StatusTransitionError(
      "Grievances cannot be automatically rejected. Route to HUMAN_REVIEW / UNDER_REVIEW instead.",
      400
    );
  }

  if (
    !(VALID_GRIEVANCE_STATUSES as readonly string[]).includes(normalized)
  ) {
    throw new StatusTransitionError(
      `Invalid status "${input.targetStatus}". Allowed: ${VALID_GRIEVANCE_STATUSES.join(", ")}`,
      400
    );
  }

  // Rule 2: SENSITIVE CASES NEVER AUTO-CLOSE
  if (
    input.actor === "AI_SYSTEM" &&
    input.categorySensitive &&
    (normalized === "RESOLVED" || normalized === "CLOSED")
  ) {
    throw new StatusTransitionError(
      "Policy violation: AI_SYSTEM cannot set RESOLVED or CLOSED on a report whose category has sensitive=true.",
      403
    );
  }

  return normalized as GrievanceStatus;
}

export interface TransitionStatusOptions {
  tx?: Prisma.TransactionClient | PrismaClient;
  userId?: string | null;
  model?: string | null;
  confidence?: number | null;
  reasoning?: string;
  note?: string | null;
  assigneeId?: string | null;
  departmentId?: string | null;
  needsManualReview?: boolean;
  policyReason?: string | null;
  skipIncidentUpdate?: boolean;
  prefetchedReport?: TransitionableReport;
}

export type TransitionableReport = Pick<
  Report,
  | "id"
  | "trackingRef"
  | "category"
  | "categoryId"
  | "departmentId"
  | "assigneeId"
  | "status"
  | "slaDueAt"
  | "breachRiskScore"
  | "disputeCount"
  | "needsManualReview"
  | "identityHidden"
  | "clusterId"
> & {
  categoryMaster?: { sensitive: boolean } | null;
  citizenIdentity?: RawIdentityInput | null;
};

/**
 * Single enforced status-transition gate for all API routes, agents, and scripts.
 * Throws StatusTransitionError if actor is AI_SYSTEM, category is sensitive, and
 * newStatus is RESOLVED or CLOSED. Writes AuditLog + StatusUpdate + Notification atomically.
 */
export async function transitionStatus(
  reportInput: TransitionableReport | string,
  newStatus: string,
  actor: ActorType,
  options: TransitionStatusOptions = {}
) {
  const runInsideTx = async (tx: Prisma.TransactionClient) => {
    const reportId =
      typeof reportInput === "string" ? reportInput : reportInput.id;

    const loaded =
      options.prefetchedReport ??
      (await tx.report.findFirst({
        where: {
          OR: [{ id: reportId }, { trackingRef: reportId }],
        },
        include: {
          categoryMaster: true,
          citizenIdentity: true,
        },
      }));

    if (!loaded) {
      throw new StatusTransitionError("Grievance report not found", 404);
    }

    let categorySensitive = loaded.categoryMaster?.sensitive ?? false;
    if (!loaded.categoryMaster && loaded.categoryId) {
      const cat = await tx.category.findUnique({
        where: { category_id: loaded.categoryId },
      });
      categorySensitive = cat?.sensitive ?? false;
    }

    const validatedStatus = validateStatusTransition({
      actor,
      targetStatus: newStatus,
      categorySensitive,
    });

    // Extension 03: Block premature parent closure while required WorkOrders are incomplete
    if (validatedStatus === "RESOLVED" || validatedStatus === "CLOSED") {
      const blockReason = await checkParentCanClose(loaded.id);
      if (blockReason) {
        throw new StatusTransitionError(blockReason, 409);
      }
    }

    const nextDepartmentId =
      options.departmentId !== undefined
        ? options.departmentId
        : loaded.departmentId;
    const nextAssigneeId =
      options.assigneeId !== undefined
        ? options.assigneeId
        : loaded.assigneeId;

    const isReopened =
      validatedStatus === "REOPENED" && loaded.status !== "REOPENED";
    const nextNeedsManualReview =
      options.needsManualReview !== undefined
        ? options.needsManualReview
        : isReopened
          ? true
          : loaded.needsManualReview;

    const updatedReport = await tx.report.update({
      where: { id: loaded.id },
      data: {
        status: validatedStatus,
        departmentId: nextDepartmentId,
        assigneeId: nextAssigneeId,
        needsManualReview: nextNeedsManualReview,
        ...(options.policyReason !== undefined
          ? { policyReason: options.policyReason }
          : {}),
        breachRisk: computeBreachRisk(loaded.slaDueAt, validatedStatus),
        breachRiskScore:
          validatedStatus === "RESOLVED" || validatedStatus === "CLOSED"
            ? 0
            : isReopened
              ? Math.max(0.65, loaded.breachRiskScore ?? 0)
              : loaded.breachRiskScore,
        disputeCount: isReopened
          ? loaded.disputeCount + 1
          : loaded.disputeCount,
      },
    });

    if (loaded.clusterId && !options.skipIncidentUpdate) {
      await tx.incident.update({
        where: { id: loaded.clusterId },
        data: { status: validatedStatus },
      });
    }

    await tx.statusUpdate.create({
      data: {
        reportId: loaded.id,
        status: validatedStatus,
        actor,
        note: options.note || `Status updated to ${validatedStatus}`,
      },
    });

    const auditLog = await writeAudit(
      {
        actor,
        userId: actor === "HUMAN_OFFICER" ? options.userId ?? null : null,
        model: actor === "AI_SYSTEM" ? options.model ?? null : null,
        confidence: options.confidence ?? null,
        reasoning:
          options.reasoning ||
          options.note ||
          `Status transitioned from ${loaded.status} to ${validatedStatus}`,
        action: `STATUS_${validatedStatus}`,
        grievanceId: loaded.id,
        metadata: {
          previousStatus: loaded.status,
          nextStatus: validatedStatus,
          departmentId: nextDepartmentId,
          assigneeId: nextAssigneeId,
        },
      },
      tx
    );

    const notif = buildMaskedNotification({
      trackingRef: loaded.trackingRef,
      status: validatedStatus,
      category: loaded.category,
      note: options.note,
      identityHidden: loaded.identityHidden,
      citizenIdentity: loaded.citizenIdentity,
    });

    const notification = await tx.notification.create({
      data: {
        reportId: loaded.id,
        trackingRef: loaded.trackingRef,
        channel: "MOCK_EMAIL",
        recipient: notif.recipient,
        subject: notif.subject,
        body: notif.body,
        status: "SIMULATED",
        identityMasked: notif.identityMasked,
        isRealContact: false,
        sentAt: new Date(),
      },
    });

    return { report: updatedReport, auditLog, notification };
  };

  if (options.tx && options.tx !== prisma) {
    return runInsideTx(options.tx as Prisma.TransactionClient);
  }

  return prisma.$transaction(runInsideTx, { timeout: 45000, maxWait: 15000 });
}

export interface TransitionParams {
  reportIdOrRef: string;
  targetStatus?: string;
  actor: ActorType;
  userId?: string | null;
  model?: string | null;
  confidence?: number | null;
  reasoning: string;
  note?: string | null;
  assigneeId?: string | null;
  departmentId?: string | null;
}

/**
 * Updates grievance status (via transitionStatus) or assignment-only fields atomically.
 */
export async function transitionGrievance(params: TransitionParams) {
  if (params.targetStatus) {
    return transitionStatus(params.reportIdOrRef, params.targetStatus, params.actor, {
      userId: params.userId,
      model: params.model,
      confidence: params.confidence,
      reasoning: params.reasoning,
      note: params.note,
      assigneeId: params.assigneeId,
      departmentId: params.departmentId,
    });
  }

  return prisma.$transaction(
    async (tx) => {
    const report = await tx.report.findFirst({
      where: {
        OR: [
          { id: params.reportIdOrRef },
          { trackingRef: params.reportIdOrRef },
        ],
      },
      include: { citizenIdentity: true },
    });

    if (!report) {
      throw new StatusTransitionError("Grievance report not found", 404);
    }

    const nextDepartmentId =
      params.departmentId !== undefined
        ? params.departmentId
        : report.departmentId;
    const nextAssigneeId =
      params.assigneeId !== undefined ? params.assigneeId : report.assigneeId;

    const updatedReport = await tx.report.update({
      where: { id: report.id },
      data: {
        departmentId: nextDepartmentId,
        assigneeId: nextAssigneeId,
      },
    });

    const auditLog = await writeAudit(
      {
        actor: params.actor,
        userId: params.actor === "HUMAN_OFFICER" ? params.userId ?? null : null,
        model: params.actor === "AI_SYSTEM" ? params.model ?? null : null,
        confidence: params.confidence ?? null,
        reasoning: params.reasoning,
        action: "ASSIGNMENT_UPDATED",
        grievanceId: report.id,
        metadata: {
          departmentId: nextDepartmentId,
          assigneeId: nextAssigneeId,
        },
      },
      tx
    );

    const notif = buildMaskedNotification({
      trackingRef: report.trackingRef,
      status: report.status,
      category: report.category,
      note: params.note,
      identityHidden: report.identityHidden,
      citizenIdentity: report.citizenIdentity,
    });

    const notification = await tx.notification.create({
      data: {
        reportId: report.id,
        trackingRef: report.trackingRef,
        channel: "MOCK_EMAIL",
        recipient: notif.recipient,
        subject: notif.subject,
        body: notif.body,
        status: "SIMULATED",
        identityMasked: notif.identityMasked,
        isRealContact: false,
        sentAt: new Date(),
      },
    });

    return { report: updatedReport, auditLog, notification };
  },
  { timeout: 20000, maxWait: 10000 }
  );
}
