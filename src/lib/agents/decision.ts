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
  const { intake, policy, category } = input;
  const targetStatus =
    policy.policyDecision === "HUMAN_REVIEW" || intake.needsManualReview
      ? "UNDER_REVIEW"
      : "RECEIVED";

  const slaDueAt = category ? computeSlaDueAt(category.sla_days) : null;
  const breachRisk = computeBreachRisk(slaDueAt, targetStatus);

  return {
    policyDecision: policy.policyDecision,
    policyReason: policy.ruleId,
    targetStatus,
    departmentId: category?.responsible_department_id ?? null,
    assigneeId: category?.default_assignee ?? null,
    slaDueAt,
    breachRisk,
    identityHidden: policy.identityHidden,
    needsManualReview:
      policy.policyDecision === "HUMAN_REVIEW" || intake.needsManualReview,
    reasoning: `Decision=${policy.policyDecision} via ${policy.ruleId}; targetStatus=${targetStatus}; department=${category?.responsible_department_id ?? "UNASSIGNED"}. ${policy.reasoning}`,
  };
}
