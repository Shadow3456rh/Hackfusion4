import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db/prisma";
import { authErrorResponse, requireOfficer } from "@/lib/auth/session";
import { isAdminRole } from "@/lib/auth/roles";
import { serializeReportForOfficer } from "@/lib/privacy/identity";
import { emitOverviewChange } from "@/lib/realtime/overview-bus";
import { dispatchLiveCitizenEmail } from "@/lib/notifications/citizenEmail";
import { settleEmailWithTimeout } from "@/lib/notifications/smtp";

function parseStringArray(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw.filter((v): v is string => typeof v === "string");
  }
  if (typeof raw === "string" && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed)
        ? parsed.filter((v): v is string => typeof v === "string")
        : [];
    } catch {
      return [];
    }
  }
  return [];
}

const OfficerUpdateSchema = z.object({
  reportId: z.string().min(1),
  action: z.enum([
    "UPDATE_PROGRESS",
    "REQUEST_INFO",
    "SUBMIT_COMPLETION",
  ]),
  status: z.enum(["ACKNOWLEDGED", "IN_PROGRESS", "UNDER_REVIEW"]).optional(),
  remarks: z.string().trim().min(2, "Please provide a brief remark.").max(1000),
  evidenceUrl: z.string().trim().optional().nullable(),
});

