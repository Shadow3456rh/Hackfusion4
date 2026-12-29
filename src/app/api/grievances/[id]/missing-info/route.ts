import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db/prisma";
import { isStaffRole } from "@/lib/auth/roles";
import { authErrorResponse, requireUser } from "@/lib/auth/session";
import { submitMissingFieldResponses } from "@/lib/policy/engine";
import { dispatchLiveOfficerEmail } from "@/lib/notifications/officerEmail";
import { settleEmailWithTimeout } from "@/lib/notifications/smtp";

const SubmitSchema = z.object({
  responses: z.record(z.unknown()),
});

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requireUser();
    const { id } = await params;

    const report = await prisma.report.findFirst({
      where: { OR: [{ id }, { trackingRef: id }] },
      include: {
        missingInfoRequests: { orderBy: { createdAt: "asc" } },
      },
    });
    if (!report) {
      return NextResponse.json(
        { success: false, error: "Grievance report not found" },
        { status: 404 }
      );
    }
    if (!isStaffRole(user.role) && report.userId !== user.id) {
      return NextResponse.json(
        { success: false, error: "Forbidden: you do not have access to this report" },
        { status: 403 }
      );
    }

    return NextResponse.json({
      success: true,
      data: report.missingInfoRequests,
    });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    console.error("[Missing Info GET API] Error:", error);
    return NextResponse.json(
      { success: false, error: "Failed to load missing information requests" },
      { status: 500 }
    );
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requireUser();
    const { id } = await params;
    const raw = await request.json().catch(() => null);
    const parsed = SubmitSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        { success: false, error: "Please provide a valid responses object." },
        { status: 400 }
      );
    }

    const res = await submitMissingFieldResponses({
      reportIdOrRef: id,
      responses: parsed.data.responses,
      actor: {
        userId: user.id,
        email: user.email,
        role: user.role,
        isStaff: isStaffRole(user.role),
      },
    });

    if (!res.ok) {
      return NextResponse.json(
        {
          success: false,
          error: res.error,
          fieldErrors: "fieldErrors" in res ? res.fieldErrors : undefined,
        },
        { status: res.statusCode }
      );
    }

    if (res.report.assignedOfficerId) {
      await settleEmailWithTimeout(
        dispatchLiveOfficerEmail({
          reportId: res.report.id,
          officerUserId: res.report.assignedOfficerId,
          status: res.report.status,
          subjectPrefix: `Citizen Details Submitted (${res.report.trackingRef})`,
          slaDueAt: res.report.slaDueAt,
          note: `The citizen submitted ${res.resolvedCount} policy-required detail(s) for grievance ${res.report.trackingRef}. Review the updated case in the Officer Portal.`,
        }),
        6_000
      );
    }

    return NextResponse.json({
      success: true,
      data: {
        report: res.report,
        resolvedCount: res.resolvedCount,
      },
    });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    console.error("[Missing Info POST API] Error:", error);
    return NextResponse.json(
      { success: false, error: "Failed to submit missing information" },
      { status: 500 }
    );
  }
}
