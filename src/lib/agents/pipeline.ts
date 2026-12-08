import { generateTrackingRef } from "@/lib/utils/tracking";
import {
  flushLangfuse,
  startGrievanceTrace,
  withSpan,
} from "@/lib/observability/langfuse";
import type { ExtractionResult } from "@/lib/ai/schemas";
import type { RawIdentityInput } from "@/lib/privacy/identity";
import { runIntakeAgent } from "./intake";
import { runRagAgent } from "./rag";
import { runPolicyAgent } from "./policy";
import { runDecisionAgent } from "./decision";
import { runActionAgent } from "./action";

export interface RunPipelineInput {
  transcript: string;
  originalLanguage?: string;
  gpsCoords?: { lat: number; lng: number } | null;
  locationText?: string | null;
  address?: string | null;
  photoUrls?: string[];
  traceId?: string | null;
  citizenIdentity?: RawIdentityInput | null;
  userId?: string | null;
  preExtracted?: Partial<ExtractionResult> & {
    needsManualReview?: boolean;
    model?: string | null;
    translatedText?: string | null;
    summary?: string | null;
  };
  ragOverride?: {
    supportsResolution?: boolean;
    summary?: string;
    ragDisabled?: boolean;
  };
  skipClustering?: boolean;
}

export async function runGrievancePipeline(input: RunPipelineInput) {
  const trackingRef = await generateTrackingRef();
  const trace = startGrievanceTrace(trackingRef, {
    traceId: input.traceId,
    name: "grievance-pipeline",
    input: {
      trackingRef,
      hasPreExtracted: Boolean(input.preExtracted),
    },
  });

  const spans: Array<{ name: string; output: unknown }> = [];

  const intake = await withSpan(
    trace,
    "Intake",
    async () => {
      const res = await runIntakeAgent({
        transcript: input.transcript,
        originalLanguage: input.originalLanguage,
        gpsCoords: input.gpsCoords,
        locationText: input.locationText,
        address: input.address,
        trace,
        preExtracted: input.preExtracted,
      });
      return res;
    },
    { transcript: input.transcript }
  );
  spans.push({
    name: "Intake",
    output: {
      category_id: intake.category_id,
      category: intake.category,
      confidence: intake.confidence,
      taluka: intake.location.taluka,
    },
  });

  const rag = await withSpan(
    trace,
    "RAG",
    async () =>
      runRagAgent({
        categoryId: intake.category_id,
        category: intake.category,
        taluka: intake.location.taluka,
        description: intake.description,
        ragOverride: input.ragOverride,
      }),
    { category_id: intake.category_id, taluka: intake.location.taluka }
  );
  spans.push({
    name: "RAG",
    output: {
      embeddingModel: rag.embeddingModel,
      embeddingDim: rag.embeddingDim,
      supportsResolution: rag.supportsResolution,
      matchedCount: rag.matchedCount,
      retrievedCases: rag.cases.map((c) => ({
        grievance_id: c.grievance_id,
        similarity: c.similarity,
        category: c.category,
        ai_auto_closed: c.ai_auto_closed,
        sensitive: c.sensitive,
        warning: c.sensitive_auto_closed_warning,
      })),
      summary: rag.summary,
    },
  });

  const policy = await withSpan(
    trace,
    "Policy",
    async () =>
      runPolicyAgent({
        category: intake.resolvedCategory,
        confidence: intake.confidence,
        ragSupportsResolution: rag.supportsResolution,
        ragWarningCount: rag.warningCases.length,
        escalationFlag: intake.emotion.escalationFlag,
      }),
    {
      category_id: intake.category_id,
      confidence: intake.confidence,
      ragSupportsResolution: rag.supportsResolution,
    }
  );
  spans.push({
    name: "Policy",
    output: {
      ruleId: policy.ruleId,
      policyDecision: policy.policyDecision,
      appliedRules: policy.appliedRules,
      identityHidden: policy.identityHidden,
      reasoning: policy.reasoning,
    },
  });

  const decision = await withSpan(
    trace,
    "Decision",
    async () =>
      runDecisionAgent({
        intake,
        rag,
        policy,
        category: intake.resolvedCategory,
      }),
    { policyDecision: policy.policyDecision, ruleId: policy.ruleId }
  );
  spans.push({
    name: "Decision",
    output: {
      targetStatus: decision.targetStatus,
      policyDecision: decision.policyDecision,
      policyReason: decision.policyReason,
      departmentId: decision.departmentId,
    },
  });

  const action = await withSpan(
    trace,
    "Action",
    async () =>
      runActionAgent({
        trackingRef,
        traceId: trace.traceId,
        intake,
        rag,
        policy,
        decision,
        photoUrls: input.photoUrls,
        citizenIdentity: input.citizenIdentity,
        userId: input.userId,
        skipClustering: input.skipClustering,
      }),
    { trackingRef, targetStatus: decision.targetStatus }
  );
  spans.push({
    name: "Action",
    output: {
      reportId: action.report.id,
      trackingRef: action.report.trackingRef,
      auditLogCount: action.auditLogs.length,
    },
  });

  const langfuse = await flushLangfuse();

  return {
    id: action.report.id,
    trackingRef: action.report.trackingRef,
    traceId: trace.traceId,
    spans,
    intake,
    rag,
    policy,
    decision,
    action,
    langfuse,
  };
}
