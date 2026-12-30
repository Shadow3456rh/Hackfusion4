import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db/prisma";
import { authErrorResponse, requireAdmin } from "@/lib/auth/session";
import { emitOverviewChange } from "@/lib/realtime/overview-bus";
import { dispatchLiveCitizenEmail } from "@/lib/notifications/citizenEmail";
import { dispatchLiveOfficerEmail } from "@/lib/notifications/officerEmail";
import { settleEmailWithTimeout } from "@/lib/notifications/smtp";

const AssignSchema = z.object({
  reportId: z.string().min(1),
  departmentId: z.string().trim().min(1),
  officerUserId: z.string().uuid("Valid officer user ID required"),
  deadlineAt: z.string().datetime().optional().nullable(),
  remarks: z.string().trim().max(500).optional().nullable(),
});

export async function GET(request: NextRequest) {
  try {
    await requireAdmin();
    const reportId = request.nextUrl.searchParams.get("reportId");

    const [officers, departments, workloads, history] = await Promise.all([
      prisma.profile.findMany({
        where: { role: "officer", isActive: true },
        select: {
          id: true,
          fullName: true,
          email: true,
          departmentId: true,
          jurisdiction: true,
          escalationRank: true,
        },
        orderBy: { fullName: "asc" },
      }),
      prisma.department.findMany({
        select: { department_id: true, department_name: true },
        orderBy: { department_id: "asc" },
      }),
      prisma.report.groupBy({
        by: ["assignedOfficerId"],
        where: {
          assignedOfficerId: { not: null },
          status: { notIn: ["RESOLVED", "CLOSED"] },
        },
        _count: { _all: true },
      }),
      reportId
        ? prisma.reportAssignment.findMany({
            where: { reportId },
            orderBy: { assignedAt: "desc" },
          })
        : Promise.resolve([]),
    ]);

    const workloadMap = new Map(
      workloads
        .filter((w) => w.assignedOfficerId)
        .map((w) => [w.assignedOfficerId!, w._count._all])
    );
    const deptMap = new Map(departments.map((d) => [d.department_id, d.department_name]));

    return NextResponse.json({
      success: true,
      data: {
        officers: officers.map((o) => ({
          ...o,
          departmentName: o.departmentId ? deptMap.get(o.departmentId) ?? o.departmentId : null,
          activeWorkload: workloadMap.get(o.id) ?? 0,
        })),
        departments,
        history,
      },
    });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    console.error("[Admin Assign GET] Error:", error);
    return NextResponse.json(
      { success: false, error: "Failed to load assignable officers" },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const admin = await requireAdmin();
    const raw = await request.json().catch(() => null);
    const parsed = AssignSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        {
          success: false,
          error: parsed.error.errors.map((e) => e.message).join("; "),
        },
        { status: 400 }
      );
    }

    const { reportId, departmentId, officerUserId, deadlineAt, remarks } = parsed.data;

    const [report, dept, officer] = await Promise.all([
      prisma.report.findFirst({
        where: { OR: [{ id: reportId }, { trackingRef: reportId }] },
      }),
      prisma.department.findUnique({ where: { department_id: departmentId } }),
      prisma.profile.findUnique({ where: { id: officerUserId } }),
    ]);

    if (!report) {
      return NextResponse.json({ success: false, error: "Report not found" }, { status: 404 });
    }
    if (!dept) {
      return NextResponse.json({ success: false, error: `Unknown department: ${departmentId}` }, { status: 400 });
    }
    if (!officer || officer.role !== "officer" || !officer.isActive) {
      return NextResponse.json(
        { success: false, error: "Target officer must be an active officer account." },
        { status: 400 }
      );
    }

    const parsedDeadline = deadlineAt ? new Date(deadlineAt) : report.slaDueAt;
    const now = new Date();
    const isReassign =
      Boolean(report.assignedOfficerId) && report.assignedOfficerId !== officer.id;
    const prevOfficerId = report.assignedOfficerId;

    const result = await prisma.$transaction(async (tx) => {
      // Immediately revoke any prior active assignment to prevent conflicting ownership
      await tx.reportAssignment.updateMany({
        where: { reportId: report.id, active: true },
        data: {
          active: false,
          revokedAt: now,
          revokedReason: isReassign
            ? `Reassigned to ${officer.fullName || officer.email}`
            : "Superseded by updated assignment",
        },
      });

      const assignment = await tx.reportAssignment.create({
        data: {
          reportId: report.id,
          departmentId: dept.department_id,
          officerUserId: officer.id,
          officerEmail: officer.email,
          officerName: officer.fullName,
          assignedByUserId: admin.id,
          assignedByEmail: admin.email,
          deadlineAt: parsedDeadline,
          remarks: remarks ?? null,
          active: true,
        },
      });

      const nextStatus =
        report.status === "RECEIVED" || report.status === "UNDER_REVIEW"
          ? "ACKNOWLEDGED"
          : report.status;

      const updatedReport = await tx.report.update({
        where: { id: report.id },
        data: {
          departmentId: dept.department_id,
          assignedOfficerId: officer.id,
          assigneeId: officer.fullName || officer.email || dept.department_name,
          assignmentDeadline: parsedDeadline,
          assignmentRemarks: remarks ?? null,
          status: nextStatus,
        },
      });

      await tx.statusUpdate.create({
        data: {
          reportId: report.id,
          status: nextStatus,
          actor: "HUMAN_OFFICER",
          note: `${isReassign ? "Reassigned" : "Assigned"} to ${officer.fullName || officer.email} (${dept.department_name})${remarks ? `: ${remarks}` : ""}`,
        },
      });

      await tx.auditLog.create({
        data: {
          grievanceId: report.id,
          actor: "HUMAN_OFFICER",
          userId: admin.id,
          action: isReassign ? "REPORT_REASSIGNED" : "REPORT_ASSIGNED",
          reasoning: `${isReassign ? "Reassigned" : "Assigned"} to officer ${officer.email} in ${dept.department_id}`,
          metadata: JSON.stringify({
            previousOfficerId: prevOfficerId,
            newOfficerId: officer.id,
            departmentId: dept.department_id,
            deadlineAt: parsedDeadline?.toISOString() ?? null,
            remarks: remarks ?? null,
          }),
        },
      });

      await tx.notification.create({
        data: {
          reportId: report.id,
          trackingRef: report.trackingRef,
          channel: "IN_APP",
          recipient: officer.email || officer.id,
          subject: `${isReassign ? "Reassigned" : "New Assignment"} — ${report.trackingRef}`,
          body: `You have been assigned grievance ${report.trackingRef} (${dept.department_name})${parsedDeadline ? `, due ${parsedDeadline.toISOString().slice(0, 10)}` : ""}.${remarks ? ` Remarks: ${remarks}` : ""}`,
          status: "SENT",
          sentAt: now,
        },
      });

      return { updatedReport, assignment };
    });

    emitOverviewChange("REPORT_ASSIGNED", report.id);

    // Bounded post-commit Gmail SMTP alerts to officer(s) and citizen
    const dueStr = parsedDeadline
      ? parsedDeadline.toISOString().slice(0, 10)
      : null;
    const emailTasks: Array<Promise<unknown>> = [
      dispatchLiveOfficerEmail({
        reportId: report.id,
        officerUserId: officer.id,
        officerEmail: officer.email,
        status: result.updatedReport.status,
        subjectPrefix: `${isReassign ? "Case Reassigned" : "New Assignment"} (${report.trackingRef})`,
        departmentName: dept.department_name,
        slaDueAt: parsedDeadline,
        note: `You have been assigned grievance ${report.trackingRef} (${dept.department_name})${dueStr ? `, due ${dueStr}` : ""}.${remarks ? ` Remarks: ${remarks}` : ""}`,
      }),
      dispatchLiveCitizenEmail({
        reportId: report.id,
        status: result.updatedReport.status,
        note: `Your grievance has been ${isReassign ? "reassigned" : "assigned"} to ${dept.department_name}${dueStr ? ` with a target deadline of ${dueStr}` : ""}.`,
      }),
    ];
    if (isReassign && prevOfficerId) {
      emailTasks.push(
        dispatchLiveOfficerEmail({
          reportId: report.id,
          officerUserId: prevOfficerId,
          status: result.updatedReport.status,
          subjectPrefix: `Case Reassigned Away (${report.trackingRef})`,
          departmentName: dept.department_name,
          slaDueAt: parsedDeadline,
          note: `Grievance ${report.trackingRef} has been reassigned to ${officer.fullName || officer.email || "another officer"} (${dept.department_name}) and removed from your active queue.`,
        })
      );
    }
    await settleEmailWithTimeout(Promise.allSettled(emailTasks), 6_000);

    return NextResponse.json({
      success: true,
      data: {
        report: result.updatedReport,
        assignment: result.assignment,
        previousOfficerRevoked: Boolean(prevOfficerId && prevOfficerId !== officer.id),
      },
    });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    console.error("[Admin Assign POST] Error:", error);
    return NextResponse.json(
      { success: false, error: "Failed to assign report" },
      { status: 500 }
    );
  }
}
