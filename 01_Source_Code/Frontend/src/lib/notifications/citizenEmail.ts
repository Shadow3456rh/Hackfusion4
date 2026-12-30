import { prisma } from "@/lib/db/prisma";
import {
  isDeliverableCitizenEmail,
  sendGmailNotificationEmail,
  type SendEmailResult,
} from "./smtp";

export interface DispatchCitizenEmailParams {
  reportId: string;
  notificationId?: string | null;
  status: string;
  note?: string | null;
  isNewSubmission?: boolean;
}

/**
 * Dispatches a live Gmail SMTP notification for a citizen's grievance update
 * after database state changes commit, without blocking or failing the core API response.
 */
export async function dispatchLiveCitizenEmail(
  params: DispatchCitizenEmailParams
): Promise<SendEmailResult> {
  try {
    const report = await prisma.report.findUnique({
      where: { id: params.reportId },
      include: {
        citizenIdentity: true,
        department: true,
      },
    });

    if (!report) {
      return { sent: false, skippedReason: "Report not found." };
    }

    let citizenEmail = report.citizenIdentity?.email ?? null;
    if (!citizenEmail && report.userId) {
      const profile = await prisma.profile
        .findUnique({
          where: { id: report.userId },
          select: { email: true },
        })
        .catch(() => null);
      citizenEmail = profile?.email ?? null;
    }

    if (!isDeliverableCitizenEmail(citizenEmail)) {
      return {
        sent: false,
        skippedReason: "No deliverable citizen email available.",
      };
    }

    const result = await sendGmailNotificationEmail({
      to: citizenEmail,
      trackingRef: report.trackingRef,
      status: params.status || report.status,
      category: report.category,
      note: params.note,
      departmentName: report.department?.department_name ?? null,
      slaDueAt: report.slaDueAt,
      identityHidden: report.identityHidden,
      isNewSubmission: params.isNewSubmission,
    });

    if (result.sent) {
      if (params.notificationId) {
        await prisma.notification
          .update({
            where: { id: params.notificationId },
            data: {
              status: "SENT",
              sentAt: new Date(),
              isRealContact: true,
            },
          })
          .catch(() => {});
      } else {
        const latestEmailNotif = await prisma.notification.findFirst({
          where: {
            reportId: report.id,
            channel: "MOCK_EMAIL",
          },
          orderBy: { createdAt: "desc" },
        });
        if (latestEmailNotif) {
          await prisma.notification
            .update({
              where: { id: latestEmailNotif.id },
              data: {
                status: "SENT",
                sentAt: new Date(),
                isRealContact: true,
              },
            })
            .catch(() => {});
        }
      }
    }

    return result;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.warn("[CitizenEmail] Live email dispatch failed:", message);
    return { sent: false, error: message };
  }
}
