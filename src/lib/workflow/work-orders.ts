import { prisma } from "@/lib/db/prisma";
import { rustPostJson } from "@/lib/rust/client";
import { emitOverviewChange } from "@/lib/realtime/overview-bus";

export interface WorkOrderNodeInput {
  id: string;
  status: string;
  required: boolean;
  dependsOn: string[];
}

export interface DagEvaluation {
  hasCycle: boolean;
  cycleNodes: string[];
  canCloseParentReport: boolean;
  incompleteRequiredIds: string[];
  states: Array<{
    id: string;
    derivedStatus: string;
    blockedBy: string[];
  }>;
}

export interface LoopDetectionResult {
  loopDetected: boolean;
  reason: string | null;
  zeroProgressTransfers: number;
  suggestedAction: "ALLOW_TRANSFER" | "STOP_AND_ESCALATE_SENIOR";
}

function localEvaluateDag(nodes: WorkOrderNodeInput[]): DagEvaluation {
  const statusById = new Map(nodes.map((n) => [n.id, n.status]));
  const known = new Set(nodes.map((n) => n.id));
  const indegree = new Map<string, number>();
  const dependents = new Map<string, string[]>();

  for (const n of nodes) {
    if (!indegree.has(n.id)) indegree.set(n.id, 0);
    for (const dep of n.dependsOn) {
      if (!known.has(dep)) continue;
      indegree.set(n.id, (indegree.get(n.id) ?? 0) + 1);
      const list = dependents.get(dep) ?? [];
      list.push(n.id);
      dependents.set(dep, list);
    }
  }

  const queue: string[] = [];
  for (const [id, deg] of indegree.entries()) {
    if (deg === 0) queue.push(id);
  }
  let visited = 0;
  while (queue.length > 0) {
    const u = queue.shift()!;
    visited += 1;
    for (const v of dependents.get(u) ?? []) {
      const next = (indegree.get(v) ?? 1) - 1;
      indegree.set(v, next);
      if (next === 0) queue.push(v);
    }
  }

  const hasCycle = visited < nodes.length;
  const cycleNodes = hasCycle
    ? Array.from(indegree.entries())
        .filter(([, deg]) => deg > 0)
        .map(([id]) => id)
    : [];

  const incompleteRequiredIds = nodes
    .filter((n) => n.required && n.status !== "COMPLETED")
    .map((n) => n.id);

  const states = nodes.map((n) => {
    const blockedBy = n.dependsOn.filter((d) => statusById.get(d) !== "COMPLETED");
    const derivedStatus =
      ["COMPLETED", "IN_PROGRESS", "AWAITING_VERIFICATION", "ESCALATED"].includes(
        n.status
      )
        ? n.status
        : blockedBy.length === 0
          ? "READY"
          : "BLOCKED";
    return { id: n.id, derivedStatus, blockedBy };
  });

  return {
    hasCycle,
    cycleNodes,
    canCloseParentReport: incompleteRequiredIds.length === 0 && !hasCycle,
    incompleteRequiredIds,
    states,
  };
}

function localDetectLoop(params: {
  history: Array<{
    fromDepartmentId: string | null;
    toDepartmentId: string;
    hadMeaningfulWork: boolean;
  }>;
  proposedToDepartmentId: string;
  currentDepartmentId?: string | null;
  currentHasMeaningfulWork: boolean;
}): LoopDetectionResult {
  const zeroProgressTransfers =
    params.history.filter((h) => !h.hadMeaningfulWork).length +
    (params.currentHasMeaningfulWork ? 0 : 1);

  const last = params.history[params.history.length - 1];
  if (
    last &&
    !params.currentHasMeaningfulWork &&
    !last.hadMeaningfulWork &&
    last.fromDepartmentId === params.proposedToDepartmentId
  ) {
    return {
      loopDetected: true,
      reason: `Unchanged return transfer loop back to department '${params.proposedToDepartmentId}' without meaningful progress.`,
      zeroProgressTransfers,
      suggestedAction: "STOP_AND_ESCALATE_SENIOR",
    };
  }

  const visited = new Set<string>();
  for (const h of params.history) {
    if (h.fromDepartmentId) visited.add(h.fromDepartmentId);
    visited.add(h.toDepartmentId);
  }
  if (params.currentDepartmentId) visited.add(params.currentDepartmentId);

  if (
    !params.currentHasMeaningfulWork &&
    params.history.length > 0 &&
    visited.has(params.proposedToDepartmentId)
  ) {
    return {
      loopDetected: true,
      reason: `Cyclic department revisit to '${params.proposedToDepartmentId}' detected without meaningful work.`,
      zeroProgressTransfers,
      suggestedAction: "STOP_AND_ESCALATE_SENIOR",
    };
  }

  if (zeroProgressTransfers >= 3) {
    return {
      loopDetected: true,
      reason: `${zeroProgressTransfers} transfers attempted without meaningful progress.`,
      zeroProgressTransfers,
      suggestedAction: "STOP_AND_ESCALATE_SENIOR",
    };
  }

  return {
    loopDetected: false,
    reason: null,
    zeroProgressTransfers,
    suggestedAction: "ALLOW_TRANSFER",
  };
}

