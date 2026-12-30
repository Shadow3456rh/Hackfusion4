import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";
import { generateTrackingRef } from "@/lib/utils/tracking";
import { writeAuditBatch } from "@/lib/audit/audit";
import { clusterReport } from "@/lib/geo/cluster";
import {
  scrubIdentityFromText,
  serializeReportForOfficer,
  type RawIdentityInput,
} from "@/lib/privacy/identity";
import {
  assignDepartmentTool,
  raiseEscalationTool,
  sendNotificationTool,
  sendWebhookTool,
} from "./tools";
import {
  getCachedSlaBenchmarks,
  matchBenchmark,
} from "@/lib/sla/benchmarks";
import {
  detectChronicRecurrence,
  predictBreachRisk,
} from "@/lib/sla/predictor";
import { ensureActivePolicyVersion } from "@/lib/policy/engine";
import { isFieldValuePresent } from "@/lib/policy/validator";
import type { IntakeAgentOutput } from "./intake";
import type { RagAgentOutput } from "./rag";
import type { PolicyAgentOutput } from "./policy";
import type { DecisionAgentOutput } from "./decision";
import type { ImageAnalysisRecord } from "@/lib/ai/image-analysis";

export interface ActionAgentInput {
  trackingRef: string;
  traceId: string;
  intake: IntakeAgentOutput;
  rag: RagAgentOutput;
  policy: PolicyAgentOutput;
  decision: DecisionAgentOutput;
  photoUrls?: string[];
  customFields?: Record<string, unknown>;
  idempotencyKey?: string | null;
  imageAnalysis?: ImageAnalysisRecord | null;
  citizenIdentity?: RawIdentityInput | null;
  userId?: string | null;
  skipClustering?: boolean;
  deferClustering?: boolean;
  citizenRequestedAnonymity?: boolean;
}

