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
import { resolveActiveEffectivePolicy } from "@/lib/policy/engine";
import {
  analyzeComplaintImages,
  buildUnableToVerifyRecord,
  type ImageAnalysisRecord,
} from "@/lib/ai/image-analysis";
import { dispatchLiveCitizenEmail } from "@/lib/notifications/citizenEmail";
import { settleEmailWithTimeout } from "@/lib/notifications/smtp";
import {
  analyzeUntrustedInput,
  authorizeProposedAiAction,
  recordSecurityEvent,
} from "@/lib/security/prompt-guard";

export interface RunPipelineInput {
  transcript: string;
  originalLanguage?: string;
  gpsCoords?: { lat: number; lng: number } | null;
  locationText?: string | null;
  address?: string | null;
  photoUrls?: string[];
  customFields?: Record<string, unknown>;
  idempotencyKey?: string | null;
  imageAnalysisOverride?: ImageAnalysisRecord | null;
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
  deferPostCommit?: boolean;
  keepAnonymous?: boolean;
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

  // Extension 02: Analyze incoming untrusted citizen text before AI pipeline runs
  const securityCheck = await analyzeUntrustedInput(input.transcript, "citizen_input");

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

  const [imageAnalysis, rag] = await Promise.all([
    input.imageAnalysisOverride !== undefined
      ? Promise.resolve(input.imageAnalysisOverride)
      : input.photoUrls && input.photoUrls.length > 0
      ? withSpan(
          trace,
          "ImageVerification",
          async () => {
            let imgTimer: ReturnType<typeof setTimeout> | undefined;
            try {
              return await Promise.race([
                analyzeComplaintImages({
                  photoUrls: input.photoUrls!,
                  complaintText: intake.originalText,
                  structuredDescription: intake.description,
                  category: intake.category,
                  subcategory: intake.subcategory,
                  locationText: intake.location.locationText,
                  trace,
                }),
                new Promise<ImageAnalysisRecord>((resolve) => {
                  imgTimer = setTimeout(
                    () =>
                      resolve(
                        buildUnableToVerifyRecord(
                          input.photoUrls!,
                          "Automated image verification timed out; manual officer visual review is required.",
                          "timeout-fallback"
                        )
                      ),
                    5_000
                  );
                }),
              ]);
            } finally {
              if (imgTimer) clearTimeout(imgTimer);
            }
          },
          { photoCount: input.photoUrls.length, category: intake.category }
        )
      : Promise.resolve(null),
    withSpan(
      trace,
      "RAG",
      async () => {
        let ragTimer: ReturnType<typeof setTimeout> | undefined;
        try {
          return await Promise.race([
            runRagAgent({
              categoryId: intake.category_id,
              category: intake.category,
              taluka: intake.location.taluka,
              description: intake.description,
              ragOverride: input.ragOverride,
            }),
            new Promise<Awaited<ReturnType<typeof runRagAgent>>>((resolve) => {
              ragTimer = setTimeout(
                () =>
                  resolve({
                    supportsResolution: false,
                    matchedCount: 0,
                    cases: [],
                    warningCases: [],
                    embeddingModel: "timeout-fallback",
                    embeddingDim: 768,
                    summary:
                      "RAG lookup timed out; proceeded without historical matches.",
                  }),
                4_500
              );
            }),
          ]);
        } finally {
          if (ragTimer) clearTimeout(ragTimer);
        }
      },
      { category_id: intake.category_id, taluka: intake.location.taluka }
    ),
  ]);

  if (imageAnalysis) {
    spans.push({
      name: "ImageVerification",
      output: {
        overallMatch: imageAnalysis.overallMatch,
        confidence: imageAnalysis.confidence,
        model: imageAnalysis.model,
        imageCount: imageAnalysis.images.length,
      },
    });
  }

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

  const effectiveLocalPolicy = intake.category_id
    ? await resolveActiveEffectivePolicy(
        intake.category_id,
        intake.location.taluka || intake.location.locationText
      ).catch(() => null)
    : null;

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
        localRuleRequireReview: Boolean(
          effectiveLocalPolicy?.matchedLocalRule &&
            effectiveLocalPolicy.requiresHumanReview
        ),
        citizenRequestedAnonymity: Boolean(input.keepAnonymous),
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

