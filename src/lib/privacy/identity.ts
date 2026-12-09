import { prisma } from "@/lib/db/prisma";

export interface RawIdentityInput {
  name?: string | null;
  phone?: string | null;
  email?: string | null;
}

export interface MaskedIdentity {
  name: string | null;
  phone: string | null;
  email: string | null;
  masked: boolean;
}

export function maskFieldValue(
  value: string | null | undefined,
  kind: "name" | "phone" | "email"
): string | null {
  if (!value || !value.trim()) return null;
  const trimmed = value.trim();

  if (kind === "phone") {
    const digits = trimmed.replace(/\D/g, "");
    const tail = digits.slice(-2) || "**";
    return `******${tail}`;
  }

  if (kind === "email") {
    const parts = trimmed.split("@");
    if (parts.length !== 2) return "[REDACTED_EMAIL]";
    const local = parts[0];
    return `${local.charAt(0) || "*"}***@${parts[1]}`;
  }

  return `${trimmed.charAt(0) || "*"}***`;
}

/**
 * Masks citizen identity fields (name, phone, email).
 */
export function maskIdentity(identity: RawIdentityInput | null | undefined): MaskedIdentity {
  if (!identity) {
    return { name: null, phone: null, email: null, masked: true };
  }
  return {
    name: maskFieldValue(identity.name, "name"),
    phone: maskFieldValue(identity.phone, "phone"),
    email: maskFieldValue(identity.email, "email"),
    masked: true,
  };
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Scrubs any known raw identity values (name, phone, email) from free text
 * when identityHidden is true.
 */
export function scrubIdentityFromText(
  text: string | null | undefined,
  identity?: RawIdentityInput | null
): string | null {
  if (text == null) return null;
  let result = text;

  if (identity?.email && identity.email.trim()) {
    result = result.replace(
      new RegExp(escapeRegExp(identity.email.trim()), "gi"),
      maskFieldValue(identity.email, "email") || "[REDACTED_EMAIL]"
    );
  }
  if (identity?.phone && identity.phone.trim()) {
    const rawPhone = identity.phone.trim();
    result = result.replace(
      new RegExp(escapeRegExp(rawPhone), "gi"),
      maskFieldValue(rawPhone, "phone") || "[REDACTED_PHONE]"
    );
    const digitsOnly = rawPhone.replace(/\D/g, "");
    if (digitsOnly.length >= 6) {
      result = result.replace(
        new RegExp(escapeRegExp(digitsOnly), "g"),
        maskFieldValue(rawPhone, "phone") || "[REDACTED_PHONE]"
      );
    }
  }
  if (identity?.name && identity.name.trim().length >= 2) {
    result = result.replace(
      new RegExp(escapeRegExp(identity.name.trim()), "gi"),
      maskFieldValue(identity.name, "name") || "[REDACTED_NAME]"
    );
  }

  return result;
}

export interface OfficerSerializableReport {
  id: string;
  trackingRef: string;
  originalText: string;
  translatedText?: string | null;
  structuredDescription: string;
  structuredDescriptionHi?: string | null;
  structuredDescriptionMr?: string | null;
  citizenVoiceSummary?: string | null;
  summary?: string | null;
  locationText?: string | null;
  address?: string | null;
  urgencyReason?: string | null;
  toneRewriteNote?: string | null;
  imageAnalysis?: string | null;
  identityHidden?: boolean;
  citizenIdentity?: RawIdentityInput | null;
  statusUpdates?: Array<{ note?: string | null; [key: string]: unknown }>;
  auditLogs?: Array<{
    reasoning?: string;
    metadata?: string | null;
    [key: string]: unknown;
  }>;
  notifications?: Array<{
    recipient?: string;
    body?: string;
    [key: string]: unknown;
  }>;
  [key: string]: unknown;
}

/**
 * Officer-facing serializer for a single report. Never leaks raw CitizenIdentity
 * or unmasked PII when identityHidden is true.
 */
export function serializeReportForOfficer<T extends OfficerSerializableReport>(
  report: T
): Omit<T, "citizenIdentity"> & { citizenIdentity?: MaskedIdentity } {
  const { citizenIdentity, ...rest } = report;

  if (!report.identityHidden) {
    return rest;
  }

  const masked = maskIdentity(citizenIdentity);
  const scrubbed: Record<string, unknown> = {
    ...rest,
    originalText:
      scrubIdentityFromText(report.originalText, citizenIdentity) ||
      report.originalText,
    translatedText: scrubIdentityFromText(
      report.translatedText,
      citizenIdentity
    ),
    structuredDescription:
      scrubIdentityFromText(report.structuredDescription, citizenIdentity) ||
      report.structuredDescription,
    structuredDescriptionHi: scrubIdentityFromText(
      report.structuredDescriptionHi,
      citizenIdentity
    ),
    structuredDescriptionMr: scrubIdentityFromText(
      report.structuredDescriptionMr,
      citizenIdentity
    ),
    citizenVoiceSummary: scrubIdentityFromText(
      report.citizenVoiceSummary,
      citizenIdentity
    ),
    summary: scrubIdentityFromText(report.summary, citizenIdentity),
    locationText: scrubIdentityFromText(report.locationText, citizenIdentity),
    address: scrubIdentityFromText(report.address, citizenIdentity),
    urgencyReason: scrubIdentityFromText(
      report.urgencyReason,
      citizenIdentity
    ),
    toneRewriteNote: scrubIdentityFromText(
      report.toneRewriteNote,
      citizenIdentity
    ),
    imageAnalysis: scrubIdentityFromText(
      report.imageAnalysis,
      citizenIdentity
    ),
    citizenIdentity: masked,
  };

  if (Array.isArray(report.statusUpdates)) {
    scrubbed.statusUpdates = report.statusUpdates.map((su) => ({
      ...su,
      note: scrubIdentityFromText(su.note, citizenIdentity),
    }));
  }

  if (Array.isArray(report.auditLogs)) {
    scrubbed.auditLogs = report.auditLogs.map((al) => ({
      ...al,
      reasoning:
        scrubIdentityFromText(al.reasoning, citizenIdentity) || al.reasoning,
      metadata: scrubIdentityFromText(al.metadata, citizenIdentity),
    }));
  }

  if (Array.isArray(report.notifications)) {
    scrubbed.notifications = report.notifications.map((n) => ({
      ...n,
      recipient: masked.email || "[REDACTED_EMAIL]",
      body: scrubIdentityFromText(n.body, citizenIdentity) || n.body,
    }));
  }

  return scrubbed as Omit<T, "citizenIdentity"> & {
    citizenIdentity?: MaskedIdentity;
  };
}

/**
 * Officer-facing serializer for an incident cluster and all linked reports.
 */
export function serializeIncidentForOfficer<
  T extends { aiSummary?: string | null; reports: OfficerSerializableReport[] },
>(incident: T): T {
  let scrubbedSummary = incident.aiSummary ?? null;
  const serializedReports = incident.reports.map((rep) => {
    if (rep.identityHidden && scrubbedSummary) {
      scrubbedSummary = scrubIdentityFromText(
        scrubbedSummary,
        rep.citizenIdentity
      );
    }
    return serializeReportForOfficer(rep);
  });

  return {
    ...incident,
    aiSummary: scrubbedSummary,
    reports: serializedReports,
  };
}

/**
 * Builds a webhook payload respecting identityHidden.
 */
export function buildMaskedWebhookPayload(input: {
  trackingRef: string;
  reportId: string;
  categoryId: string | null;
  category: string;
  subcategory: string | null;
  departmentId: string;
  locationText: string | null;
  severity: number;
  policyDecision: string | null;
  policyReason: string | null;
  identityHidden: boolean;
  citizenIdentity?: RawIdentityInput | null;
}) {
  return {
    trackingRef: input.trackingRef,
    reportId: input.reportId,
    categoryId: input.categoryId,
    category: input.category,
    subcategory: input.subcategory,
    departmentId: input.departmentId,
    locationText: input.locationText,
    severity: input.severity,
    policyDecision: input.policyDecision,
    policyReason: input.policyReason,
    identityHidden: input.identityHidden,
    citizen: input.identityHidden
      ? maskIdentity(input.citizenIdentity)
      : input.citizenIdentity ?? null,
  };
}

/**
 * Builds simulated notification recipient + body respecting identityHidden.
 */
export function buildMaskedNotification(input: {
  trackingRef: string;
  status: string;
  category: string;
  note?: string | null;
  identityHidden: boolean;
  citizenIdentity?: RawIdentityInput | null;
}) {
  const rawRecipient =
    input.citizenIdentity?.email ||
    `citizen-${input.trackingRef}@demo.invalid`;

  const recipient = input.identityHidden
    ? maskFieldValue(rawRecipient, "email") || "[REDACTED_EMAIL]"
    : rawRecipient;

  const rawBody =
    input.note ||
    `Your grievance ${input.trackingRef} (${input.category}) status is now ${input.status}.`;

  const body = input.identityHidden
    ? scrubIdentityFromText(rawBody, input.citizenIdentity) || rawBody
    : rawBody;

  return {
    recipient,
    subject: `Grievance ${input.trackingRef} status: ${input.status}`,
    body,
    identityMasked: input.identityHidden,
  };
}

/**
 * Restricted accessor for raw CitizenIdentity. Requires explicit authorized role
 * and writes an audit record when accessed.
 */
export async function getRestrictedRawCitizenIdentity(
  reportId: string,
  requester: {
    userId: string;
    role: "AUTHORIZED_PRIVILEGE_OFFICER";
    reason: string;
  }
) {
  if (requester.role !== "AUTHORIZED_PRIVILEGE_OFFICER") {
    throw new Error("Forbidden: raw citizen identity access requires AUTHORIZED_PRIVILEGE_OFFICER");
  }
  if (!requester.userId || !requester.reason) {
    throw new Error("Audit userId and reason are required to access raw citizen identity");
  }

  return prisma.$transaction(async (tx) => {
    const identity = await tx.citizenIdentity.findUnique({
      where: { reportId },
    });

    await tx.auditLog.create({
      data: {
        actor: "HUMAN_OFFICER",
        userId: requester.userId,
        action: "RESTRICTED_IDENTITY_ACCESSED",
        reasoning: requester.reason,
        grievanceId: reportId,
      },
    });

    return identity;
  });
}
