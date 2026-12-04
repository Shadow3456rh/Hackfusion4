import { prisma } from "@/lib/db/prisma";
import { writeAudit } from "@/lib/audit/audit";
import { clusterReport } from "@/lib/geo/cluster";
import {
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
import type { IntakeAgentOutput } from "./intake";
import type { RagAgentOutput } from "./rag";
import type { PolicyAgentOutput } from "./policy";
import type { DecisionAgentOutput } from "./decision";

export interface ActionAgentInput {
  trackingRef: string;
  traceId: string;
  intake: IntakeAgentOutput;
  rag: RagAgentOutput;
  policy: PolicyAgentOutput;
  decision: DecisionAgentOutput;
  photoUrls?: string[];
  citizenIdentity?: RawIdentityInput | null;
  skipClustering?: boolean;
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
    citizenIdentity,
    skipClustering = false,
  } = input;

  const [benchmarks, deptBacklogCount, recurrence] = await Promise.all([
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
  ]);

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

  const persisted = await prisma.$transaction(
    async (tx) => {
      const report = await tx.report.create({
        data: {
          trackingRef,
          originalText: intake.originalText,
          originalLanguage: intake.originalLanguage,
          translatedText: intake.translatedText,
          category: intake.category,
          categoryId: intake.category_id,
          departmentId: decision.departmentId,
          assigneeId: decision.assigneeId,
          subcategory: intake.subcategory,
          summary: intake.summary,
          structuredDescription: intake.description,
          structuredDescriptionHi: intake.structuredDescriptionHi,
          structuredDescriptionMr: intake.structuredDescriptionMr,
          citizenVoiceSummary: intake.emotion.citizenVoiceSummary,
          locationText: intake.location.locationText,
          lat: intake.location.coordinates.lat,
          lng: intake.location.coordinates.lng,
          address: intake.location.address,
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
          needsManualReview: decision.needsManualReview,
          status: decision.targetStatus,
          policyDecision: decision.policyDecision,
          policyReason: decision.policyReason,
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
          reasoning: `Persisted report ${trackingRef} with status=${decision.targetStatus}, policyDecision=${decision.policyDecision}, identityHidden=${decision.identityHidden}`,
        },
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

      if (citizenIdentity) {
        parallelOps.push(
          tx.citizenIdentity.create({
            data: {
              reportId: report.id,
              name: citizenIdentity.name ?? null,
              phone: citizenIdentity.phone ?? null,
              email: citizenIdentity.email ?? null,
            },
          })
        );
      }

      const auditPromises = stageAudits.map((stage) =>
        writeAudit(
          {
            actor: "AI_SYSTEM",
            model: intake.model,
            confidence: intake.confidence,
            reasoning: stage.reasoning,
            action: stage.action,
            grievanceId: report.id,
            metadata: {
              traceId,
              policyDecision: decision.policyDecision,
              policyReason: decision.policyReason,
              identityHidden: decision.identityHidden,
            },
          },
          tx
        )
      );

      const [, stageAuditLogs] = await Promise.all([
        Promise.all(parallelOps),
        Promise.all(auditPromises),
      ]);

      // Tool 1: assign_department (resolves responsible dept + assignee + jurisdiction check)
      const assignment = await assignDepartmentTool({
        reportId: report.id,
        trackingRef,
        categoryId: intake.category_id,
        taluka: intake.location.taluka,
        locationText: intake.location.locationText,
        actor: "AI_SYSTEM",
        model: intake.model,
        confidence: intake.confidence,
        tx,
      });

      // Tool 2: send_webhook (fires work-order webhook on routed/submitted grievance)
      const webhookResult = await sendWebhookTool({
        reportId: report.id,
        trackingRef,
        departmentId: assignment.departmentId,
        mockWebhookId: assignment.mockWebhookId,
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
        trackingRef,
        status: decision.targetStatus,
        category: report.category,
        note: assignment.departmentName
          ? `Assigned to ${assignment.departmentName}`
          : "Queued for officer review",
        departmentId: assignment.departmentId,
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
          actor: "AI_SYSTEM",
          model: intake.model,
          confidence: intake.confidence,
          tx,
        });
      }

      const updatedReport = await tx.report.findUniqueOrThrow({
        where: { id: report.id },
        include: {
          categoryMaster: true,
          department: true,
          auditLogs: { orderBy: { timestamp: "desc" } },
        },
      });

      return {
        report: updatedReport,
        auditLogs: [...stageAuditLogs],
        notifications: notificationResult.notifications,
        notification: notificationResult.notifications[0] ?? null,
        webhookEvent: webhookResult,
        escalation: escalationResult,
      };
    },
    { timeout: 30000, maxWait: 10000 }
  );

  if (!skipClustering) {
    try {
      await clusterReport({
        id: persisted.report.id,
        category: persisted.report.category,
        categoryId: persisted.report.categoryId,
        lat: persisted.report.lat,
        lng: persisted.report.lng,
        severity: persisted.report.severity,
        escalationFlag: persisted.report.escalationFlag,
        structuredDescription: persisted.report.structuredDescription,
        citizenVoiceSummary: persisted.report.citizenVoiceSummary || "",
        safetyRisk: persisted.report.safetyRisk,
        locationText: persisted.report.locationText,
        durationText: persisted.report.durationText,
        createdAt: persisted.report.createdAt,
        identityHidden: decision.identityHidden,
        citizenIdentity: citizenIdentity ?? null,
      });
    } catch (e) {
      console.warn("[ActionAgent] Clustering failed:", e);
    }
  }

  return {
    report: serializeReportForOfficer({
      ...persisted.report,
      citizenIdentity: citizenIdentity ?? null,
    }),
    auditLogs: persisted.auditLogs,
    notifications: persisted.notifications,
    notification: persisted.notification,
    webhookEvent: persisted.webhookEvent,
    escalation: persisted.escalation,
  };
}
