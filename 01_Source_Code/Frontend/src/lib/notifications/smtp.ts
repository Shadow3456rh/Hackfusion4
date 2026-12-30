import nodemailer, { type Transporter } from "nodemailer";
import { maskFieldValue } from "@/lib/privacy/identity";

export interface SmtpConfig {
  enabled: boolean;
  host: string;
  port: number;
  secure: boolean;
  user?: string;
  pass?: string;
  from?: string;
}

export interface SendEmailPayload {
  to: string;
  trackingRef: string;
  status: string;
  category: string;
  note?: string | null;
  departmentName?: string | null;
  slaDueAt?: Date | string | null;
  identityHidden?: boolean;
  isNewSubmission?: boolean;
  recipientRole?: "citizen" | "officer";
  subjectPrefix?: string;
  actionPath?: string;
  transporterOverride?: {
    sendMail: (mail: {
      from: string;
      to: string;
      subject: string;
      text: string;
      html: string;
    }) => Promise<{ messageId?: string }>;
  };
}

export interface SendEmailResult {
  sent: boolean;
  messageId?: string;
  skippedReason?: string;
  error?: string;
}

const SYNTHETIC_DOMAINS = [
  ".local",
  ".test",
  ".invalid",
  ".example",
  "@example.com",
  "@example.org",
  "@example.net",
  "@mock.civitas.local",
];