export async function GET(request: NextRequest) {
  try {
    const user = await requireOfficer();
    const isAdmin = isAdminRole(user.role);
    const search = (request.nextUrl.searchParams.get("search") || "").trim().toLowerCase();
    const statusFilter = (request.nextUrl.searchParams.get("status") || "ALL").toUpperCase();
    const priorityFilter = (request.nextUrl.searchParams.get("priority") || "ALL").toUpperCase();

    // STRICT: Officers ONLY see reports explicitly assigned to them OR having an active assigned WorkOrder.
    const whereClause = isAdmin
      ? { rejectedAt: null }
      : {
          rejectedAt: null,
          OR: [
            { assignedOfficerId: user.id },
            { workOrders: { some: { assignedOfficerId: user.id } } },
          ],
        };

    const [reports, notifications] = await Promise.all([
      prisma.report.findMany({
        where: whereClause,
        orderBy: [{ assignmentDeadline: "asc" }, { createdAt: "desc" }],
        include: {
          department: { select: { department_id: true, department_name: true } },
          categoryMaster: {
            select: { evidence_mode: true, escalation_hours: true },
          },
          statusUpdates: { orderBy: { createdAt: "desc" }, take: 20 },
          workOrders: {
            where: isAdmin ? undefined : { assignedOfficerId: user.id },
            include: {
              dependencies: {
                include: {
                  dependsOnWorkOrder: {
                    select: { id: true, title: true, status: true, departmentId: true },
                  },
                },
              },
            },
            orderBy: { createdAt: "asc" },
          },
          repairVerifications: {
            orderBy: { createdAt: "desc" },
            take: 10,
          },
          missingInfoRequests: {
            orderBy: { createdAt: "desc" },
          },
          citizenIdentity: true,
        },
      }),
      prisma.notification.findMany({
        where: user.email
          ? {
              OR: [{ recipient: user.email }, { recipient: user.id }],
            }
          : { recipient: user.id },
        orderBy: { createdAt: "desc" },
        take: 40,
      }),
    ]);

    const filtered = reports.filter((r) => {
      if (statusFilter !== "ALL" && r.status !== statusFilter) return false;
      if (priorityFilter !== "ALL") {
        const sev = r.severity;
        if (priorityFilter === "CRITICAL" && sev < 5) return false;
        if (priorityFilter === "HIGH" && sev !== 4) return false;
        if (priorityFilter === "MEDIUM" && sev !== 3) return false;
        if (priorityFilter === "LOW" && sev > 2) return false;
      }
      if (search) {
        const hay = `${r.trackingRef} ${r.category} ${r.structuredDescription} ${r.locationText || ""}`.toLowerCase();
        if (!hay.includes(search)) return false;
      }
      return true;
    });

    return NextResponse.json({
      success: true,
      data: {
        reports: filtered.map((r) => {
          const serialized = serializeReportForOfficer(r);
          return {
            ...serialized,
            photoUrls: parseStringArray(r.photoUrls),
            emotionTags: parseStringArray(r.emotionTags),
            departmentName: r.department?.department_name ?? r.departmentId,
            evidenceMode: r.categoryMaster?.evidence_mode ?? "default",
            escalationHours: r.categoryMaster?.escalation_hours ?? "24|12",
            assignmentDeadline: r.assignmentDeadline?.toISOString() ?? null,
            assignmentRemarks: r.assignmentRemarks ?? null,
            workOrders: r.workOrders,
            repairVerifications: r.repairVerifications,
            missingInfoRequests: r.missingInfoRequests,
            statusUpdates: r.statusUpdates,
          };
        }),
        notifications,
        officer: {
          id: user.id,
          fullName: user.fullName,
          email: user.email,
          departmentId: user.departmentId,
          jurisdiction: user.jurisdiction,
          escalationRank: user.escalationRank,
        },
      },
    });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    console.error("[Officer Assigned GET] Error:", error);
    return NextResponse.json(
      { success: false, error: "Failed to load assigned reports" },
      { status: 500 }
    );
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const user = await requireOfficer();
    const raw = await request.json().catch(() => null);
    const parsed = OfficerUpdateSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        {
          success: false,
          error: parsed.error.errors.map((e) => e.message).join("; "),
        },
        { status: 400 }
      );
    }

    const { reportId, action, status, remarks, evidenceUrl } = parsed.data;
    const report = await prisma.report.findFirst({
      where: { OR: [{ id: reportId }, { trackingRef: reportId }] },
      include: {
        workOrders: true,
        categoryMaster: { select: { evidence_mode: true } },
        repairVerifications: { select: { id: true }, take: 1 },
      },
    });
    if (!report) {
      return NextResponse.json({ success: false, error: "Report not found" }, { status: 404 });
    }

    // Strict active assignment verification (prevents unauthorized updates or post-revocation writes)
    const officerWos = report.workOrders.filter((wo) => wo.assignedOfficerId === user.id);
    const isAssigned =
      isAdminRole(user.role) ||
      report.assignedOfficerId === user.id ||
      officerWos.length > 0;
    if (!isAssigned) {
      return NextResponse.json(
        { success: false, error: "Forbidden: this report is not assigned to you." },
        { status: 403 }
      );
    }

    // Prevent officers whose assigned work order(s) are still BLOCKED from acting prematurely
    if (
      !isAdminRole(user.role) &&
      report.assignedOfficerId !== user.id &&
      officerWos.length > 0 &&
      officerWos.every((wo) => wo.status === "BLOCKED") &&
      action !== "REQUEST_INFO"
    ) {
      return NextResponse.json(
        {
          success: false,
          error:
            "Your assigned work order is currently BLOCKED until prerequisite department tasks are completed.",
        },
        { status: 409 }
      );
    }

    // V3+ policy evidence_mode enforcement on completion submission
    if (action === "SUBMIT_COMPLETION") {
      const evidenceMode = (report.categoryMaster?.evidence_mode || "default").toLowerCase();
      if (
        evidenceMode === "before_after" &&
        !evidenceUrl &&
        report.repairVerifications.length === 0
      ) {
        return NextResponse.json(
          {
            success: false,
            error:
              "Active policy requires before-and-after photo evidence (evidence_mode=before_after). Please attach an after-repair photo before submitting completion.",
          },
          { status: 400 }
        );
      }
      if (evidenceMode === "officer_note" && remarks.trim().length < 10) {
        return NextResponse.json(
          {
            success: false,
            error:
              "Active policy requires a descriptive officer work note (evidence_mode=officer_note, at least 10 characters).",
          },
          { status: 400 }
        );
      }
    }

    const now = new Date();
    const nextStatus =
      action === "SUBMIT_COMPLETION"
        ? "UNDER_REVIEW"
        : action === "REQUEST_INFO"
          ? report.status
          : status ?? "IN_PROGRESS";

    const updated = await prisma.$transaction(async (tx) => {
      const repUpdate: Record<string, unknown> = {
        status: nextStatus,
        ...(action === "SUBMIT_COMPLETION" ? { needsManualReview: true } : {}),
        ...(action === "REQUEST_INFO" ? { awaitingCitizenSince: now } : {}),
      };

      const saved = await tx.report.update({
        where: { id: report.id },
        data: repUpdate,
      });

      const notePrefix =
        action === "SUBMIT_COMPLETION"
          ? "OFFICER_COMPLETION_SUBMITTED"
          : action === "REQUEST_INFO"
            ? "OFFICER_INFO_REQUEST"
            : "OFFICER_PROGRESS_UPDATE";

      await tx.statusUpdate.create({
        data: {
          reportId: report.id,
          status: nextStatus,
          actor: "HUMAN_OFFICER",
          note:
            action === "REQUEST_INFO"
              ? `Additional info requested by officer: ${remarks}`
              : `${remarks}${evidenceUrl ? ` [Evidence: ${evidenceUrl}]` : ""}`,
        },
      });

      await tx.auditLog.create({
        data: {
          grievanceId: report.id,
          actor: "HUMAN_OFFICER",
          userId: user.id,
          action: notePrefix,
          reasoning: remarks,
          metadata: JSON.stringify({
            evidenceUrl: evidenceUrl ?? null,
            nextStatus,
          }),
        },
      });

      // Mark meaningful progress on officer's active non-blocked work orders (used by Ext 03 loop detector)
      if (action === "UPDATE_PROGRESS" || action === "SUBMIT_COMPLETION") {
        await tx.workOrder.updateMany({
          where: {
            reportId: report.id,
            assignedOfficerId: user.id,
            status: { not: "BLOCKED" },
          },
          data: {
            meaningfulProgress: true,
            progressNote: remarks,
            status:
              action === "SUBMIT_COMPLETION"
                ? "AWAITING_VERIFICATION"
                : "IN_PROGRESS",
          },
        });
      }

      return saved;
    });

    emitOverviewChange(
      action === "SUBMIT_COMPLETION" ? "EVIDENCE_SUBMITTED" : "REPORT_UPDATED",
      report.id
    );

    // Non-blocking post-commit Gmail SMTP notification to citizen
    const photoSuffix = evidenceUrl ? " Repair photo attached." : "";
    const citizenNote =
      action === "SUBMIT_COMPLETION"
        ? `An officer submitted completion work for verification: ${remarks}.${photoSuffix}`
        : action === "REQUEST_INFO"
          ? `An officer requested additional information: ${remarks}`
          : `Officer progress update: ${remarks}.${photoSuffix}`;

    await settleEmailWithTimeout(
      dispatchLiveCitizenEmail({
        reportId: report.id,
        status: nextStatus,
        note: citizenNote,
      }),
      6_000
    );

    return NextResponse.json({
      success: true,
      data: updated,
    });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    console.error("[Officer Assigned PATCH] Error:", error);
    return NextResponse.json(
      { success: false, error: "Failed to update assigned report" },
      { status: 500 }
    );
  }
}