export async function evaluateWorkOrderDag(
  nodes: WorkOrderNodeInput[]
): Promise<DagEvaluation> {
  const rustRes = await rustPostJson<{ nodes: WorkOrderNodeInput[] }, DagEvaluation>(
    "/v1/workflow/dag-evaluate",
    { nodes }
  );
  return rustRes ?? localEvaluateDag(nodes);
}

export async function detectDepartmentLoop(params: {
  history: Array<{
    fromDepartmentId: string | null;
    toDepartmentId: string;
    hadMeaningfulWork: boolean;
  }>;
  proposedToDepartmentId: string;
  currentDepartmentId?: string | null;
  currentHasMeaningfulWork: boolean;
}): Promise<LoopDetectionResult> {
  const rustRes = await rustPostJson<typeof params, LoopDetectionResult>(
    "/v1/workflow/loop-detect",
    params
  );
  return rustRes ?? localDetectLoop(params);
}

export async function recomputeAndSyncWorkOrderStates(reportId: string) {
  const workOrders = await prisma.workOrder.findMany({
    where: { reportId },
    include: { dependencies: true },
  });
  if (workOrders.length === 0) return { canCloseParentReport: true, incompleteRequiredIds: [] };

  const nodes: WorkOrderNodeInput[] = workOrders.map((wo) => ({
    id: wo.id,
    status: wo.status,
    required: wo.required,
    dependsOn: wo.dependencies.map((d) => d.dependsOnWorkOrderId),
  }));
  const evalRes = await evaluateWorkOrderDag(nodes);

  for (const state of evalRes.states) {
    const current = workOrders.find((w) => w.id === state.id);
    if (
      current &&
      ["PENDING", "READY", "BLOCKED"].includes(current.status) &&
      current.status !== state.derivedStatus
    ) {
      await prisma.workOrder.update({
        where: { id: current.id },
        data: { status: state.derivedStatus },
      });
    }
  }
  return evalRes;
}

/**
 * Prevents premature parent grievance closure while any required WorkOrder is incomplete.
 * Returns null if closure is allowed, or a descriptive error string if blocked.
 */
export async function checkParentCanClose(reportId: string): Promise<string | null> {
  const incompleteRequired = await prisma.workOrder.findMany({
    where: {
      reportId,
      required: true,
      status: { not: "COMPLETED" },
    },
    select: { id: true, title: true, status: true, departmentId: true },
  });
  if (incompleteRequired.length === 0) return null;
  return `Cannot close grievance while ${incompleteRequired.length} required work order(s) remain incomplete: ${incompleteRequired
    .map((w) => `${w.title} (${w.status})`)
    .join(", ")}.`;
}

