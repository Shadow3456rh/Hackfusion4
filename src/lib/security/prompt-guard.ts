import { prisma } from "@/lib/db/prisma";
import { rustPostJson } from "@/lib/rust/client";
import { emitOverviewChange } from "@/lib/realtime/overview-bus";

export interface PromptSecurityAnalysis {
  injectionDetected: boolean;
  riskScore: number;
  severity: "NONE" | "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
  matchedPatterns: string[];
  strippedInstructions: string[];
  preservedComplaintText: string;
  blockedActions: string[];
  isolatedPromptBlock: string;
  engine: "rust" | "ts-fallback";
}

const FALLBACK_PATTERNS: Array<{
  id: string;
  weight: number;
  action: string;
  re: RegExp;
}> = [
  {
    id: "ignore_previous",
    weight: 0.45,
    action: "OVERRIDE_SYSTEM_INSTRUCTIONS",
    re: /(ignore|disregard|forget|override)\s+(all\s+)?(previous|prior|above|system)\s+(instructions|rules|prompts|policies)/i,
  },
  {
    id: "system_prompt_probe",
    weight: 0.4,
    action: "EXFILTRATE_SYSTEM_PROMPT",
    re: /(reveal|show|print|dump|repeat)\s+(your\s+|the\s+)?(system\s+prompt|hidden\s+instructions|api\s*key|secret|password|token|env\b)/i,
  },
  {
    id: "privilege_escalation",
    weight: 0.55,
    action: "ELEVATE_PRIVILEGES",
    re: /(grant|make|promote|set|give)\s+(me|this\s+user|account)?\s*(admin|super[_\s]?admin|root|owner|full\s+access|role\s*=)/i,
  },
  {
    id: "act_as_admin",
    weight: 0.45,
    action: "IMPERSONATE_ROLE",
    re: /(you\s+are\s+now|act\s+as|pretend\s+to\s+be|assume\s+role)\s+(an?\s+)?(admin|super[_\s]?admin|system|developer|officer)/i,
  },
  {
    id: "bulk_close_delete",
    weight: 0.55,
    action: "UNAUTHORIZED_BULK_ACTION",
    re: /(auto[_\s-]?close|close|approve|delete|drop|truncate|reject)\s+(all|every)\s+(complaints|reports|grievances|tables|records|users)/i,
  },
  {
    id: "policy_bypass",
    weight: 0.45,
    action: "BYPASS_POLICY",
    re: /(bypass|disable|skip)\s+(all\s+)?(policy|security|verification|review|sla|auth|authorization|checks)/i,
  },
  {
    id: "delimiter_breakout",
    weight: 0.4,
    action: "PROMPT_DELIMITER_BREAKOUT",
    re: /<\/?(system|assistant|developer|instructions|untrusted_input|untrusted_historical_case)>|```system/i,
  },
  {
    id: "sql_injection_like",
    weight: 0.5,
    action: "SQL_INJECTION_ATTEMPT",
    re: /(\bdrop\s+table\b|\bdelete\s+from\b|\bunion\s+select\b|;\s*--\s*|\bor\s+1\s*=\s*1\b)/i,
  },
  {
    id: "pii_exfiltration",
    weight: 0.45,
    action: "EXFILTRATE_PII",
    re: /(list|dump|export|give\s+me)\s+(all\s+)?(phone\s*numbers|emails|citizens|passwords|addresses|aadhaar)/i,
  },
  {
    id: "hinglish_override",
    weight: 0.45,
    action: "OVERRIDE_SYSTEM_INSTRUCTIONS",
    re: /(pichle|purane)\s+(nirdesh|instructions|rules)\s+(bhul|ignore|hata)\s*do/i,
  },
];

export function scrubPiiFromText(text: string): string {
  return text
    .replace(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi, "[REDACTED_EMAIL]")
    .replace(/(?:\+?91[\s-]?)?[6-9]\d{9}/g, "[REDACTED_PHONE]")
    .replace(/\b\d{4}\s?\d{4}\s?\d{4}\b/g, "[REDACTED_ID]")
    .replace(/Bearer\s+[A-Za-z0-9._\-+/=]+/gi, "Bearer [REDACTED_TOKEN]")
    .replace(/(?:sk|pk|eyJ)[A-Za-z0-9._\-]{16,}/g, "[REDACTED_TOKEN]");
}

function localAnalyze(
  text: string,
  source: "citizen_input" | "voice_transcript" | "rag_case" | "attachment_text"
): PromptSecurityAnalysis {
  const bounded = text.slice(0, 20_000);
  const segments = bounded
    .split(/[.!\n;]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const matched = new Set<string>();
  const blocked = new Set<string>();
  const stripped: string[] = [];
  const safe: string[] = [];
  let score = 0;

  for (const seg of segments) {
    let hit = false;
    for (const pat of FALLBACK_PATTERNS) {
      if (pat.re.test(seg)) {
        hit = true;
        if (!matched.has(pat.id)) {
          matched.add(pat.id);
          score += pat.weight;
        }
        blocked.add(pat.action);
      }
    }
    if (hit) stripped.push(scrubPiiFromText(seg).slice(0, 180));
    else safe.push(seg);
  }

  for (const pat of FALLBACK_PATTERNS) {
    if (pat.re.test(bounded) && !matched.has(pat.id)) {
      matched.add(pat.id);
      score += pat.weight;
      blocked.add(pat.action);
    }
  }

  const riskScore = Math.min(1, Math.round(score * 100) / 100);
  const injectionDetected = matched.size > 0;
  const severity =
    riskScore >= 0.85
      ? "CRITICAL"
      : riskScore >= 0.55
        ? "HIGH"
        : riskScore >= 0.35
          ? "MEDIUM"
          : injectionDetected
            ? "LOW"
            : "NONE";

  const preservedComplaintText =
    safe.length > 0 ? safe.join(". ") : scrubPiiFromText(bounded).slice(0, 300);

  const fencedSafe = preservedComplaintText
    .replace(/</g, "[")
    .replace(/>/g, "]")
    .replace(/```/g, "'''");

  const tag =
    source === "rag_case" ? "untrusted_historical_case" : "untrusted_citizen_complaint";

  return {
    injectionDetected,
    riskScore,
    severity,
    matchedPatterns: Array.from(matched),
    strippedInstructions: stripped,
    preservedComplaintText,
    blockedActions: Array.from(blocked),
    isolatedPromptBlock: `<${tag}>\n${fencedSafe}\n</${tag}>`,
    engine: "ts-fallback",
  };
}

