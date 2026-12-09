import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db/prisma";
import {
  StatusTransitionError,
  transitionGrievance,
} from "@/lib/grievances/status-transition";
import { sendWebhookTool } from "@/lib/agents/tools";
import {
  flushLangfuse,
  startGrievanceTrace,
} from "@/lib/observability/langfuse";
import { serializeReportForOfficer } from "@/lib/privacy/identity";
import { dispatchLiveCitizenEmail } from "@/lib/notifications/citizenEmail";
import { authErrorResponse, requireRole } from "@/lib/auth/session";

const PatchGrievanceSchema = z.object({
  status: z.string().optional(),
  assigneeId: z.string().nullable().optional(),
  departmentId: z.string().nullable().optional(),
  note: z.string().nullable().optional(),
  actor: z.enum(["AI_SYSTEM", "HUMAN_OFFICER"]).default("HUMAN_OFFICER"),
  userId: z.string().nullable().optional(),
  model: z.string().nullable().optional(),
  confidence: z.number().min(0).max(1).nullable().optional(),
  reasoning: z.string().min(1).optional(),
});

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const admin = await requireRole("admin");
    const { id } = await params;
    const body = await request.json();
    const input = { ...PatchGrievanceSchema.parse(body), userId: admin.id };

    if (
      input.status === undefined &&
      input.assigneeId === undefined &&
      input.departmentId === undefined
    ) {
      return NextResponse.json(
        {
          success: false,
          error:
            "At least one of status, assigneeId, or departmentId is required",
        },
        { status: 400 }
      );
    }

    const result = await transitionGrievance({
      reportIdOrRef: id,
      targetStatus: input.status,
      assigneeId: input.assigneeId,
      departmentId: input.departmentId,
      note: input.note,
      actor: input.actor,
      userId: input.userId,
      model: input.model,
      confidence: input.confidence,
      reasoning:
        input.reasoning ||
        `Updated grievance via mock API${
          input.status ? ` to status ${input.status}` : ""
        }`,
    });

    let webhook = null;
    if (
      input.status &&
      (input.status === "ROUTED" ||
        input.status === "RESOLVED" ||
        input.status === "CLOSED")
    ) {
      const eventType =
        input.status === "ROUTED" ? "WORK_ORDER_ROUTED" : "WORK_ORDER_RESOLVED";
      const trace = startGrievanceTrace(result.report.trackingRef, {
        name: "mock-grievance-webhook-trigger",
        input: { reportId: result.report.id, status: input.status, eventType },
      });
      webhook = await sendWebhookTool({
        reportId: result.report.id,
        trackingRef: result.report.trackingRef,
        departmentId: result.report.departmentId,
        eventType,
        categoryId: result.report.categoryId,
        category: result.report.category,
        subcategory: result.report.subcategory,
        locationText: result.report.locationText,
        severity: result.report.severity,
        policyDecision: result.report.policyDecision,
        policyReason: result.report.policyReason,
        identityHidden: result.report.identityHidden,
        actor: input.actor,
        userId: input.userId,
        model: input.model,
        confidence: input.confidence,
        trace,
      });
      await flushLangfuse();
    }

    await dispatchLiveCitizenEmail({
      reportId: result.report.id,
      notificationId: result.notification?.id ?? null,
      status: result.report.status,
      note: input.note || input.reasoning || null,
    });

    return NextResponse.json({
      success: true,
      data: serializeReportForOfficer(result.report),
      auditLog: result.auditLog,
      notification: result.notification,
      webhook,
    });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    if (error instanceof StatusTransitionError) {
      return NextResponse.json(
        { success: false, error: error.message },
        { status: error.statusCode }
      );
    }
    if (error instanceof z.ZodError) {
      return NextResponse.json(
        { success: false, error: error.errors },
        { status: 400 }
      );
    }
    console.error("[Mock Grievance PATCH] Error:", error);
    return NextResponse.json(
      { success: false, error: "Internal server error" },
      { status: 500 }
    );
  }
}

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    await requireRole("admin");
    const { id } = await params;
    const report = await prisma.report.findFirst({
      where: { OR: [{ id }, { trackingRef: id }] },
      include: {
        categoryMaster: true,
        department: true,
        citizenIdentity: true,
        statusUpdates: { orderBy: { createdAt: "desc" } },
        auditLogs: { orderBy: { timestamp: "desc" } },
        notifications: { orderBy: { createdAt: "desc" } },
      },
    });

    if (!report) {
      return NextResponse.json(
        { success: false, error: "Grievance not found" },
        { status: 404 }
      );
    }

    return NextResponse.json({
      success: true,
      data: serializeReportForOfficer(report),
    });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    console.error("[Mock Grievance GET] Error:", error);
    return NextResponse.json(
      { success: false, error: "Internal server error" },
      { status: 500 }
    );
  }
}