export async function createWorkOrderWithDependencies(params: {
  reportId: string;
  departmentId: string;
  assignedOfficerId?: string | null;
  title: string;
  description: string;
  required?: boolean;
  deadlineAt?: Date | null;
  dependsOnIds?: string[];
  createdByUserId?: string | null;
}) {
  const dup = await prisma.workOrder.findFirst({
    where: {
      reportId: params.reportId,
      departmentId: params.departmentId,
      title: params.title.trim(),
    },
  });
  if (dup) {
    return {
      ok: false as const,
      statusCode: 409 as const,
      error: `Duplicate work order '${params.title}' already exists for department ${params.departmentId}.`,
    };
  }

  const existing = await prisma.workOrder.findMany({
    where: { reportId: params.reportId },
    include: { dependencies: true },
  });
  const deps = Array.from(new Set(params.dependsOnIds ?? [])).filter((id) =>
    existing.some((e) => e.id === id)
  );

  const virtualId = "__new__";
  const nodes: WorkOrderNodeInput[] = [
    ...existing.map((e) => ({
      id: e.id,
      status: e.status,
      required: e.required,
      dependsOn: e.dependencies.map((d) => d.dependsOnWorkOrderId),
    })),
    {
      id: virtualId,
      status: "PENDING",
      required: params.required !== false,
      dependsOn: deps,
    },
  ];
  const dag = await evaluateWorkOrderDag(nodes);
  if (dag.hasCycle) {
    return {
      ok: false as const,
      statusCode: 400 as const,
      error: "Circular work order dependency rejected.",
    };
  }

  const initialState =
    dag.states.find((s) => s.id === virtualId)?.derivedStatus ?? "READY";

  const created = await prisma.$transaction(async (tx) => {
    const wo = await tx.workOrder.create({
      data: {
        reportId: params.reportId,
        departmentId: params.departmentId,
        assignedOfficerId: params.assignedOfficerId ?? null,
        title: params.title.trim(),
        description: params.description.trim(),
        required: params.required !== false,
        status: initialState,
        deadlineAt: params.deadlineAt ?? null,
      },
    });

    if (deps.length > 0) {
      await tx.workOrderDependency.createMany({
        data: deps.map((depId) => ({
          workOrderId: wo.id,
          dependsOnWorkOrderId: depId,
        })),
        skipDuplicates: true,
      });
    }

    if (params.assignedOfficerId) {
      const report = await tx.report.findUnique({
        where: { id: params.reportId },
        select: { trackingRef: true },
      });
      if (report) {
        await tx.notification.create({
          data: {
            reportId: params.reportId,
            trackingRef: report.trackingRef,
            channel: "IN_APP",
            recipient: params.assignedOfficerId,
            subject: `New Work Order (${initialState}) — ${wo.title}`,
            body: `Work order '${wo.title}' assigned to you (${params.departmentId}). Status: ${initialState}.`,
            status: "SENT",
            sentAt: new Date(),
          },
        });
      }
    }

    return wo;
  });

  emitOverviewChange("WORK_ORDER_CHANGED", params.reportId);
  return { ok: true as const, workOrder: created };
}

export async function addWorkOrderDependencyEdge(params: {
  workOrderId: string;
  dependsOnWorkOrderId: string;
}) {
  if (params.workOrderId === params.dependsOnWorkOrderId) {
    return { ok: false as const, statusCode: 400 as const, error: "Self-dependency cycle rejected." };
  }
  const wo = await prisma.workOrder.findUnique({ where: { id: params.workOrderId } });
  if (!wo) return { ok: false as const, statusCode: 404 as const, error: "Work order not found." };

  const all = await prisma.workOrder.findMany({
    where: { reportId: wo.reportId },
    include: { dependencies: true },
  });
  const nodes: WorkOrderNodeInput[] = all.map((n) => ({
    id: n.id,
    status: n.status,
    required: n.required,
    dependsOn: [
      ...n.dependencies.map((d) => d.dependsOnWorkOrderId),
      ...(n.id === params.workOrderId ? [params.dependsOnWorkOrderId] : []),
    ],
  }));
  const dag = await evaluateWorkOrderDag(nodes);
  if (dag.hasCycle) {
    return {
      ok: false as const,
      statusCode: 400 as const,
      error: "Circular dependency rejected: would create a cycle in the task graph.",
    };
  }

  await prisma.workOrderDependency.create({
    data: {
      workOrderId: params.workOrderId,
      dependsOnWorkOrderId: params.dependsOnWorkOrderId,
    },
  });
  await recomputeAndSyncWorkOrderStates(wo.reportId);
  emitOverviewChange("WORK_ORDER_CHANGED", wo.reportId);
  return { ok: true as const };
}

