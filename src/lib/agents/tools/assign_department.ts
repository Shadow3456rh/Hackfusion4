import { Prisma, PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";
import { writeAudit } from "@/lib/audit/audit";
import { getActiveTrace, withSpan, type GrievanceTraceContext } from "@/lib/observability/langfuse";
import { parseTalukasFromDepartments } from "@/lib/catalog/categories";

type ToolTx = Prisma.TransactionClient | PrismaClient;

export interface PrefetchedDepartmentRecord {
  department_id: string;
  department_name: string;
  jurisdiction_type: string;
  jurisdiction_mapping: string;
  mock_webhook_id: string | null;
  is_real_contact: boolean;
}

export interface PrefetchedCategoryRecord {
  category_id: string;
  responsible_department_id: string | null;
  default_assignee: string | null;
  sla_days: number;
  department?: PrefetchedDepartmentRecord | null;
}

export interface AssignDepartmentInput {
  reportId: string;
  trackingRef: string;
  categoryId: string | null;
  taluka?: string | null;
  locationText?: string | null;
  prefetchedCategory?: PrefetchedCategoryRecord | null;
  skipReportUpdate?: boolean;
  actor?: "AI_SYSTEM" | "HUMAN_OFFICER";
  userId?: string | null;
  model?: string | null;
  confidence?: number | null;
  trace?: GrievanceTraceContext | null;
  tx?: ToolTx;
}

export interface AssignDepartmentResult {
  reportId: string;
  departmentId: string | null;
  departmentName: string | null;
  assigneeId: string | null;
  mockWebhookId: string | null;
  isRealContact: boolean;
  jurisdictionMatched: boolean;
  matchedTaluka: string | null;
  slaDueAt: Date | null;
  slaDays: number | null;
  auditId: string;
}

async function runAssignDepartment(
  db: ToolTx,
  input: AssignDepartmentInput
): Promise<AssignDepartmentResult> {
  const actor = input.actor ?? "AI_SYSTEM";

  const category =
    input.prefetchedCategory !== undefined
      ? input.prefetchedCategory
      : input.categoryId
        ? await db.category.findUnique({
            where: { category_id: input.categoryId },
            include: { department: true },
          })
        : null;

  const departmentId = category?.responsible_department_id ?? null;
  const department =
    category?.department ??
    (departmentId
      ? await db.department.findUnique({ where: { department_id: departmentId } })
      : null);

  const assigneeId = category?.default_assignee ?? null;
  const talukas = department ? parseTalukasFromDepartments([department]) : [];
  const candidateText = `${input.taluka ?? ""} ${input.locationText ?? ""}`.toLowerCase();
  const matchedTaluka =
    talukas.find((t) => candidateText.includes(t.toLowerCase())) ??
    (input.taluka && talukas.includes(input.taluka) ? input.taluka : null);
  const jurisdictionMatched =
    talukas.length === 0 ||
    department?.jurisdiction_mapping.toLowerCase().includes("all") ||
    Boolean(matchedTaluka);

  const slaDays = category?.sla_days ?? null;
  const slaDueAt =
    typeof slaDays === "number" && slaDays > 0
      ? new Date(Date.now() + slaDays * 24 * 60 * 60 * 1000)
      : null;

  if (!input.skipReportUpdate) {
    await db.report.update({
      where: { id: input.reportId },
      data: {
        departmentId,
        assigneeId,
        ...(slaDueAt ? { slaDueAt } : {}),
      },
    });
  }

  const reasoning = department
    ? `Assigned to ${department.department_name} (${department.department_id}), assignee ${assigneeId ?? "UNASSIGNED"} per category ${category?.category_id ?? "N/A"}. Jurisdiction check (${department.jurisdiction_type}: ${department.jurisdiction_mapping}) against taluka '${input.taluka ?? "unspecified"}' -> ${jurisdictionMatched ? "MATCHED" : "FALLBACK_TO_RESPONSIBLE_DEPT"}.`
    : `No matching category/department found for categoryId=${input.categoryId ?? "null"}; left department unassigned for human review.`;

  const audit = await writeAudit(
    {
      actor,
      userId: actor === "HUMAN_OFFICER" ? (input.userId ?? "OFFICER") : null,
      model: actor === "AI_SYSTEM" ? (input.model ?? "policy-deterministic-v1") : null,
      confidence: actor === "AI_SYSTEM" ? (input.confidence ?? null) : null,
      action: "TOOL_ASSIGN_DEPARTMENT",
      grievanceId: input.reportId,
      reasoning,
      metadata: {
        trackingRef: input.trackingRef,
        categoryId: input.categoryId,
        departmentId,
        departmentName: department?.department_name ?? null,
        assigneeId,
        taluka: input.taluka ?? null,
        matchedTaluka,
        jurisdictionMatched,
        slaDays,
      },
    },
    db
  );

  return {
    reportId: input.reportId,
    departmentId,
    departmentName: department?.department_name ?? null,
    assigneeId,
    mockWebhookId: department?.mock_webhook_id ?? null,
    isRealContact: department?.is_real_contact ?? false,
    jurisdictionMatched,
    matchedTaluka,
    slaDueAt,
    slaDays,
    auditId: audit.id,
  };
}

/**
 * Tool: assign_department
 * Resolves responsible department and default assignee from DB Category + Department master,
 * validates jurisdiction_mapping against taluka, updates Report, and logs AuditLog + Langfuse span.
 */
export async function assignDepartmentTool(
  input: AssignDepartmentInput
): Promise<AssignDepartmentResult> {
  const trace = input.trace ?? getActiveTrace();

  return withSpan(
    trace,
    "tool:assign_department",
    async () => {
      if (input.tx) {
        return runAssignDepartment(input.tx, input);
      }
      return prisma.$transaction(
        (tx: Prisma.TransactionClient) => runAssignDepartment(tx, input),
        { timeout: 20000, maxWait: 10000 }
      );
    },
    {
      reportId: input.reportId,
      categoryId: input.categoryId,
      taluka: input.taluka ?? null,
    }
  );
}
