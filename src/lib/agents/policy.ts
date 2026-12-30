import type { Category } from "@prisma/client";

export type PolicyDecision = "AUTO_RESOLVE" | "HUMAN_REVIEW";

export type PolicyRuleId =
  | "RULE_UNKNOWN_CATEGORY"
  | "RULE_LOW_CONFIDENCE"
  | "RULE_SENSITIVE"
  | "RULE_IDENTITY_HIDING"
  | "RULE_AUTO_RESOLVE"
  | "RULE_MANUAL_FALLBACK";

export interface PolicyAgentInput {
  category: Pick<
    Category,
    | "category_id"
    | "sensitive"
    | "identity_hiding"
    | "auto_resolution_allowed"
    | "policy_note"
    | "sla_days"
  > | null;
  confidence?: number | null;
  ragSupportsResolution?: boolean;
  ragWarningCount?: number;
  escalationFlag?: boolean;
  localRuleRequireReview?: boolean;
  citizenRequestedAnonymity?: boolean;
}

export interface PolicyAgentOutput {
  policyDecision: PolicyDecision;
  ruleId: PolicyRuleId;
  appliedRules: PolicyRuleId[];
  identityHidden: boolean;
  confidence: number;
  threshold: number;
  policyNote: string | null;
  reasoning: string;
}

export function getPolicyConfidenceThreshold(): number {
  const raw = Number(
    process.env.POLICY_CONFIDENCE_THRESHOLD ??
      process.env.AUTO_RESOLVE_CONFIDENCE_THRESHOLD ??
      0.85
  );
  return Number.isFinite(raw) && raw > 0 && raw <= 1 ? raw : 0.85;
}

/**
 * Deterministic Policy Agent evaluated strictly in order:
 * a. Category not found, or confidence < threshold -> HUMAN_REVIEW
 * b. category.sensitive = true -> HUMAN_REVIEW (RULE_SENSITIVE)
 * c. category.identity_hiding = true -> set identityHidden, apply masking everywhere
 * d. category.auto_resolution_allowed = true AND confidence >= threshold AND RAG evidence supports resolution -> AUTO_RESOLVE
 * e. otherwise HUMAN_REVIEW
 * No reject branch exists.
 */
export function runPolicyAgent(input: PolicyAgentInput): PolicyAgentOutput {
  const threshold = getPolicyConfidenceThreshold();
  const confidence =
    typeof input.confidence === "number" && Number.isFinite(input.confidence)
      ? input.confidence
      : 0;
  const {
    category,
    ragSupportsResolution = false,
    ragWarningCount = 0,
    escalationFlag = false,
    localRuleRequireReview = false,
  } = input;
  const policyNote = category?.policy_note ?? null;
  const warningSuffix =
    ragWarningCount > 0
      ? ` Ignored ${ragWarningCount} historical sensitive auto-closed warning case(s).`
      : "";
  const noteSuffix =
    (policyNote ? ` Policy note: ${policyNote}` : "") + warningSuffix;

  // Rule (c) flag applies across all branches whenever category.identity_hiding OR citizen requested anonymity
  const identityHidden = Boolean(
    category?.identity_hiding || input.citizenRequestedAnonymity
  );
  const appliedRules: PolicyRuleId[] = [];

  // (a) Category not found or confidence < threshold
  if (!category) {
    appliedRules.push("RULE_UNKNOWN_CATEGORY");
    if (identityHidden) appliedRules.push("RULE_IDENTITY_HIDING");
    return {
      policyDecision: "HUMAN_REVIEW",
      ruleId: "RULE_UNKNOWN_CATEGORY",
      appliedRules,
      identityHidden,
      confidence,
      threshold,
      policyNote: null,
      reasoning: identityHidden
        ? "RULE_UNKNOWN_CATEGORY: Category not found in category master catalog; routed to HUMAN_REVIEW. RULE_IDENTITY_HIDING: Citizen anonymity requested."
        : "RULE_UNKNOWN_CATEGORY: Category not found in category master catalog; routed to HUMAN_REVIEW.",
    };
  }

  if (confidence < threshold) {
    appliedRules.push("RULE_LOW_CONFIDENCE");
    if (identityHidden) appliedRules.push("RULE_IDENTITY_HIDING");
    return {
      policyDecision: "HUMAN_REVIEW",
      ruleId: "RULE_LOW_CONFIDENCE",
      appliedRules,
      identityHidden,
      confidence,
      threshold,
      policyNote,
      reasoning: `RULE_LOW_CONFIDENCE: Confidence ${confidence.toFixed(2)} is below threshold ${threshold.toFixed(2)}; routed to HUMAN_REVIEW.${noteSuffix}`,
    };
  }

  // (b) Sensitive category -> mandatory HUMAN_REVIEW (RULE_SENSITIVE)
  if (category.sensitive) {
    appliedRules.push("RULE_SENSITIVE");
    if (identityHidden) appliedRules.push("RULE_IDENTITY_HIDING");
    return {
      policyDecision: "HUMAN_REVIEW",
      ruleId: "RULE_SENSITIVE",
      appliedRules,
      identityHidden,
      confidence,
      threshold,
      policyNote,
      reasoning: `RULE_SENSITIVE: Category ${category.category_id} is marked sensitive=true; mandatory HUMAN_REVIEW.${noteSuffix}`,
    };
  }

  // (c) Identity hiding flag recorded
  if (identityHidden) {
    appliedRules.push("RULE_IDENTITY_HIDING");
  }

  // Local taluka rule require_review=True enforces human review (false never weakens master rules)
  if (localRuleRequireReview) {
    appliedRules.push("RULE_MANUAL_FALLBACK");
    return {
      policyDecision: "HUMAN_REVIEW",
      ruleId: "RULE_MANUAL_FALLBACK",
      appliedRules,
      identityHidden,
      confidence,
      threshold,
      policyNote,
      reasoning: `RULE_MANUAL_FALLBACK: Active local taluka rule for ${category.category_id} requires human review.${noteSuffix}`,
    };
  }

  // (d) Auto-resolution allowed + confidence >= threshold + RAG evidence supports resolution
  if (
    category.auto_resolution_allowed &&
    confidence >= threshold &&
    ragSupportsResolution &&
    !escalationFlag
  ) {
    appliedRules.push("RULE_AUTO_RESOLVE");
    return {
      policyDecision: "AUTO_RESOLVE",
      ruleId: "RULE_AUTO_RESOLVE",
      appliedRules,
      identityHidden,
      confidence,
      threshold,
      policyNote,
      reasoning: `RULE_AUTO_RESOLVE: Category ${category.category_id} allows auto-resolution, confidence ${confidence.toFixed(2)} >= ${threshold.toFixed(2)}, and RAG evidence supports resolution (disputable by citizen).${noteSuffix}`,
    };
  }

  // (e) Otherwise HUMAN_REVIEW
  appliedRules.push("RULE_MANUAL_FALLBACK");
  return {
    policyDecision: "HUMAN_REVIEW",
    ruleId: "RULE_MANUAL_FALLBACK",
    appliedRules,
    identityHidden,
    confidence,
    threshold,
    policyNote,
    reasoning: `RULE_MANUAL_FALLBACK: Routed to HUMAN_REVIEW (auto_resolution_allowed=${category.auto_resolution_allowed}, ragSupportsResolution=${ragSupportsResolution}, escalationFlag=${escalationFlag}).${noteSuffix}`,
  };
}