export async function transferWorkOrderDepartment(params: {
  workOrderId: string;
  toDepartmentId: string;
  reason: string;
  actorUserId: string;
  actorEmail: string | null;
  forceAdminOverride?: boolean;
}) {
  const wo = await prisma.workOrder.findUnique({
    where: { id: params.workOrderId },
    include: {
      transfers: { orderBy: { createdAt: "asc" } },
      report: { select: { id: true, trackingRef: true } },
    },
  });
  if (!wo) {
    return { ok: false as const, statusCode: 404 as const, error: "Work order not found" };
  }
  const dept = await prisma.department.findUnique({
    where: { department_id: params.toDepartmentId },
  });
  if (!dept) {
    return { ok: false as const, statusCode: 400 as const, error: `Unknown department: ${params.toDepartmentId}` };
  }

  const loop = await detectDepartmentLoop({
    history: wo.transfers.map((t) => ({
      fromDepartmentId: t.fromDepartmentId,
      toDepartmentId: t.toDepartmentId,
      hadMeaningfulWork: t.hadMeaningfulWork,
    })),
    proposedToDepartmentId: params.toDepartmentId,
    currentDepartmentId: wo.departmentId,
    currentHasMeaningfulWork: wo.meaningfulProgress,
  });

  if (loop.loopDetected && !params.forceAdminOverride) {
    // Stop loop immediately, escalate to senior officer, record audit & transfer flag
    const senior = await prisma.profile.findFirst({
      where: {
        isActive: true,
        escalationRank: { gte: 2 },
      },
      orderBy: { escalationRank: "desc" },
    });

    await prisma.$transaction(async (tx) => {
      await tx.departmentTransfer.create({
        data: {
          reportId: wo.reportId,
          workOrderId: wo.id,
          fromDepartmentId: wo.departmentId,
          toDepartmentId: params.toDepartmentId,
          reason: `[BLOCKED LOOP] ${params.reason}`,
          hadMeaningfulWork: wo.meaningfulProgress,
          loopFlagged: true,
          transferredById: params.actorUserId,
          transferredByEmail: params.actorEmail,
        },
      });
      await tx.workOrder.update({
        where: { id: wo.id },
        data: {
          loopDetected: true,
          status: "ESCALATED",
          assignedOfficerId: senior?.id ?? wo.assignedOfficerId,
        },
      });
      await tx.report.update({
        where: { id: wo.reportId },
        data: {
          escalationLevel: 3,
          needsManualReview: true,
        },
      });
      await tx.escalationEvent.upsert({
        where: {
          triggerKey: `loop:${wo.id}:${wo.transfers.length + 1}`,
        },
        create: {
          reportId: wo.reportId,
          triggerKey: `loop:${wo.id}:${wo.transfers.length + 1}`,
          triggerType: "TRANSFER_LOOP",
          fromLevel: 1,
          toLevel: 3,
          toOfficerId: senior?.id ?? null,
          reason: loop.reason || "Department transfer loop stopped automatically.",
        },
        update: {},
      });
      await tx.notification.create({
        data: {
          reportId: wo.reportId,
          trackingRef: wo.report.trackingRef,
          channel: "IN_APP",
          recipient: senior?.email ?? senior?.id ?? "senior-supervisor",
          subject: `Hand-off loop stopped — ${wo.report.trackingRef}`,
          body: loop.reason || "Repeated transfers without progress detected; senior intervention required.",
          status: "SENT",
          sentAt: new Date(),
        },
      });
    });

    emitOverviewChange("ESCALATION_CHANGED", wo.reportId);
    return {
      ok: false as const,
      statusCode: 409 as const,
      loopDetected: true,
      error: loop.reason || "Transfer loop detected; escalated to Senior Officer.",
      escalatedTo: senior?.fullName || senior?.email || "Senior Officer",
    };
  }

  const updated = await prisma.$transaction(async (tx) => {
    await tx.departmentTransfer.create({
      data: {
        reportId: wo.reportId,
        workOrderId: wo.id,
        fromDepartmentId: wo.departmentId,
        toDepartmentId: params.toDepartmentId,
        reason: params.reason,
        hadMeaningfulWork: wo.meaningfulProgress,
        loopFlagged: false,
        transferredById: params.actorUserId,
        transferredByEmail: params.actorEmail,
      },
    });
    return tx.workOrder.update({
      where: { id: wo.id },
      data: {
        departmentId: params.toDepartmentId,
        transferCount: { increment: 1 },
        meaningfulProgress: false,
        loopDetected: false,
        status: wo.status === "ESCALATED" ? "READY" : wo.status,
      },
    });
  });

  emitOverviewChange("WORK_ORDER_CHANGED", wo.reportId);
  return { ok: true as const, workOrder: updated };
}
