import type { Category } from "@prisma/client";
import type { IntakeAgentOutput } from "./intake";
import type { PolicyAgentOutput, PolicyDecision, PolicyRuleId } from "./policy";
import type { RagAgentOutput } from "./rag";
import { computeBreachRisk, computeSlaDueAt } from "@/lib/grievances/policy";

export interface DecisionAgentInput {
  intake: IntakeAgentOutput;
  rag: RagAgentOutput;
  policy: PolicyAgentOutput;
  category: Category | null;
  effectiveOverride?: {
    departmentId: string;
    defaultAssignee: string;
    slaDays: number;
    matchedLocalRule: boolean;
  } | null;
}

export interface DecisionAgentOutput {
  policyDecision: PolicyDecision;
  policyReason: PolicyRuleId;
  targetStatus: "UNDER_REVIEW" | "RECEIVED";
  departmentId: string | null;
  assigneeId: string | null;
  slaDueAt: Date | null;
  breachRisk: string;
  identityHidden: boolean;
  needsManualReview: boolean;
  reasoning: string;
}

export function runDecisionAgent(
  input: DecisionAgentInput
): DecisionAgentOutput {
  const { intake, policy, category, effectiveOverride } = input;
  const targetStatus =
    policy.policyDecision === "HUMAN_REVIEW" || intake.needsManualReview
      ? "UNDER_REVIEW"
      : "RECEIVED";

  const effectiveSlaDays = effectiveOverride?.slaDays ?? category?.sla_days ?? null;
  const departmentId =
    effectiveOverride?.departmentId ?? category?.responsible_department_id ?? null;
  const assigneeId =
    effectiveOverride?.defaultAssignee ?? category?.default_assignee ?? null;

  const slaDueAt = effectiveSlaDays !== null ? computeSlaDueAt(effectiveSlaDays) : null;
  const breachRisk = computeBreachRisk(slaDueAt, targetStatus);
  const localNote = effectiveOverride?.matchedLocalRule
    ? " [local_rule override applied]"
    : "";

  return {
    policyDecision: policy.policyDecision,
    policyReason: policy.ruleId,
    targetStatus,
    departmentId,
    assigneeId,
    slaDueAt,
    breachRisk,
    identityHidden: policy.identityHidden,
    needsManualReview:
      policy.policyDecision === "HUMAN_REVIEW" || intake.needsManualReview,
    reasoning: `Decision=${policy.policyDecision} via ${policy.ruleId}; targetStatus=${targetStatus}; department=${departmentId ?? "UNASSIGNED"}${localNote}. ${policy.reasoning}`,
  };
}