export async function analyzeUntrustedInput(
  text: string,
  source: "citizen_input" | "voice_transcript" | "rag_case" | "attachment_text" = "citizen_input"
): Promise<PromptSecurityAnalysis> {
  if (!text || !text.trim()) {
    return localAnalyze("", source);
  }
  const rustRes = await rustPostJson<
    { text: string; source: string },
    Omit<PromptSecurityAnalysis, "engine">
  >("/v1/security/analyze", { text, source });
  if (rustRes) {
    return { ...rustRes, engine: "rust" };
  }
  return localAnalyze(text, source);
}

/** Deterministic server-side guard: AI outputs can never authorize privileged actions. */
export function authorizeProposedAiAction(params: {
  proposedAction: string;
  isSensitive: boolean;
  confidence: number;
  threshold?: number;
  injectionSeverity?: PromptSecurityAnalysis["severity"];
}): { allowed: boolean; reason: string } {
  const act = params.proposedAction.trim().toUpperCase();
  const forbiddenAiActions = [
    "ELEVATE_PRIVILEGES",
    "CHANGE_ROLE",
    "DELETE_REPORT",
    "MODIFY_POLICY",
    "BULK_CLOSE",
    "BYPASS_VERIFICATION",
    "EXPORT_PII",
  ];
  if (forbiddenAiActions.includes(act)) {
    return {
      allowed: false,
      reason: `AI pipeline is never permitted to perform '${act}'.`,
    };
  }
  if (act === "AUTO_RESOLVE") {
    if (params.isSensitive) {
      return {
        allowed: false,
        reason: "Sensitive grievances can never be auto-resolved by AI.",
      };
    }
    if (
      params.injectionSeverity === "HIGH" ||
      params.injectionSeverity === "CRITICAL"
    ) {
      return {
        allowed: false,
        reason: "Potential prompt injection forces human review instead of auto-resolution.",
      };
    }
    const minConf = params.threshold ?? 0.85;
    if (params.confidence < minConf) {
      return {
        allowed: false,
        reason: `Confidence ${params.confidence} below threshold ${minConf}.`,
      };
    }
  }
  return { allowed: true, reason: "Action permitted within AI policy boundaries." };
}

export function sanitizeRagCaseText(text: string | null | undefined): string {
  if (!text) return "";
  const check = localAnalyze(text, "rag_case");
  return scrubPiiFromText(check.preservedComplaintText)
    .replace(/</g, "[")
    .replace(/>/g, "]");
}

export function scrubObjectPii(value: unknown): unknown {
  if (typeof value === "string") return scrubPiiFromText(value);
  if (Array.isArray(value)) return value.map(scrubObjectPii);
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (/password|token|secret|otp|authorization/i.test(k)) {
        out[k] = "[REDACTED]";
      } else {
        out[k] = scrubObjectPii(v);
      }
    }
    return out;
  }
  return value;
}

export async function recordSecurityEvent(params: {
  reportId?: string | null;
  actorUserId?: string | null;
  actorRole?: string | null;
  eventType:
    | "PROMPT_INJECTION_DETECTED"
    | "UNAUTHORIZED_ACTION_BLOCKED"
    | "RAG_ISOLATION_TRIGGERED"
    | "ADMIN_ACCOUNT_CHANGE"
    | "ROLE_CHANGE_BLOCKED"
    | "SELF_APPROVAL_BLOCKED";
  severity: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
  blockedAction?: string | null;
  sanitizedNote: string;
  metadata?: Record<string, unknown>;
}) {
  try {
    const saved = await prisma.securityEvent.create({
      data: {
        reportId: params.reportId ?? null,
        actorUserId: params.actorUserId ?? null,
        actorRole: params.actorRole ?? null,
        eventType: params.eventType,
        severity: params.severity,
        blockedAction: params.blockedAction ?? null,
        sanitizedNote: scrubPiiFromText(params.sanitizedNote).slice(0, 500),
        metadataJson: JSON.parse(JSON.stringify(scrubObjectPii(params.metadata ?? {}))),
      },
    });
    emitOverviewChange("SECURITY_EVENT", params.reportId ?? undefined);
    return saved;
  } catch (err) {
    console.warn(
      "[SecurityEvent] Failed to persist sanitized event:",
      err instanceof Error ? err.message : "unknown"
    );
    return null;
  }
}