export async function runActionAgent(input: ActionAgentInput) {
  const {
    trackingRef,
    traceId,
    intake,
    rag,
    policy,
    decision,
    photoUrls = [],
    customFields = {},
    idempotencyKey = null,
    imageAnalysis = null,
    citizenIdentity,
    userId = null,
    skipClustering = false,
    deferClustering = false,
    citizenRequestedAnonymity = false,
  } = input;

  const [benchmarks, deptBacklogCount, recurrence, prefetchedCategory, activePolicy] = await Promise.all([
    getCachedSlaBenchmarks().catch(() => []),
    decision.departmentId
      ? prisma.report.count({
          where: {
            departmentId: decision.departmentId,
            status: { notIn: ["RESOLVED", "CLOSED"] },
          },
        })
      : Promise.resolve(0),
    detectChronicRecurrence({
      categoryId: intake.category_id,
      category: intake.category,
      locationText: intake.location.locationText,
    }).catch(() => ({ isChronic: false, recentCount: 0, localityKey: null })),
    intake.category_id
      ? prisma.category
          .findUnique({
            where: { category_id: intake.category_id },
            include: { department: true },
          })
          .catch(() => null)
      : Promise.resolve(null),
    ensureActivePolicyVersion().catch(() => null),
  ]);

  const prefetchedIdentity = citizenIdentity
    ? {
        name: citizenIdentity.name ?? null,
        phone: citizenIdentity.phone ?? null,
        email: citizenIdentity.email ?? null,
      }
    : null;

  const matchedBenchmark = matchBenchmark(
    benchmarks,
    intake.category_id,
    intake.location.locationText
  );
  const slaDays = intake.resolvedCategory?.sla_days ?? matchedBenchmark?.sla_days ?? 7;
  const initialPrediction = predictBreachRisk({
    status: decision.targetStatus,
    createdAt: new Date(),
    slaDueAt: decision.slaDueAt,
    slaDays,
    disputeCount: 0,
    departmentBacklogCount: deptBacklogCount,
    benchmark: matchedBenchmark,
  });

  type NotificationList = Awaited<ReturnType<typeof sendNotificationTool>>["notifications"];
  let currentTrackingRef = trackingRef;
  let persisted!: {
    reportId: string;
    auditLogs: Awaited<ReturnType<typeof writeAuditBatch>>;
    notifications: NotificationList;
    notification: NotificationList[number] | null;
    webhookEvent: Awaited<ReturnType<typeof sendWebhookTool>>;
    escalation: Awaited<ReturnType<typeof raiseEscalationTool>> | null;
  };

  const shouldScrubRaw = Boolean(decision.identityHidden || citizenRequestedAnonymity);
  const safeOriginalText = shouldScrubRaw
    ? scrubIdentityFromText(intake.originalText, prefetchedIdentity) || intake.originalText
    : intake.originalText;
  const safeTranslatedText = shouldScrubRaw
    ? scrubIdentityFromText(intake.translatedText, prefetchedIdentity)
    : intake.translatedText;
  const safeSummary = shouldScrubRaw
    ? scrubIdentityFromText(intake.summary, prefetchedIdentity)
    : intake.summary;
  const safeDescription = shouldScrubRaw
    ? scrubIdentityFromText(intake.description, prefetchedIdentity) || intake.description
    : intake.description;
  const safeLocationText = shouldScrubRaw
    ? scrubIdentityFromText(intake.location.locationText, prefetchedIdentity)
    : intake.location.locationText;
  const safeAddress = shouldScrubRaw
    ? scrubIdentityFromText(intake.location.address, prefetchedIdentity)
    : intake.location.address;

  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      persisted = await prisma.$transaction(
        async (tx) => {
          const report = await tx.report.create({
            data: {
              ...(userId ? { userId } : {}),
              trackingRef: currentTrackingRef,
              originalText: safeOriginalText,
              originalLanguage: intake.originalLanguage,
              translatedText: safeTranslatedText,
              category: intake.category,
              categoryId: intake.category_id,
              departmentId: decision.departmentId,
              assigneeId: decision.assigneeId,
              subcategory: intake.subcategory,
              summary: safeSummary,
              structuredDescription: safeDescription,
              structuredDescriptionHi: shouldScrubRaw
                ? scrubIdentityFromText(intake.structuredDescriptionHi, prefetchedIdentity)
                : intake.structuredDescriptionHi,
              structuredDescriptionMr: shouldScrubRaw
                ? scrubIdentityFromText(intake.structuredDescriptionMr, prefetchedIdentity)
                : intake.structuredDescriptionMr,
              citizenVoiceSummary: shouldScrubRaw
                ? scrubIdentityFromText(intake.emotion.citizenVoiceSummary, prefetchedIdentity)
                : intake.emotion.citizenVoiceSummary,
              locationText: safeLocationText,
              lat: intake.location.coordinates.lat,
              lng: intake.location.coordinates.lng,
              address: safeAddress,
              durationText: intake.urgency.durationText,
              severity: intake.urgency.severity,
              urgencyReason: intake.urgency.urgencyReason,
              sentiment: intake.emotion.sentiment,
              emotionTags: JSON.stringify(intake.emotion.emotionTags),
              emotionIntensity: intake.emotion.emotionIntensity,
              abusiveLanguage: intake.emotion.abusiveLanguage,
              escalationFlag: intake.emotion.escalationFlag,
              toneRewriteNote: intake.emotion.toneRewriteNote,
              safetyRisk: intake.urgency.safetyRisk,
              needsManualReview:
                decision.needsManualReview ||
                imageAnalysis?.overallMatch === "MISMATCH",
              status:
                imageAnalysis?.overallMatch === "MISMATCH" &&
                decision.targetStatus === "RECEIVED"
                  ? "UNDER_REVIEW"
                  : decision.targetStatus,
              policyDecision:
                imageAnalysis?.overallMatch === "MISMATCH"
                  ? "HUMAN_REVIEW"
                  : decision.policyDecision,
              policyReason:
                imageAnalysis?.overallMatch === "MISMATCH"
                  ? `${decision.policyReason}; IMAGE_MISMATCH_FLAGGED`
                  : decision.policyReason,
              confidence: intake.confidence,
              slaDueAt: decision.slaDueAt,
              breachRisk: initialPrediction.breachRiskBand,
              breachRiskScore: initialPrediction.breachRisk,
              chronicRecurrence: recurrence.isChronic,
              lastSlaCheckedAt: new Date(),
              identityHidden: decision.identityHidden,
              traceId,
              ragEvidence: JSON.stringify(rag.cases),
              photoUrls: JSON.stringify(photoUrls),
              imageAnalysis: imageAnalysis ? JSON.stringify(imageAnalysis) : null,
              appliedPolicyVersionTag: activePolicy?.versionTag ?? null,
              appliedPolicyVersionId: activePolicy?.id ?? null,
              customFieldsJson: JSON.parse(JSON.stringify(customFields ?? {})),
              ...(idempotencyKey ? { idempotencyKey } : {}),
            },
            include: {
              categoryMaster: true,
              department: true,
            },
          });

          const stageAudits = [
            {
              action: "STAGE_INTAKE",
              reasoning: `Extracted category=${intake.category_id || intake.category}, taluka=${intake.location.taluka || "unspecified"}, missing=${intake.missing_details.join(",") || "none"}`,
            },
            {
              action: "STAGE_RAG",
              reasoning: `${rag.summary} [cases=${rag.cases.map((c) => `${c.grievance_id}:${c.similarity.toFixed(3)}`).join(",") || "none"}]`,
            },
            {
              action: "STAGE_POLICY",
              reasoning: policy.reasoning,
            },
            {
              action: "STAGE_DECISION",
              reasoning: decision.reasoning,
            },
            {
              action: "STAGE_ACTION",
              reasoning: `Persisted report ${currentTrackingRef} with status=${decision.targetStatus}, policyDecision=${decision.policyDecision}, identityHidden=${decision.identityHidden}`,
            },
            ...(imageAnalysis
              ? [
                  {
                    action: "STAGE_IMAGE_VERIFICATION",
                    reasoning: `Image check=${imageAnalysis.overallMatch} (confidence=${imageAnalysis.confidence.toFixed(2)}, model=${imageAnalysis.model}): ${imageAnalysis.verificationSummary}`,
                  },
                ]
              : []),
          ];

          const parallelOps: Promise<unknown>[] = [
            tx.statusUpdate.create({
              data: {
                reportId: report.id,
                status: decision.targetStatus,
                actor: "AI_SYSTEM",
                note: "Thank you for your report",
              },
            }),
          ];

          if (prefetchedIdentity) {
            parallelOps.push(
              tx.citizenIdentity.create({
                data: {
                  reportId: report.id,
                  name: prefetchedIdentity.name,
                  phone: prefetchedIdentity.phone,
                  email: prefetchedIdentity.email,
                },
              })
            );
          }

          // Check active policy mandatory schema fields for new grievance
          if (activePolicy && intake.category_id) {
            const reqFields = activePolicy.schemaFields.filter(
              (f) =>
                f.active &&
                f.required &&
                (f.categoryId === "*" ||
                  f.categoryId.toLowerCase() === intake.category_id!.toLowerCase())
            );
            const deptName = prefetchedCategory?.responsible_department || "assigned department";
            for (const f of reqFields) {
              if (!isFieldValuePresent(customFields?.[f.fieldName])) {
                parallelOps.push(
                  tx.missingInfoRequest.create({
                    data: {
                      reportId: report.id,
                      policyVersionId: activePolicy.id,
                      fieldName: f.fieldName,
                      fieldLabel: f.fieldLabel,
                      fieldType: f.fieldType,
                      validationRules: JSON.parse(JSON.stringify(f.validationRules ?? {})),
                      helpText: f.helpText ?? null,
                      promptMessage: `Your complaint is active. Please provide "${f.fieldLabel}" to help the ${deptName} team resolve the issue.`,
                      status: "PENDING",
                    },
                  })
                );
              }
            }
          }

          const auditInputs = stageAudits.map((stage) => ({
            actor: "AI_SYSTEM" as const,
            model: intake.model,
            confidence: intake.confidence,
            reasoning: shouldScrubRaw
              ? scrubIdentityFromText(stage.reasoning, prefetchedIdentity) || stage.reasoning
              : stage.reasoning,
            action: stage.action,
            grievanceId: report.id,
            metadata: {
              traceId,
              policyDecision: decision.policyDecision,
              policyReason: decision.policyReason,
              identityHidden: decision.identityHidden,
              ...(citizenRequestedAnonymity ? { citizenRequestedAnonymity: true } : {}),
            },
          }));

          const [, stageAuditLogs] = await Promise.all([
            Promise.all(parallelOps),
            writeAuditBatch(auditInputs, tx),
          ]);

          const resolvedDeptId = prefetchedCategory?.responsible_department_id ?? null;
          const resolvedAssigneeId = prefetchedCategory?.default_assignee ?? null;
          const canSkipAssignmentUpdate =
            prefetchedCategory !== null &&
            resolvedDeptId === report.departmentId &&
            resolvedAssigneeId === report.assigneeId;

          // Tool 1: assign_department (resolves responsible dept + assignee + jurisdiction check)
          const assignment = await assignDepartmentTool({
            reportId: report.id,
            trackingRef: currentTrackingRef,
            categoryId: intake.category_id,
            taluka: intake.location.taluka,
            locationText: intake.location.locationText,
            prefetchedCategory: prefetchedCategory ?? undefined,
            skipReportUpdate: canSkipAssignmentUpdate,
            actor: "AI_SYSTEM",
            model: intake.model,
            confidence: intake.confidence,
            tx,
          });

          // Tool 2: send_webhook (fires work-order webhook on routed/submitted grievance)
          const webhookResult = await sendWebhookTool({
            reportId: report.id,
            trackingRef: currentTrackingRef,
            departmentId: assignment.departmentId,
            mockWebhookId: assignment.mockWebhookId,
            isRealContact: assignment.isRealContact,
            prefetchedIdentity,
            eventType: "WORK_ORDER_ROUTED",
            categoryId: report.categoryId,
            category: report.category,
            subcategory: report.subcategory,
            locationText: report.locationText,
            severity: report.severity,
            policyDecision: report.policyDecision,
            policyReason: report.policyReason,
            identityHidden: decision.identityHidden,
            extra: {
              assigneeId: assignment.assigneeId,
              jurisdictionMatched: assignment.jurisdictionMatched,
            },
            actor: "AI_SYSTEM",
            model: intake.model,
            confidence: intake.confidence,
            tx,
          });

          // Tool 3: send_notification (simulated email + WhatsApp outbox, never real contacts)
          const notificationResult = await sendNotificationTool({
            reportId: report.id,
            trackingRef: currentTrackingRef,
            status: decision.targetStatus,
            category: report.category,
            note: assignment.departmentName
              ? `Assigned to ${assignment.departmentName}`
              : "Queued for officer review",
            departmentId: assignment.departmentId,
            deptIsRealContact: assignment.isRealContact,
            prefetchedIdentity,
            identityHidden: decision.identityHidden,
            channels: ["MOCK_EMAIL", "MOCK_WHATSAPP"],
            actor: "AI_SYSTEM",
            model: intake.model,
            confidence: intake.confidence,
            tx,
          });

          // Tool 4: raise_escalation (when intake safety/abuse or predicted pre-breach/chronic recurrence fires)
          let escalationResult = null;
          if (
            intake.emotion.escalationFlag ||
            initialPrediction.shouldEscalateBeforeDeadline ||
            recurrence.isChronic
          ) {
            const escalationReasons: string[] = [];
            if (intake.emotion.escalationFlag) {
              escalationReasons.push(
                intake.urgency.urgencyReason ||
                  "Intake urgency/safety escalation triggered"
              );
            }
            if (initialPrediction.shouldEscalateBeforeDeadline) {
              escalationReasons.push(
                `Predictive SLA breachRisk=${initialPrediction.breachRisk} (${initialPrediction.breachRiskBand}) [AI-generated, unverified]`
              );
            }
            if (recurrence.isChronic) {
              escalationReasons.push(
                `Chronic recurrence (${recurrence.recentCount} reports in '${recurrence.localityKey}' within 30d)`
              );
            }

            escalationResult = await raiseEscalationTool({
              reportId: report.id,
              reason: escalationReasons.join("; "),
              severity: report.severity,
              level:
                initialPrediction.breachRisk >= 0.85
                  ? "DEPARTMENT_HEAD"
                  : "SUPERVISOR",
              prefetchedReport: {
                id: report.id,
                trackingRef: report.trackingRef,
                clusterId: report.clusterId,
                categoryId: report.categoryId,
                category: report.category,
                subcategory: report.subcategory,
                departmentId: assignment.departmentId,
                locationText: report.locationText,
                severity: report.severity,
                policyDecision: report.policyDecision,
                policyReason: report.policyReason,
                identityHidden: report.identityHidden,
              },
              prefetchedDepartment: assignment.departmentId
                ? {
                    department_id: assignment.departmentId,
                    mock_webhook_id: assignment.mockWebhookId,
                    is_real_contact: assignment.isRealContact,
                  }
                : null,
              prefetchedIdentity,
              actor: "AI_SYSTEM",
              model: intake.model,
              confidence: intake.confidence,
              tx,
            });
          }

          return {
            reportId: report.id,
            auditLogs: [...stageAuditLogs],
            notifications: notificationResult.notifications,
            notification: notificationResult.notifications[0] ?? null,
            webhookEvent: webhookResult,
            escalation: escalationResult,
          };
        },
        { timeout: 90000, maxWait: 15000 }
      );
      break;
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
        const target = Array.isArray(err.meta?.target)
          ? err.meta.target.join(",")
          : String(err.meta?.target ?? "");
        if (target.includes("idempotencyKey") && idempotencyKey) {
          const existing = await prisma.report.findUnique({
            where: { idempotencyKey },
            include: {
              categoryMaster: true,
              department: true,
              auditLogs: { orderBy: { timestamp: "desc" } },
            },
          });
          if (existing) {
            return {
              report: serializeReportForOfficer({
                ...existing,
                citizenIdentity: citizenIdentity ?? null,
              }),
              auditLogs: existing.auditLogs,
              notifications: [] as NotificationList,
              notification: null,
              webhookEvent: null,
              escalation: null,
              idempotentReplay: true,
              runClustering: async () => {},
            };
          }
        }
        if (target.includes("trackingRef") && attempt < 2) {
          const nextRef = await generateTrackingRef(attempt + 1);
          currentTrackingRef =
            attempt === 1
              ? `${nextRef}-${Math.random().toString(36).slice(2, 5).toUpperCase()}`
              : nextRef;
          continue;
        }
      }
      throw err;
    }
  }

  const updatedReport = await prisma.report.findUniqueOrThrow({
    where: { id: persisted.reportId },
    include: {
      categoryMaster: true,
      department: true,
      auditLogs: { orderBy: { timestamp: "desc" } },
    },
  });

  const runClustering = async () => {
    if (skipClustering) return;
    let clusterTimer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        clusterReport({
          id: updatedReport.id,
          category: updatedReport.category,
          categoryId: updatedReport.categoryId,
          lat: updatedReport.lat,
          lng: updatedReport.lng,
          severity: updatedReport.severity,
          escalationFlag: updatedReport.escalationFlag,
          structuredDescription: updatedReport.structuredDescription,
          citizenVoiceSummary: updatedReport.citizenVoiceSummary || "",
          safetyRisk: updatedReport.safetyRisk,
          locationText: updatedReport.locationText,
          durationText: updatedReport.durationText,
          createdAt: updatedReport.createdAt,
          identityHidden: decision.identityHidden,
          citizenIdentity: citizenIdentity ?? null,
        }),
        new Promise<never>((_, reject) => {
          clusterTimer = setTimeout(
            () => reject(new Error("Clustering timed out after 8000ms")),
            8_000
          );
        }),
      ]);
    } catch (e) {
      console.warn("[ActionAgent] Clustering failed or timed out:", e);
    } finally {
      if (clusterTimer) clearTimeout(clusterTimer);
    }
  };

  if (!skipClustering && !deferClustering) {
    await runClustering();
  }

  return {
    report: serializeReportForOfficer({
      ...updatedReport,
      citizenIdentity: citizenIdentity ?? null,
    }),
    auditLogs: persisted.auditLogs,
    notifications: persisted.notifications,
    notification: persisted.notification,
    webhookEvent: persisted.webhookEvent,
    escalation: persisted.escalation,
    idempotentReplay: false,
    runClustering,
  };
}
