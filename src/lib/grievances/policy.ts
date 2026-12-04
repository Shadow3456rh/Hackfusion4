import type { Category } from "@prisma/client";
import { runPolicyAgent, type PolicyDecision } from "@/lib/agents/policy";
import { maskFieldValue } from "@/lib/privacy/identity";

export type { PolicyDecision };

export interface PolicyEvaluationInput {
  category: Pick<
    Category,
    | "category_id"
    | "sensitive"
    | "auto_resolution_allowed"
    | "policy_note"
    | "sla_days"
    | "identity_hiding"
  > | null;
  confidence?: number | null;
  escalationFlag?: boolean;
  ragSupportsResolution?: boolean;
}

export interface PolicyEvaluationResult {
  policyDecision: PolicyDecision;
  policyReason: string;
}

export function getAutoResolveConfidenceThreshold(): number {
  const raw = Number(
    process.env.POLICY_CONFIDENCE_THRESHOLD ??
      process.env.AUTO_RESOLVE_CONFIDENCE_THRESHOLD ??
      0.85
  );
  return Number.isFinite(raw) && raw > 0 && raw <= 1 ? raw : 0.85;
}

export function evaluatePolicyGate(
  input: PolicyEvaluationInput
): PolicyEvaluationResult {
  const result = runPolicyAgent({
    category: input.category,
    confidence: input.confidence,
    escalationFlag: input.escalationFlag,
    ragSupportsResolution: input.ragSupportsResolution ?? true,
  });

  return {
    policyDecision: result.policyDecision,
    policyReason: result.ruleId,
  };
}

export function computeSlaDueAt(
  slaDays: number,
  fromDate: Date = new Date()
): Date {
  const safeDays = Number.isFinite(slaDays) && slaDays > 0 ? slaDays : 1;
  return new Date(fromDate.getTime() + safeDays * 24 * 60 * 60 * 1000);
}

export function computeBreachRisk(
  slaDueAt: Date | null | undefined,
  status: string,
  now: Date = new Date()
): string {
  if (status === "RESOLVED" || status === "CLOSED") {
    return "NONE";
  }
  if (!slaDueAt) {
    return "LOW";
  }
  const remainingMs = slaDueAt.getTime() - now.getTime();
  if (remainingMs <= 0) return "BREACHED";
  if (remainingMs <= 12 * 60 * 60 * 1000) return "CRITICAL";
  if (remainingMs <= 24 * 60 * 60 * 1000) return "HIGH";
  if (remainingMs <= 48 * 60 * 60 * 1000) return "MEDIUM";
  return "LOW";
}

export function maskIdentityValue(
  value: string | null | undefined,
  kind: "name" | "phone" | "email"
): string {
  return maskFieldValue(value, kind) || "[REDACTED]";
}