  const rawDecision = await withSpan(
    trace,
    "Decision",
    async () =>
      runDecisionAgent({
        intake,
        rag,
        policy,
        category: intake.resolvedCategory,
        effectiveOverride: effectiveLocalPolicy?.matchedLocalRule
          ? {
              departmentId: effectiveLocalPolicy.departmentId,
              defaultAssignee: effectiveLocalPolicy.defaultAssignee,
              slaDays: effectiveLocalPolicy.slaDays,
              matchedLocalRule: true,
            }
          : null,
      }),
    { policyDecision: policy.policyDecision, ruleId: policy.ruleId }
  );

  // Server-side authorization guard independent of AI decision output
  const authzCheck = authorizeProposedAiAction({
    proposedAction: rawDecision.policyDecision,
    isSensitive: Boolean(intake.resolvedCategory?.sensitive),
    confidence: intake.confidence,
    injectionSeverity: securityCheck.severity,
  });
  const decision = authzCheck.allowed
    ? rawDecision
    : {
        ...rawDecision,
        policyDecision: "HUMAN_REVIEW" as const,
        targetStatus: "UNDER_REVIEW" as const,
        needsManualReview: true,
        reasoning: `${rawDecision.reasoning} [Security guard forced HUMAN_REVIEW: ${authzCheck.reason}]`,
      };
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
        customFields: input.customFields,
        idempotencyKey: input.idempotencyKey ?? null,
        imageAnalysis,
        citizenIdentity: input.citizenIdentity,
        userId: input.userId,
        skipClustering: input.skipClustering,
        deferClustering: Boolean(input.deferPostCommit),
        citizenRequestedAnonymity: Boolean(input.keepAnonymous),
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

  const runPostCommitTasks = async () => {
    const tasks: Array<Promise<unknown>> = [];

    if (input.deferPostCommit && !input.skipClustering && !action.idempotentReplay) {
      tasks.push(action.runClustering());
    }

    if (securityCheck.injectionDetected || !authzCheck.allowed) {
      tasks.push(
        recordSecurityEvent({
          reportId: action.report.id,
          actorUserId: input.userId ?? null,
          eventType: securityCheck.injectionDetected
            ? "PROMPT_INJECTION_DETECTED"
            : "UNAUTHORIZED_ACTION_BLOCKED",
          severity:
            securityCheck.severity === "NONE" ? "MEDIUM" : securityCheck.severity,
          blockedAction:
            securityCheck.blockedActions.join(", ") || rawDecision.policyDecision,
          sanitizedNote: securityCheck.injectionDetected
            ? `Prompt injection patterns neutralized (${securityCheck.matchedPatterns.join(", ")}); genuine complaint preserved and routed safely.`
            : authzCheck.reason,
          metadata: {
            riskScore: securityCheck.riskScore,
            matchedPatterns: securityCheck.matchedPatterns,
            engine: securityCheck.engine,
          },
        })
      );
    }

    if (!action.idempotentReplay) {
      tasks.push(
        settleEmailWithTimeout(
          dispatchLiveCitizenEmail({
            reportId: action.report.id,
            notificationId: action.notification?.id ?? null,
            status: decision.targetStatus,
            note: action.notification?.body ?? null,
            isNewSubmission: true,
          }),
          4_000
        )
      );
    }

    const [langfuseResult] = await Promise.allSettled([
      flushLangfuse(),
      ...tasks,
    ]);
    return langfuseResult.status === "fulfilled"
      ? langfuseResult.value
      : { flushed: false, enabled: true };
  };

  if (input.deferPostCommit) {
    return {
      id: action.report.id,
      trackingRef: action.report.trackingRef,
      traceId: trace.traceId,
      spans,
      intake,
      imageAnalysis,
      rag,
      policy,
      decision,
      action,
      langfuse: { flushed: false, enabled: true },
      idempotentReplay: Boolean(action.idempotentReplay),
      runPostCommitTasks,
    };
  }

  const langfuse = await runPostCommitTasks();

  return {
    id: action.report.id,
    trackingRef: action.report.trackingRef,
    traceId: trace.traceId,
    spans,
    intake,
    imageAnalysis,
    rag,
    policy,
    decision,
    action,
    langfuse,
    idempotentReplay: Boolean(action.idempotentReplay),
    runPostCommitTasks,
  };
}