function cleanEnvVal(val: string | undefined): string | undefined {
  return val?.trim().replace(/^["']|["']$/g, "").trim() || undefined;
}

/**
 * Checks whether an email address is a real deliverable recipient rather than
 * a synthetic test/placeholder address.
 */
export function isDeliverableCitizenEmail(
  email: string | null | undefined
): email is string {
  if (!email) return false;
  const normalized = email.trim().toLowerCase();
  if (!normalized || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) {
    return false;
  }
  if (normalized.startsWith("protected-citizen+")) {
    return false;
  }
  return !SYNTHETIC_DOMAINS.some((suffix) => normalized.endsWith(suffix));
}

export function resolveSmtpConfig(
  env: Record<string, string | undefined> = process.env
): SmtpConfig {
  const host = cleanEnvVal(env.SMTP_HOST) || "smtp.gmail.com";
  const rawPort = Number(cleanEnvVal(env.SMTP_PORT) || 465);
  const port = Number.isFinite(rawPort) && rawPort > 0 ? rawPort : 465;
  const secureEnv = cleanEnvVal(env.SMTP_SECURE);
  const secure = secureEnv ? secureEnv === "true" : port === 465;
  const user = cleanEnvVal(env.SMTP_USER);
  // Google App Passwords are often copied with spaces; remove spaces cleanly
  const rawPass = cleanEnvVal(env.SMTP_PASS);
  const pass = rawPass ? rawPass.replace(/\s+/g, "") : undefined;
  const from =
    cleanEnvVal(env.SMTP_FROM) || (user ? `Civitas Lens <${user}>` : undefined);

  return {
    enabled: Boolean(user && pass),
    host,
    port,
    secure,
    user,
    pass,
    from,
  };
}

let cachedTransporter: {
  cacheKey: string;
  transporter: Transporter;
} | null = null;

function getOrCreateTransporter(cfg: SmtpConfig): Transporter {
  const cacheKey = `${cfg.host}|${cfg.port}|${cfg.secure}|${cfg.user}`;
  if (cachedTransporter && cachedTransporter.cacheKey === cacheKey) {
    return cachedTransporter.transporter;
  }
  const transporter = nodemailer.createTransport({
    host: cfg.host,
    port: cfg.port,
    secure: cfg.secure,
    connectionTimeout: 5_000,
    greetingTimeout: 5_000,
    socketTimeout: 8_000,
    auth: {
      user: cfg.user!,
      pass: cfg.pass!,
    },
  });
  cachedTransporter = { cacheKey, transporter };
  return transporter;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function formatStatusLabel(status: string): string {
  return status.replace(/_/g, " ").trim() || "UPDATED";
}

interface TrackingMilestoneMeta {
  stepIndex: number; // 0..4, or -1 for REJECTED
  stageLabel: string;
  headlineCitizen: string;
  headlineOfficer: string;
  nextStepCitizen: string;
  nextStepOfficer: string;
  badgeColor: string;
  badgeBg: string;
}

const TRACKING_STEPS = [
  "Submitted",
  "Under Review",
  "Assigned",
  "In Progress",
  "Resolved",
] as const;

function getTrackingMilestone(
  status: string,
  isNewSubmission?: boolean
): TrackingMilestoneMeta {
  const s = (status || "").trim().toUpperCase();
  if (s === "REJECTED") {
    return {
      stepIndex: -1,
      stageLabel: "Case Closed (Rejected)",
      headlineCitizen: "Update on your submitted report",
      headlineOfficer: "Grievance marked as rejected",
      nextStepCitizen:
        "Please review the reason below. If you have additional proof or believe this needs another look, you can submit a new report with clearer details.",
      nextStepOfficer:
        "This grievance is closed as rejected and no further field action is required.",
      badgeColor: "#B91C1C",
      badgeBg: "#FEE2E2",
    };
  }
  if (s === "RESOLVED" || s === "CLOSED") {
    return {
      stepIndex: 4,
      stageLabel: s === "CLOSED" ? "Closed" : "Resolved",
      headlineCitizen:
        s === "CLOSED"
          ? "Your issue has been closed"
          : "Great news — your issue is resolved!",
      headlineOfficer:
        s === "CLOSED"
          ? "Grievance closed and archived"
          : "Grievance marked resolved",
      nextStepCitizen:
        s === "CLOSED"
          ? "Thank you for helping improve your community. You can view the full resolution history anytime in My Reports."
          : "Please check the fix in your area. You can confirm the resolution or reopen the case from My Reports if the problem persists.",
      nextStepOfficer:
        "All resolution actions are logged. No further field action is required unless reopened.",
      badgeColor: "#065F46",
      badgeBg: "#D1FAE5",
    };
  }
  if (s === "IN_PROGRESS" || s === "REOPENED" || s === "ESCALATED") {
    return {
      stepIndex: 3,
      stageLabel:
        s === "REOPENED"
          ? "Reopened"
          : s === "ESCALATED"
            ? "Escalated"
            : "In Progress",
      headlineCitizen:
        s === "REOPENED"
          ? "Your report has been reopened"
          : s === "ESCALATED"
            ? "Your report has been escalated for priority action"
            : "Work is now in progress on your issue",
      headlineOfficer:
        s === "ESCALATED"
          ? "Priority escalation requires attention"
          : "Active field work in progress",
      nextStepCitizen:
        "Our field team is actively working on this issue. We will send another update as soon as completion evidence is ready.",
      nextStepOfficer:
        "Record progress updates and attach real after-repair photos in the Officer Portal before submitting for verification.",
      badgeColor: "#0F766E",
      badgeBg: "#CCFBF1",
    };
  }
  if (s === "ACKNOWLEDGED") {
    return {
      stepIndex: 2,
      stageLabel: "Assigned",
      headlineCitizen: "An officer has been assigned to your case",
      headlineOfficer: "New action awaiting field dispatch",
      nextStepCitizen:
        "The responsible department has accepted your report and assigned a field officer. You will be notified as soon as work begins.",
      nextStepOfficer:
        "Review the scope, location, and SLA deadline in the Officer Portal, then update progress when work starts.",
      badgeColor: "#1D4ED8",
      badgeBg: "#DBEAFE",
    };
  }
  if (s === "UNDER_REVIEW") {
    return {
      stepIndex: isNewSubmission ? 0 : 1,
      stageLabel: isNewSubmission ? "Received" : "Under Review",
      headlineCitizen: isNewSubmission
        ? "We've received your report"
        : "Your report is under review",
      headlineOfficer: "Review & verification update",
      nextStepCitizen:
        "A municipal reviewer is checking the details and routing your complaint to the right department team.",
      nextStepOfficer:
        "Check verification notes and any pending prerequisite work orders in the Officer Portal.",
      badgeColor: "#C2410C",
      badgeBg: "#FFEDD5",
    };
  }
  return {
    stepIndex: 0,
    stageLabel: "Submitted",
    headlineCitizen: "We've received your report",
    headlineOfficer: "New grievance logged",
    nextStepCitizen:
      "Your complaint is logged in our system and queued for verification. We'll email you at every step until it's resolved.",
    nextStepOfficer:
      "Monitor the Officer Portal for assignment and task readiness updates.",
    badgeColor: "#C2410C",
    badgeBg: "#FFEDD5",
  };
}

function renderEmailProgressTrackerText(stepIndex: number): string {
  if (stepIndex < 0) {
    return "Status: [x] Case Closed (Rejected)";
  }
  return TRACKING_STEPS.map((label, idx) => {
    if (idx < stepIndex) return `[✓] ${label}`;
    if (idx === stepIndex) return `[●] ${label} (Current)`;
    return `[ ] ${label}`;
  }).join("  ->  ");
}

const TRACKING_STEP_SUBTITLES = [
  "Complaint logged with tracking ID",
  "Verified & matched to local policy",
  "Routed to responsible officer",
  "Field team actively working on fix",
  "Issue fixed & resolution logged",
] as const;

function wrapResponsiveEmailDocument(params: {
  title: string;
  preheader: string;
  bgColor: string;
  bodyHtml: string;
}): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="x-apple-disable-message-reformatting" />
  <meta http-equiv="X-UA-Compatible" content="IE=edge" />
  <title>${escapeHtml(params.title)}</title>
  <style>
    body, table, td { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; }
    @media only screen and (max-width: 520px) {
      .cl-outer { padding: 10px 6px !important; }
      .cl-card { border-radius: 14px !important; }
      .cl-header { padding: 18px 16px !important; }
      .cl-header-title { font-size: 18px !important; line-height: 1.28 !important; }
      .cl-body { padding: 18px 16px !important; font-size: 14px !important; }
      .cl-detail-cell { display: block !important; width: 100% !important; box-sizing: border-box !important; padding: 3px 14px !important; border-bottom: none !important; }
      .cl-detail-label { padding-top: 10px !important; padding-bottom: 1px !important; font-size: 11px !important; text-transform: uppercase !important; letter-spacing: 0.04em !important; }
      .cl-detail-value { padding-top: 0 !important; padding-bottom: 10px !important; border-bottom: 1px solid #F1E5D8 !important; font-size: 13px !important; }
      .cl-officer-val { border-bottom-color: #DBEAFE !important; }
      .cl-cta { display: block !important; width: 100% !important; box-sizing: border-box !important; text-align: center !important; padding: 14px 16px !important; }
    }
  </style>
</head>
<body style="margin:0;padding:0;background:${params.bgColor};-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all;">${escapeHtml(params.preheader)}</div>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;border-collapse:collapse;background:${params.bgColor};">
    <tr>
      <td class="cl-outer" align="center" style="padding:20px 12px;">
        ${params.bodyHtml}
      </td>
    </tr>
  </table>
</body>
</html>`;
}

function renderEmailProgressTrackerHtml(
  stepIndex: number,
  activeColor: string
): string {
  if (stepIndex < 0) {
    return `
      <div style="margin:0 0 18px;padding:14px 16px;border-radius:12px;background:#FEF2F2;border:1px solid #FECACA;text-align:center;">
        <span style="display:inline-block;padding:4px 12px;border-radius:999px;background:#DC2626;color:#FFFFFF;font-size:11px;font-weight:700;letter-spacing:0.05em;text-transform:uppercase;">Case Rejected / Closed</span>
      </div>`;
  }

  const totalSteps = TRACKING_STEPS.length;
  const pct = Math.round(((stepIndex + 1) / totalSteps) * 100);

  const rows = TRACKING_STEPS.map((label, idx) => {
    const isDone = idx < stepIndex;
    const isCurrent = idx === stepIndex;
    const isLast = idx === totalSteps - 1;
    const circleBg = isDone ? "#119B78" : isCurrent ? activeColor : "#E5E7EB";
    const circleText = isDone || isCurrent ? "#FFFFFF" : "#6B7280";
    const symbol = isDone ? "&#10003;" : isCurrent ? "&#9679;" : String(idx + 1);
    const lineColor = idx < stepIndex ? "#119B78" : "#E5E7EB";
    const titleColor = isCurrent ? activeColor : isDone ? "#111827" : "#9CA3AF";
    const subtitleColor = isCurrent ? "#374151" : isDone ? "#6B7280" : "#B0B7C3";

    return `
      <tr>
        <td style="width:34px;vertical-align:top;padding:0;text-align:center;">
          <div style="width:24px;height:24px;line-height:24px;border-radius:50%;background:${circleBg};color:${circleText};font-size:12px;font-weight:700;margin:0 auto;${
            isCurrent ? `box-shadow:0 0 0 3px ${activeColor}26;` : ""
          }">${symbol}</div>
          ${
            !isLast
              ? `<div style="width:2px;height:20px;background:${lineColor};margin:3px auto;"></div>`
              : ""
          }
        </td>
        <td style="vertical-align:top;padding:2px 0 ${isLast ? "0" : "10px"} 10px;">
          <div style="font-size:13px;line-height:1.3;font-weight:${isCurrent || isDone ? "700" : "500"};color:${titleColor};">
            ${escapeHtml(label)}
            ${
              isCurrent
                ? ` <span style="display:inline-block;margin-left:6px;padding:1px 7px;border-radius:999px;background:${activeColor}1A;color:${activeColor};font-size:9px;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;vertical-align:middle;">Current</span>`
                : isDone
                  ? ` <span style="display:inline-block;margin-left:6px;color:#119B78;font-size:10px;font-weight:700;">Done</span>`
                  : ""
            }
          </div>
          <div style="font-size:11px;line-height:1.35;color:${subtitleColor};margin-top:2px;">${escapeHtml(TRACKING_STEP_SUBTITLES[idx])}</div>
        </td>
      </tr>`;
  }).join("");

  return `
    <div style="margin:0 0 18px;padding:16px 14px;border-radius:12px;background:#F9FAFB;border:1px solid #E5E7EB;">
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;border-collapse:collapse;margin-bottom:10px;">
        <tr>
          <td style="font-size:10px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:#6B7280;">Live Case Progress</td>
          <td align="right" style="font-size:11px;font-weight:700;color:${activeColor};">Step ${stepIndex + 1} of ${totalSteps}</td>
        </tr>
      </table>
      <div style="width:100%;height:6px;background:#E5E7EB;border-radius:999px;overflow:hidden;margin-bottom:14px;">
        <div style="width:${pct}%;height:6px;background:${stepIndex >= 4 ? "#119B78" : activeColor};border-radius:999px;"></div>
      </div>
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;border-collapse:collapse;">
        ${rows}
      </table>
    </div>`;
}

export function buildCitizenStatusEmailContent(
  payload: Pick<
    SendEmailPayload,
    | "trackingRef"
    | "status"
    | "category"
    | "note"
    | "departmentName"
    | "slaDueAt"
    | "identityHidden"
    | "isNewSubmission"
    | "subjectPrefix"
    | "actionPath"
    | "to"
  >,
  appBaseUrl?: string
): { subject: string; text: string; html: string } {
  const statusLabel = formatStatusLabel(payload.status);
  const milestone = getTrackingMilestone(payload.status, payload.isNewSubmission);
  const subjectPrefix =
    payload.subjectPrefix?.trim() ||
    (payload.isNewSubmission
      ? `Grievance Registered (${payload.trackingRef})`
      : `Case Update (${payload.trackingRef}): ${statusLabel}`);
  const subject = `[Civitas Lens] ${subjectPrefix}`;

  const safeNote =
    payload.note?.trim() ||
    (payload.isNewSubmission
      ? "Your grievance has been logged and queued for department action."
      : `Your grievance status is now ${statusLabel}.`);

  const slaText = payload.slaDueAt
    ? new Date(payload.slaDueAt).toLocaleDateString("en-IN", {
        day: "numeric",
        month: "short",
        year: "numeric",
      })
    : null;

  const trackUrl = appBaseUrl
    ? `${appBaseUrl.replace(/\/+$/, "")}${payload.actionPath || "/my-reports"}?ref=${encodeURIComponent(payload.trackingRef)}`
    : null;

  const greeting = payload.identityHidden
    ? `Hello (${maskFieldValue(payload.to, "email") || "Protected Citizen"}),`
    : "Hello,";

  const preheader = [
    milestone.stepIndex >= 0 ? `Step ${milestone.stepIndex + 1} of 5` : "Closed",
    statusLabel,
    payload.departmentName || null,
    slaText ? `Target ${slaText}` : null,
  ]
    .filter(Boolean)
    .join(" · ");

  const textLines = [
    greeting,
    "",
    milestone.headlineCitizen,
    "",
    renderEmailProgressTrackerText(milestone.stepIndex),
    "",
    `Tracking Reference: ${payload.trackingRef}`,
    `Category: ${payload.category}`,
    `Current Status: ${statusLabel}`,
    payload.departmentName ? `Department: ${payload.departmentName}` : null,
    slaText ? `Target SLA Resolution Date: ${slaText}` : null,
    "",
    `Latest Update: ${safeNote}`,
    `What happens next: ${milestone.nextStepCitizen}`,
    trackUrl ? `Track live status: ${trackUrl}` : null,
    "",
    "— Civitas Lens Automated Redressal Portal",
  ].filter((line): line is string => line !== null);

  const bodyHtml = `
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" class="cl-card" style="max-width:580px;width:100%;border-collapse:collapse;background:#FFFFFF;border:1px solid #E5E7EB;border-radius:16px;overflow:hidden;box-shadow:0 4px 16px rgba(15,23,42,0.06);">
      <tr>
        <td class="cl-header" style="background:linear-gradient(135deg,#EA580C 0%,#F97316 100%);background-color:#EA580C;color:#FFFFFF;padding:22px 24px;">
          <div style="font-size:11px;font-weight:700;letter-spacing:0.1em;text-transform:uppercase;opacity:0.92;">Civitas Lens · Case Tracker</div>
          <h2 class="cl-header-title" style="margin:6px 0 6px;font-size:21px;line-height:1.28;font-weight:700;color:#FFFFFF;">${escapeHtml(milestone.headlineCitizen)}</h2>
          <div style="display:inline-block;padding:3px 10px;border-radius:999px;background:rgba(255,255,255,0.2);font-size:12px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;color:#FFFFFF;word-break:break-word;">${escapeHtml(payload.trackingRef)}</div>
        </td>
      </tr>
      <tr>
        <td class="cl-body" style="padding:22px 24px;color:#1F2937;font-size:14px;line-height:1.58;">
          <p style="margin:0 0 16px;">${escapeHtml(greeting)} ${escapeHtml(
            payload.isNewSubmission
              ? "thank you for reporting this civic issue. Follow your live case progress below:"
              : "here is the latest update on your submitted complaint:"
          )}</p>

          ${renderEmailProgressTrackerHtml(milestone.stepIndex, "#EA580C")}

          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;border-collapse:collapse;background:#FFFBF5;border:1px solid #FED7AA;border-radius:12px;overflow:hidden;margin-bottom:16px;">
            <tr>
              <td class="cl-detail-cell cl-detail-label" style="padding:10px 14px;border-bottom:1px solid #FFEDD5;color:#6B7280;font-size:12px;width:42%;">Tracking Reference</td>
              <td class="cl-detail-cell cl-detail-value" style="padding:10px 14px;border-bottom:1px solid #FFEDD5;font-weight:700;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;color:#111827;font-size:13px;word-break:break-word;">${escapeHtml(payload.trackingRef)}</td>
            </tr>
            <tr>
              <td class="cl-detail-cell cl-detail-label" style="padding:10px 14px;border-bottom:1px solid #FFEDD5;color:#6B7280;font-size:12px;">Issue Category</td>
              <td class="cl-detail-cell cl-detail-value" style="padding:10px 14px;border-bottom:1px solid #FFEDD5;font-weight:600;color:#111827;font-size:13px;word-break:break-word;">${escapeHtml(payload.category)}</td>
            </tr>
            <tr>
              <td class="cl-detail-cell cl-detail-label" style="padding:10px 14px;${payload.departmentName || slaText ? "border-bottom:1px solid #FFEDD5;" : ""}color:#6B7280;font-size:12px;">Current Status</td>
              <td class="cl-detail-cell cl-detail-value" style="padding:10px 14px;${payload.departmentName || slaText ? "border-bottom:1px solid #FFEDD5;" : ""}">
                <span style="display:inline-block;padding:3px 10px;border-radius:999px;background:${milestone.badgeBg};color:${milestone.badgeColor};font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.03em;">${escapeHtml(statusLabel)}</span>
              </td>
            </tr>
            ${
              payload.departmentName
                ? `<tr>
                    <td class="cl-detail-cell cl-detail-label" style="padding:10px 14px;${slaText ? "border-bottom:1px solid #FFEDD5;" : ""}color:#6B7280;font-size:12px;">Assigned Department</td>
                    <td class="cl-detail-cell cl-detail-value" style="padding:10px 14px;${slaText ? "border-bottom:1px solid #FFEDD5;" : ""}font-weight:600;color:#111827;font-size:13px;word-break:break-word;">${escapeHtml(payload.departmentName)}</td>
                  </tr>`
                : ""
            }
            ${
              slaText
                ? `<tr>
                    <td class="cl-detail-cell cl-detail-label" style="padding:10px 14px;color:#6B7280;font-size:12px;">Estimated Resolution By</td>
                    <td class="cl-detail-cell cl-detail-value" style="padding:10px 14px;font-weight:700;color:#111827;font-size:13px;">${escapeHtml(slaText)}</td>
                  </tr>`
                : ""
            }
          </table>

          <div style="padding:14px 16px;background:#F9FAFB;border-left:4px solid #EA580C;border-radius:8px;margin-bottom:14px;">
            <div style="font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:0.07em;color:#6B7280;margin-bottom:4px;">Latest Update</div>
            <div style="color:#111827;font-size:14px;line-height:1.5;word-break:break-word;">${escapeHtml(safeNote)}</div>
          </div>

          <div style="padding:12px 16px;background:#EFF6FF;border:1px solid #DBEAFE;border-radius:10px;margin-bottom:20px;">
            <div style="font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:0.06em;color:#1E40AF;margin-bottom:3px;">What happens next?</div>
            <div style="color:#1E3A8A;font-size:13px;line-height:1.48;">${escapeHtml(milestone.nextStepCitizen)}</div>
          </div>

          ${
            trackUrl
              ? `<div style="text-align:center;margin:0 0 18px;">
                  <a href="${escapeHtml(trackUrl)}" class="cl-cta" style="display:inline-block;background:#EA580C;color:#FFFFFF;text-decoration:none;padding:13px 28px;border-radius:999px;font-size:14px;font-weight:700;line-height:1.2;">Track Live Status &rarr;</a>
                </div>`
              : ""
          }

          <div style="border-top:1px solid #E5E7EB;padding-top:14px;font-size:12px;color:#6B7280;text-align:center;line-height:1.45;">
            Automated update from <strong>Civitas Lens</strong> · Case ${escapeHtml(payload.trackingRef)}
          </div>
        </td>
      </tr>
    </table>`;

  const html = wrapResponsiveEmailDocument({
    title: subject,
    preheader,
    bgColor: "#F3F4F6",
    bodyHtml,
  });

  return {
    subject,
    text: textLines.join("\n"),
    html,
  };
}

export function buildOfficerEmailContent(
  payload: Pick<
    SendEmailPayload,
    | "trackingRef"
    | "status"
    | "category"
    | "note"
    | "departmentName"
    | "slaDueAt"
    | "subjectPrefix"
    | "actionPath"
  >,
  appBaseUrl?: string
): { subject: string; text: string; html: string } {
  const statusLabel = formatStatusLabel(payload.status);
  const milestone = getTrackingMilestone(payload.status, false);
  const subjectPrefix =
    payload.subjectPrefix?.trim() ||
    `Officer Update (${payload.trackingRef}): ${statusLabel}`;
  const subject = `[Civitas Lens] ${subjectPrefix}`;

  const safeNote =
    payload.note?.trim() ||
    `Action or status update recorded for assigned grievance ${payload.trackingRef}.`;

  const slaText = payload.slaDueAt
    ? new Date(payload.slaDueAt).toLocaleDateString("en-IN", {
        day: "numeric",
        month: "short",
        year: "numeric",
      })
    : null;

  const portalUrl = appBaseUrl
    ? `${appBaseUrl.replace(/\/+$/, "")}${payload.actionPath || "/officer"}?ref=${encodeURIComponent(payload.trackingRef)}`
    : null;

  const preheader = [
    milestone.stepIndex >= 0 ? `Step ${milestone.stepIndex + 1} of 5` : "Closed",
    statusLabel,
    payload.departmentName || null,
    slaText ? `SLA ${slaText}` : null,
  ]
    .filter(Boolean)
    .join(" · ");

  const textLines = [
    "Hello Officer,",
    "",
    milestone.headlineOfficer,
    "",
    renderEmailProgressTrackerText(milestone.stepIndex),
    "",
    `Tracking Reference: ${payload.trackingRef}`,
    `Category: ${payload.category}`,
    `Current Status: ${statusLabel}`,
    payload.departmentName ? `Department: ${payload.departmentName}` : null,
    slaText ? `Target SLA Resolution Date: ${slaText}` : null,
    "",
    `Action Details: ${safeNote}`,
    `What happens next: ${milestone.nextStepOfficer}`,
    portalUrl ? `Open Officer Portal: ${portalUrl}` : null,
    "",
    "— Civitas Lens Operations Dispatch",
  ].filter((line): line is string => line !== null);

  const bodyHtml = `
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" class="cl-card" style="max-width:580px;width:100%;border-collapse:collapse;background:#FFFFFF;border:1px solid #CBD5E1;border-radius:16px;overflow:hidden;box-shadow:0 4px 16px rgba(16,43,78,0.08);">
      <tr>
        <td class="cl-header" style="background:linear-gradient(135deg,#102B4E 0%,#087F83 100%);background-color:#102B4E;color:#FFFFFF;padding:22px 24px;">
          <div style="font-size:11px;font-weight:700;letter-spacing:0.1em;text-transform:uppercase;opacity:0.88;">Civitas Lens · Officer Dispatch</div>
          <h2 class="cl-header-title" style="margin:6px 0 6px;font-size:19px;line-height:1.28;font-weight:700;color:#FFFFFF;">${escapeHtml(subjectPrefix)}</h2>
          <div style="display:inline-block;padding:3px 10px;border-radius:999px;background:rgba(255,255,255,0.18);font-size:12px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;color:#FFFFFF;word-break:break-word;">${escapeHtml(payload.trackingRef)}</div>
        </td>
      </tr>
      <tr>
        <td class="cl-body" style="padding:22px 24px;color:#1F2937;font-size:14px;line-height:1.58;">
          <p style="margin:0 0 16px;">Hello Officer, there is an operational update on your assigned case <strong>${escapeHtml(payload.trackingRef)}</strong>.</p>

          ${renderEmailProgressTrackerHtml(milestone.stepIndex, "#102B4E")}

          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;border-collapse:collapse;background:#F0F7FF;border:1px solid #BFDBFE;border-radius:12px;overflow:hidden;margin-bottom:16px;">
            <tr>
              <td class="cl-detail-cell cl-detail-label" style="padding:10px 14px;border-bottom:1px solid #DBEAFE;color:#475569;font-size:12px;width:42%;">Tracking Reference</td>
              <td class="cl-detail-cell cl-detail-value cl-officer-val" style="padding:10px 14px;border-bottom:1px solid #DBEAFE;font-weight:700;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;color:#102B4E;font-size:13px;word-break:break-word;">${escapeHtml(payload.trackingRef)}</td>
            </tr>
            <tr>
              <td class="cl-detail-cell cl-detail-label" style="padding:10px 14px;border-bottom:1px solid #DBEAFE;color:#475569;font-size:12px;">Issue Category</td>
              <td class="cl-detail-cell cl-detail-value cl-officer-val" style="padding:10px 14px;border-bottom:1px solid #DBEAFE;font-weight:600;color:#0F172A;font-size:13px;word-break:break-word;">${escapeHtml(payload.category)}</td>
            </tr>
            <tr>
              <td class="cl-detail-cell cl-detail-label" style="padding:10px 14px;${payload.departmentName || slaText ? "border-bottom:1px solid #DBEAFE;" : ""}color:#475569;font-size:12px;">Current Status</td>
              <td class="cl-detail-cell cl-detail-value cl-officer-val" style="padding:10px 14px;${payload.departmentName || slaText ? "border-bottom:1px solid #DBEAFE;" : ""}">
                <span style="display:inline-block;padding:3px 10px;border-radius:999px;background:${milestone.badgeBg};color:${milestone.badgeColor};font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.03em;">${escapeHtml(statusLabel)}</span>
              </td>
            </tr>
            ${
              payload.departmentName
                ? `<tr>
                    <td class="cl-detail-cell cl-detail-label" style="padding:10px 14px;${slaText ? "border-bottom:1px solid #DBEAFE;" : ""}color:#475569;font-size:12px;">Department</td>
                    <td class="cl-detail-cell cl-detail-value cl-officer-val" style="padding:10px 14px;${slaText ? "border-bottom:1px solid #DBEAFE;" : ""}font-weight:600;color:#0F172A;font-size:13px;word-break:break-word;">${escapeHtml(payload.departmentName)}</td>
                  </tr>`
                : ""
            }
            ${
              slaText
                ? `<tr>
                    <td class="cl-detail-cell cl-detail-label" style="padding:10px 14px;color:#475569;font-size:12px;">Target SLA Deadline</td>
                    <td class="cl-detail-cell cl-detail-value cl-officer-val" style="padding:10px 14px;font-weight:700;color:#0F172A;font-size:13px;">${escapeHtml(slaText)}</td>
                  </tr>`
                : ""
            }
          </table>

          <div style="padding:14px 16px;background:#F8FAFC;border-left:4px solid #102B4E;border-radius:8px;margin-bottom:14px;">
            <div style="font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:0.07em;color:#64748B;margin-bottom:4px;">Action Details</div>
            <div style="color:#0F172A;font-size:14px;line-height:1.5;word-break:break-word;">${escapeHtml(safeNote)}</div>
          </div>

          <div style="padding:12px 16px;background:#F0FDFA;border:1px solid #99F6E4;border-radius:10px;margin-bottom:20px;">
            <div style="font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:0.06em;color:#0F766E;margin-bottom:3px;">Next Operational Step</div>
            <div style="color:#115E59;font-size:13px;line-height:1.48;">${escapeHtml(milestone.nextStepOfficer)}</div>
          </div>

          ${
            portalUrl
              ? `<div style="text-align:center;margin:0 0 18px;">
                  <a href="${escapeHtml(portalUrl)}" class="cl-cta" style="display:inline-block;background:#102B4E;color:#FFFFFF;text-decoration:none;padding:13px 28px;border-radius:999px;font-size:14px;font-weight:700;line-height:1.2;">Open Officer Portal &rarr;</a>
                </div>`
              : ""
          }

          <div style="border-top:1px solid #E2E8F0;padding-top:14px;font-size:12px;color:#64748B;text-align:center;line-height:1.45;">
            Civitas Lens Operations Dispatch · Citizen contact details are omitted from email alerts.
          </div>
        </td>
      </tr>
    </table>`;

  const html = wrapResponsiveEmailDocument({
    title: subject,
    preheader,
    bgColor: "#F1F5F9",
    bodyHtml,
  });

  return {
    subject,
    text: textLines.join("\n"),
    html,
  };
}

/**
 * Sends a live status update email via Gmail SMTP when configured and recipient is deliverable.
 */
export async function sendGmailNotificationEmail(
  payload: SendEmailPayload,
  env: Record<string, string | undefined> = process.env
): Promise<SendEmailResult> {
  if (!isDeliverableCitizenEmail(payload.to)) {
    return {
      sent: false,
      skippedReason: "Recipient is a synthetic/mock or invalid address.",
    };
  }

  const cfg = resolveSmtpConfig(env);
  if (!cfg.enabled || !cfg.from) {
    return {
      sent: false,
      skippedReason: "SMTP_USER or SMTP_PASS is not configured.",
    };
  }

  const appBaseUrl =
    cleanEnvVal(env.NEXT_PUBLIC_APP_URL) ||
    cleanEnvVal(env.NEXT_PUBLIC_SITE_URL) ||
    cleanEnvVal(env.APP_URL);
  const content =
    payload.recipientRole === "officer"
      ? buildOfficerEmailContent(payload, appBaseUrl)
      : buildCitizenStatusEmailContent(payload, appBaseUrl);

  try {
    const transporter = payload.transporterOverride ?? getOrCreateTransporter(cfg);
    const info = await transporter.sendMail({
      from: cfg.from,
      to: payload.to,
      subject: content.subject,
      text: content.text,
      html: content.html,
    });

    return {
      sent: true,
      messageId: info.messageId,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.warn("[SMTP] Gmail send failed:", message);
    return {
      sent: false,
      error: message,
    };
  }
}

/**
 * Awaits an email dispatch promise with a hard upper bound so serverless runtimes
 * (e.g., Netlify Functions) don't freeze/kill SMTP mid-flight while never stalling
 * the HTTP response long enough to risk a 504 timeout.
 */
export async function settleEmailWithTimeout<T>(
  task: Promise<T>,
  timeoutMs = 6_000
): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeoutPromise = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), timeoutMs);
    });
    return await Promise.race([task, timeoutPromise]);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.warn("[SMTP] Bounded email dispatch failed:", message);
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}
