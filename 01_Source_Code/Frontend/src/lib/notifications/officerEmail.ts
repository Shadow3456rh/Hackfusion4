import { prisma } from "@/lib/db/prisma";
import {
  isDeliverableCitizenEmail,
  sendGmailNotificationEmail,
  type SendEmailResult,
} from "./smtp";

export interface DispatchOfficerEmailParams {
  reportId: string;
  officerUserId?: string | null;
  officerEmail?: string | null;
  status: string;
  note: string;
  subjectPrefix?: string;
  departmentName?: string | null;
  slaDueAt?: Date | string | null;
}

/**
 * Dispatches a live Gmail SMTP notification to an officer mailbox after DB
 * state changes commit, without blocking or failing the core API response.
 * Citizen personal contact details are never included in officer emails.
 */
export async function dispatchLiveOfficerEmail(
  params: DispatchOfficerEmailParams
): Promise<SendEmailResult> {
  try {
    const report = await prisma.report.findUnique({
      where: { id: params.reportId },
      select: {
        id: true,
        trackingRef: true,
        category: true,
        status: true,
        slaDueAt: true,
        department: {
          select: { department_name: true },
        },
      },
    });

    if (!report) {
      return { sent: false, skippedReason: "Report not found." };
    }

    let targetEmail = params.officerEmail?.trim() || null;
    if (!targetEmail && params.officerUserId) {
      const profile = await prisma.profile
        .findUnique({
          where: { id: params.officerUserId },
          select: { email: true, isActive: true },
        })
        .catch(() => null);
      if (profile && profile.isActive !== false) {
        targetEmail = profile.email ?? null;
      }
    }

    if (!isDeliverableCitizenEmail(targetEmail)) {
      return {
        sent: false,
        skippedReason: "No deliverable officer email available.",
      };
    }

    const departmentName =
      params.departmentName ?? report.department?.department_name ?? null;
    const slaDueAt = params.slaDueAt ?? report.slaDueAt;
    const effectiveStatus = params.status || report.status;
    const subjectPrefix =
      params.subjectPrefix?.trim() ||
      `Officer Update (${report.trackingRef}): ${effectiveStatus.replace(/_/g, " ")}`;

    const result = await sendGmailNotificationEmail({
      to: targetEmail,
      trackingRef: report.trackingRef,
      status: effectiveStatus,
      category: report.category,
      note: params.note,
      departmentName,
      slaDueAt,
      recipientRole: "officer",
      subjectPrefix,
      actionPath: "/officer",
    });

    if (result.sent) {
      await prisma.notification
        .create({
          data: {
            reportId: report.id,
            trackingRef: report.trackingRef,
            channel: "EMAIL",
            recipient: targetEmail,
            subject: `[Civitas Lens] ${subjectPrefix}`,
            body: params.note,
            status: "SENT",
            sentAt: new Date(),
            identityMasked: false,
            isRealContact: true,
          },
        })
        .catch(() => {});
    }

    return result;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.warn("[OfficerEmail] Live dispatch error:", message);
    return { sent: false, error: message };
  }
}
