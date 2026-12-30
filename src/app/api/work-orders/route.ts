import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db/prisma";
import { authErrorResponse, requireAdmin, requireUser } from "@/lib/auth/session";
import { isAdminRole, isOfficerRole } from "@/lib/auth/roles";
import { createWorkOrderWithDependencies } from "@/lib/workflow/work-orders";
import { dispatchLiveOfficerEmail } from "@/lib/notifications/officerEmail";
import { settleEmailWithTimeout } from "@/lib/notifications/smtp";

const CreateWorkOrderSchema = z.object({
  reportId: z.string().min(1),
  departmentId: z.string().min(1),
  assignedOfficerId: z.string().uuid().optional().nullable(),
  title: z.string().trim().min(2).max(160),
  description: z.string().trim().min(3).max(1000),
  required: z.boolean().optional().default(true),
  deadlineAt: z.string().datetime().optional().nullable(),
  dependsOnIds: z.array(z.string()).optional().default([]),
});

export async function GET(request: NextRequest) {
  try {
    const user = await requireUser();
    const reportId = request.nextUrl.searchParams.get("reportId")?.trim();
    if (!reportId) {
      return NextResponse.json({ success: false, error: "reportId is required" }, { status: 400 });
    }

    const report = await prisma.report.findFirst({
      where: { OR: [{ id: reportId }, { trackingRef: reportId }] },
      select: { id: true, userId: true, assignedOfficerId: true },
    });
    if (!report) {
      return NextResponse.json({ success: false, error: "Report not found" }, { status: 404 });
    }

    const isAdmin = isAdminRole(user.role);
    const isOfficer = isOfficerRole(user.role);
    if (!isAdmin && !isOfficer && report.userId !== user.id) {
      return NextResponse.json({ success: false, error: "Forbidden" }, { status: 403 });
    }

    const workOrders = await prisma.workOrder.findMany({
      where: {
        reportId: report.id,
        ...(isOfficer ? { assignedOfficerId: user.id } : {}),
      },
      include: {
        dependencies: {
          include: {
            dependsOnWorkOrder: {
              select: { id: true, title: true, status: true, departmentId: true },
            },
          },
        },
        transfers: { orderBy: { createdAt: "desc" } },
      },
      orderBy: { createdAt: "asc" },
    });

    // Citizens see simplified departmental progress only (no internal IDs/transfer logs)
    if (!isAdmin && !isOfficer) {
      return NextResponse.json({
        success: true,
        data: workOrders.map((w) => ({
          id: w.id,
          title: w.title,
          departmentId: w.departmentId,
          status: w.status,
          required: w.required,
          completedAt: w.completedAt,
        })),
      });
    }

    return NextResponse.json({ success: true, data: workOrders });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    console.error("[WorkOrders GET] Error:", error);
    return NextResponse.json({ success: false, error: "Failed to load work orders" }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const admin = await requireAdmin();
    const raw = await request.json().catch(() => null);
    const parsed = CreateWorkOrderSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        { success: false, error: parsed.error.errors.map((e) => e.message).join("; ") },
        { status: 400 }
      );
    }

    const report = await prisma.report.findFirst({
      where: { OR: [{ id: parsed.data.reportId }, { trackingRef: parsed.data.reportId }] },
      select: { id: true, trackingRef: true },
    });
    if (!report) {
      return NextResponse.json({ success: false, error: "Report not found" }, { status: 404 });
    }

    const res = await createWorkOrderWithDependencies({
      reportId: report.id,
      departmentId: parsed.data.departmentId,
      assignedOfficerId: parsed.data.assignedOfficerId ?? null,
      title: parsed.data.title,
      description: parsed.data.description,
      required: parsed.data.required,
      deadlineAt: parsed.data.deadlineAt ? new Date(parsed.data.deadlineAt) : null,
      dependsOnIds: parsed.data.dependsOnIds,
      createdByUserId: admin.id,
    });

    if (!res.ok) {
      return NextResponse.json({ success: false, error: res.error }, { status: res.statusCode });
    }

    if (res.workOrder.assignedOfficerId) {
      const officerProfile = await prisma.profile
        .findUnique({
          where: { id: res.workOrder.assignedOfficerId },
          select: { email: true },
        })
        .catch(() => null);
      const isBlocked = res.workOrder.status === "BLOCKED";
      const note = isBlocked
        ? `You have been assigned work order "${res.workOrder.title}" (${res.workOrder.departmentId}) on case ${report.trackingRef}. It is currently BLOCKED waiting on prerequisite department tasks — you will be emailed automatically once it unlocks.`
        : `You have been assigned work order "${res.workOrder.title}" (${res.workOrder.departmentId}) on case ${report.trackingRef}. Status: ${res.workOrder.status}. You can begin work in the Officer Portal.`;

      await prisma.notification
        .create({
          data: {
            reportId: report.id,
            trackingRef: report.trackingRef,
            channel: "IN_APP",
            recipient: officerProfile?.email || res.workOrder.assignedOfficerId,
            subject: `Work Order Assigned — ${res.workOrder.title}`,
            body: note,
            status: "SENT",
            sentAt: new Date(),
          },
        })
        .catch(() => {});

      await settleEmailWithTimeout(
        dispatchLiveOfficerEmail({
          reportId: report.id,
          officerUserId: res.workOrder.assignedOfficerId,
          officerEmail: officerProfile?.email ?? null,
          status: res.workOrder.status,
          subjectPrefix: `Work Order Assigned: ${res.workOrder.title}`,
          note,
        }),
        6_000
      );
    }

    return NextResponse.json({ success: true, data: res.workOrder }, { status: 201 });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    console.error("[WorkOrders POST] Error:", error);
    return NextResponse.json({ success: false, error: "Failed to create work order" }, { status: 500 });
  }
}
