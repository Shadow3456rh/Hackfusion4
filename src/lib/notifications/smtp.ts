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

  const textLines = [
    greeting,
    "",
    payload.isNewSubmission
      ? `Your grievance ${payload.trackingRef} has been registered on Civitas Lens.`
      : `There is a live update on your grievance ${payload.trackingRef}.`,
    "",
    `Tracking Reference: ${payload.trackingRef}`,
    `Category: ${payload.category}`,
    `Current Status: ${statusLabel}`,
    payload.departmentName ? `Department: ${payload.departmentName}` : null,
    slaText ? `Target SLA Resolution Date: ${slaText}` : null,
    `Update Note: ${safeNote}`,
    trackUrl ? `Track live status: ${trackUrl}` : null,
    "",
    "— Civitas Lens Automated Redressal Portal",
  ].filter((line): line is string => line !== null);

  const html = `
  <div style="font-family:Segoe UI,Arial,sans-serif;max-width:600px;margin:0 auto;background:#ffffff;border:1px solid #e5e7eb;border-radius:12px;overflow:hidden;">
    <div style="background:#ea580c;color:#ffffff;padding:18px 24px;">
      <div style="font-size:12px;letter-spacing:0.08em;text-transform:uppercase;opacity:0.9;">Civitas Lens</div>
      <h2 style="margin:4px 0 0;font-size:18px;">${escapeHtml(subjectPrefix)}</h2>
    </div>
    <div style="padding:22px 24px;color:#1f2937;font-size:14px;line-height:1.6;">
      <p style="margin:0 0 12px;">${escapeHtml(greeting)}</p>
      <p style="margin:0 0 16px;">${escapeHtml(
        payload.isNewSubmission
          ? `Your grievance (${payload.trackingRef}) has been received and routed.`
          : `There is a new update on your grievance (${payload.trackingRef}).`
      )}</p>
      <table style="width:100%;border-collapse:collapse;background:#fff7ed;border:1px solid #fed7aa;border-radius:8px;margin-bottom:16px;">
        <tr><td style="padding:8px 12px;color:#6b7280;width:150px;">Tracking Ref</td><td style="padding:8px 12px;font-weight:700;font-family:monospace;">${escapeHtml(payload.trackingRef)}</td></tr>
        <tr><td style="padding:8px 12px;color:#6b7280;">Category</td><td style="padding:8px 12px;">${escapeHtml(payload.category)}</td></tr>
        <tr><td style="padding:8px 12px;color:#6b7280;">Current Status</td><td style="padding:8px 12px;font-weight:700;color:#c2410c;">${escapeHtml(statusLabel)}</td></tr>
        ${
          payload.departmentName
            ? `<tr><td style="padding:8px 12px;color:#6b7280;">Department</td><td style="padding:8px 12px;">${escapeHtml(payload.departmentName)}</td></tr>`
            : ""
        }
        ${
          slaText
            ? `<tr><td style="padding:8px 12px;color:#6b7280;">Target SLA Date</td><td style="padding:8px 12px;">${escapeHtml(slaText)}</td></tr>`
            : ""
        }
      </table>
      <div style="padding:12px 14px;background:#f9fafb;border-left:3px solid #ea580c;border-radius:4px;margin-bottom:16px;">
        <div style="font-size:11px;text-transform:uppercase;letter-spacing:0.05em;color:#6b7280;margin-bottom:4px;">Update Details</div>
        <div>${escapeHtml(safeNote)}</div>
      </div>
      ${
        trackUrl
          ? `<p style="margin:0 0 16px;"><a href="${escapeHtml(trackUrl)}" style="display:inline-block;background:#ea580c;color:#ffffff;text-decoration:none;padding:10px 18px;border-radius:8px;font-weight:600;">Track Case Status</a></p>`
          : ""
      }
      <p style="margin:0;font-size:12px;color:#6b7280;">Civitas Lens Grievance Redressal System</p>
    </div>
  </div>`.trim();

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

  const textLines = [
    "Hello Officer,",
    "",
    `There is an operational update for grievance ${payload.trackingRef}.`,
    "",
    `Tracking Reference: ${payload.trackingRef}`,
    `Category: ${payload.category}`,
    `Current Status: ${statusLabel}`,
    payload.departmentName ? `Department: ${payload.departmentName}` : null,
    slaText ? `Target SLA Resolution Date: ${slaText}` : null,
    `Details: ${safeNote}`,
    portalUrl ? `Open Officer Portal: ${portalUrl}` : null,
    "",
    "— Civitas Lens Operations Dispatch",
  ].filter((line): line is string => line !== null);

  const html = `
  <div style="font-family:Segoe UI,Arial,sans-serif;max-width:600px;margin:0 auto;background:#ffffff;border:1px solid #cbd5e1;border-radius:12px;overflow:hidden;">
    <div style="background:#102B4E;color:#ffffff;padding:18px 24px;">
      <div style="font-size:12px;letter-spacing:0.08em;text-transform:uppercase;opacity:0.85;">Civitas Lens · Officer Dispatch</div>
      <h2 style="margin:4px 0 0;font-size:18px;">${escapeHtml(subjectPrefix)}</h2>
    </div>
    <div style="padding:22px 24px;color:#1f2937;font-size:14px;line-height:1.6;">
      <p style="margin:0 0 12px;">Hello Officer,</p>
      <p style="margin:0 0 16px;">There is an operational update for grievance <strong>${escapeHtml(payload.trackingRef)}</strong>.</p>
      <table style="width:100%;border-collapse:collapse;background:#EAF3FF;border:1px solid #bfdbfe;border-radius:8px;margin-bottom:16px;">
        <tr><td style="padding:8px 12px;color:#475569;width:150px;">Tracking Ref</td><td style="padding:8px 12px;font-weight:700;font-family:monospace;color:#102B4E;">${escapeHtml(payload.trackingRef)}</td></tr>
        <tr><td style="padding:8px 12px;color:#475569;">Category</td><td style="padding:8px 12px;">${escapeHtml(payload.category)}</td></tr>
        <tr><td style="padding:8px 12px;color:#475569;">Current Status</td><td style="padding:8px 12px;font-weight:700;color:#087F83;">${escapeHtml(statusLabel)}</td></tr>
        ${
          payload.departmentName
            ? `<tr><td style="padding:8px 12px;color:#475569;">Department</td><td style="padding:8px 12px;">${escapeHtml(payload.departmentName)}</td></tr>`
            : ""
        }
        ${
          slaText
            ? `<tr><td style="padding:8px 12px;color:#475569;">Target SLA Date</td><td style="padding:8px 12px;">${escapeHtml(slaText)}</td></tr>`
            : ""
        }
      </table>
      <div style="padding:12px 14px;background:#f8fafc;border-left:3px solid #102B4E;border-radius:4px;margin-bottom:16px;">
        <div style="font-size:11px;text-transform:uppercase;letter-spacing:0.05em;color:#64748b;margin-bottom:4px;">Action Details</div>
        <div>${escapeHtml(safeNote)}</div>
      </div>
      ${
        portalUrl
          ? `<p style="margin:0 0 16px;"><a href="${escapeHtml(portalUrl)}" style="display:inline-block;background:#102B4E;color:#ffffff;text-decoration:none;padding:10px 18px;border-radius:8px;font-weight:600;">Open Officer Portal</a></p>`
          : ""
      }
      <p style="margin:0;font-size:12px;color:#64748b;">Civitas Lens Operations Dispatch · Citizen contact details are omitted from email alerts.</p>
    </div>
  </div>`.trim();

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
