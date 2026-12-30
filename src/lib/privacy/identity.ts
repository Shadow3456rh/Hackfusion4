import { prisma } from "@/lib/db/prisma";
import { isRustCoreEnabled, rustPostJson } from "@/lib/rust/client";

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

  // Also scrub incidental emails, Indian/international phone numbers, and Aadhaar-like sequences
  result = result.replace(
    /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g,
    (match) => maskFieldValue(match, "email") || "[REDACTED_EMAIL]"
  );
  result = result.replace(
    /(?:\+?\d[\d\s\-]{8,14}\d)/g,
    (match) => {
      const digits = match.replace(/\D/g, "");
      if (digits.length < 10 || digits.length > 13) return match;
      return maskFieldValue(digits, "phone") || "[REDACTED_PHONE]";
    }
  );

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

interface RustScrubBatchRequest {
  items: Array<{
    id: string;
    texts: Array<string | null>;
    identity?: RawIdentityInput | null;
  }>;
  scrubIncidentalPii?: boolean;
}

interface RustScrubBatchResponse {
  items: Array<{
    id: string;
    texts: Array<string | null>;
    maskedIdentity: MaskedIdentity;
  }>;
}

/**
 * ReDoS-proof batch PII scrubber backed by Rust (`aho-corasick` + linear-time `regex`),
 * falling back seamlessly to `scrubIdentityFromText` when rust-core is disabled or unreachable.
 */
export async function scrubIdentityTextsAsync(
  texts: Array<string | null | undefined>,
  identity?: RawIdentityInput | null,
  options?: {
    scrubIncidentalPii?: boolean;
    env?: Record<string, string | undefined>;
  }
): Promise<Array<string | null>> {
  const normalized = texts.map((t) => (t == null ? null : String(t)));
  if (isRustCoreEnabled(options?.env)) {
    const res = await rustPostJson<RustScrubBatchRequest, RustScrubBatchResponse>(
      "/v1/privacy/scrub",
      {
        items: [{ id: "batch-0", texts: normalized, identity: identity ?? null }],
        scrubIncidentalPii: Boolean(options?.scrubIncidentalPii),
      },
      { env: options?.env }
    );
    if (res?.items?.[0]?.texts?.length === normalized.length) {
      return res.items[0].texts;
    }
  }
  return normalized.map((t) => scrubIdentityFromText(t, identity));
}

/**
 * Batch officer serializer that sends all `identityHidden` reports' text fields to
 * `rust-core` in a single IPC call, falling back cleanly to `serializeReportForOfficer`.
 */
export async function serializeReportsForOfficerAsync<
  T extends OfficerSerializableReport,
>(
  reports: T[],
  options?: {
    scrubIncidentalPii?: boolean;
    env?: Record<string, string | undefined>;
  }
): Promise<Array<Omit<T, "citizenIdentity"> & { citizenIdentity?: MaskedIdentity }>> {
  const hiddenIndices: number[] = [];
  for (let i = 0; i < reports.length; i++) {
    if (reports[i].identityHidden) hiddenIndices.push(i);
  }

  if (hiddenIndices.length === 0 || !isRustCoreEnabled(options?.env)) {
    return reports.map((r) => serializeReportForOfficer(r));
  }

  const batchItems: RustScrubBatchRequest["items"] = hiddenIndices.map((idx) => {
    const r = reports[idx];
    const texts: Array<string | null> = [
      r.originalText ?? null,
      r.translatedText ?? null,
      r.structuredDescription ?? null,
      r.structuredDescriptionHi ?? null,
      r.structuredDescriptionMr ?? null,
      r.citizenVoiceSummary ?? null,
      r.summary ?? null,
      r.locationText ?? null,
      r.address ?? null,
      r.urgencyReason ?? null,
      r.toneRewriteNote ?? null,
      r.imageAnalysis ?? null,
    ];
    if (Array.isArray(r.statusUpdates)) {
      for (const su of r.statusUpdates) texts.push(su.note ?? null);
    }
    if (Array.isArray(r.auditLogs)) {
      for (const al of r.auditLogs) {
        texts.push(al.reasoning ?? null);
        texts.push(al.metadata ?? null);
      }
    }
    if (Array.isArray(r.notifications)) {
      for (const n of r.notifications) texts.push(n.body ?? null);
    }
    return {
      id: String(idx),
      texts,
      identity: r.citizenIdentity ?? null,
    };
  });

  const res = await rustPostJson<RustScrubBatchRequest, RustScrubBatchResponse>(
    "/v1/privacy/scrub",
    {
      items: batchItems,
      scrubIncidentalPii: Boolean(options?.scrubIncidentalPii),
    },
    { env: options?.env }
  );

  if (!res || res.items.length !== batchItems.length) {
    return reports.map((r) => serializeReportForOfficer(r));
  }

  const byIndex = new Map<number, RustScrubBatchResponse["items"][number]>();
  for (const item of res.items) {
    byIndex.set(Number(item.id), item);
  }

  return reports.map((report, idx) => {
    if (!report.identityHidden) {
      const { citizenIdentity: _drop, ...rest } = report;
      void _drop;
      return rest as Omit<T, "citizenIdentity"> & { citizenIdentity?: MaskedIdentity };
    }

    const scrubbedItem = byIndex.get(idx);
    if (!scrubbedItem) {
      return serializeReportForOfficer(report);
    }

    const { citizenIdentity: _drop, ...rest } = report;
    void _drop;
    const t = scrubbedItem.texts;
    let cursor = 12;

    const scrubbed: Record<string, unknown> = {
      ...rest,
      originalText: t[0] || report.originalText,
      translatedText: t[1],
      structuredDescription: t[2] || report.structuredDescription,
      structuredDescriptionHi: t[3],
      structuredDescriptionMr: t[4],
      citizenVoiceSummary: t[5],
      summary: t[6],
      locationText: t[7],
      address: t[8],
      urgencyReason: t[9],
      toneRewriteNote: t[10],
      imageAnalysis: t[11],
      citizenIdentity: scrubbedItem.maskedIdentity,
    };

    if (Array.isArray(report.statusUpdates)) {
      scrubbed.statusUpdates = report.statusUpdates.map((su) => ({
        ...su,
        note: t[cursor++],
      }));
    }

    if (Array.isArray(report.auditLogs)) {
      scrubbed.auditLogs = report.auditLogs.map((al) => {
        const reasoning = t[cursor++];
        const metadata = t[cursor++];
        return {
          ...al,
          reasoning: reasoning || al.reasoning,
          metadata,
        };
      });
    }

    if (Array.isArray(report.notifications)) {
      scrubbed.notifications = report.notifications.map((n) => ({
        ...n,
        recipient: scrubbedItem.maskedIdentity.email || "[REDACTED_EMAIL]",
        body: t[cursor++] || n.body,
      }));
    }

    return scrubbed as Omit<T, "citizenIdentity"> & {
      citizenIdentity?: MaskedIdentity;
    };
  });
}
