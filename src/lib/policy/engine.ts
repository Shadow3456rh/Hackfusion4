import { Prisma, type PolicySchemaField, type PolicyVersion } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";
import { invalidateCatalogCache } from "@/lib/catalog/categories";
import { emitOverviewChange } from "@/lib/realtime/overview-bus";
import { cancelPendingRemindersForReport } from "@/lib/reminders/silent-citizen";
import { writeAudit } from "@/lib/audit/audit";
import { buildMaskedNotification } from "@/lib/privacy/identity";
import { dispatchLiveCitizenEmail } from "@/lib/notifications/citizenEmail";
import { dispatchLiveOfficerEmail } from "@/lib/notifications/officerEmail";
import { settleEmailWithTimeout } from "@/lib/notifications/smtp";
import { predictBreachRisk } from "@/lib/sla/predictor";
import {
  getCachedSlaBenchmarks,
  matchBenchmark,
  refreshSlaBenchmarks,
} from "@/lib/sla/benchmarks";
import {
  computeCanonicalPayloadHash,
  computePolicyDiff,
  isFieldValuePresent,
  normalizeVersionTag,
  parseVersionTag,
  validateDynamicFieldValue,
  validatePolicyProposal,
} from "./validator";
import type {
  PolicyActorContext,
  PolicyFieldType,
  PolicyMigrationStats,
  PolicyPublishProposal,
  PolicySchemaFieldInput,
  PolicySnapshot,
  PolicySnapshotCategoryRule,
  PolicyValidationErrorItem,
  PolicyValidationRules,
} from "./types";

const DAY_MS = 24 * 60 * 60 * 1000;

function toJson(val: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(val)) as Prisma.InputJsonValue;
}

function asRecord(val: unknown): Record<string, unknown> {
  if (val && typeof val === "object" && !Array.isArray(val)) {
    return val as Record<string, unknown>;
  }
  return {};
}

export function serializeSchemaFieldInput(
  f: PolicySchemaField
): PolicySchemaFieldInput {
  return {
    categoryId: f.categoryId,
    fieldName: f.fieldName,
    fieldLabel: f.fieldLabel,
    fieldType: f.fieldType as PolicyFieldType,
    required: f.required,
    validationRules: asRecord(f.validationRules) as PolicyValidationRules,
    helpText: f.helpText,
    displayOrder: f.displayOrder,
    active: f.active,
  };
}

function buildSnapshotFromDb(
  categories: Array<{
    category_id: string;
    category: string;
    subcategory: string;
    responsible_department_id: string;
    responsible_department: string;
    default_assignee: string;
    sla_days: number;
    sensitive: boolean;
    identity_hiding: boolean;
    auto_resolution_allowed: boolean;
    policy_note: string | null;
  }>,
  schemaFields: PolicySchemaFieldInput[]
): PolicySnapshot {
  const categoryRules: PolicySnapshotCategoryRule[] = categories.map((c) => ({
    categoryId: c.category_id,
    category: c.category,
    subcategory: c.subcategory,
    departmentId: c.responsible_department_id,
    departmentName: c.responsible_department,
    defaultAssignee: c.default_assignee,
    slaDays: c.sla_days,
    sensitive: c.sensitive,
    identityHiding: c.identity_hiding,
    autoResolutionAllowed: c.auto_resolution_allowed,
    policyNote: c.policy_note ?? null,
  }));
  return { categoryRules, schemaFields };
}

function buildMergedSnapshot(
  currentSnapshot: PolicySnapshot,
  proposal: PolicyPublishProposal,
  categories: Array<{
    category_id: string;
    category: string;
    subcategory: string;
    responsible_department_id: string;
    responsible_department: string;
    default_assignee: string;
    sla_days: number;
    sensitive: boolean;
    identity_hiding: boolean;
    auto_resolution_allowed: boolean;
    policy_note: string | null;
  }>,
  departments: Array<{ department_id: string; department_name: string }>
): PolicySnapshot {
  const deptNameById = new Map(
    departments.map((d) => [d.department_id, d.department_name])
  );
  const patchByCatId = new Map(
    proposal.categoryRules.map((r) => [r.categoryId, r])
  );

  const categoryRules: PolicySnapshotCategoryRule[] = categories.map((c) => {
    const patch = patchByCatId.get(c.category_id);
    if (!patch) {
      return {
        categoryId: c.category_id,
        category: c.category,
        subcategory: c.subcategory,
        departmentId: c.responsible_department_id,
        departmentName:
          deptNameById.get(c.responsible_department_id) ??
          c.responsible_department,
        defaultAssignee: c.default_assignee,
        slaDays: c.sla_days,
        sensitive: c.sensitive,
        identityHiding: c.identity_hiding,
        autoResolutionAllowed: c.auto_resolution_allowed,
        policyNote: c.policy_note ?? null,
      };
    }

    return {
      categoryId: c.category_id,
      category: c.category,
      subcategory: c.subcategory,
      departmentId: patch.departmentId,
      departmentName:
        deptNameById.get(patch.departmentId) ?? c.responsible_department,
      defaultAssignee: patch.defaultAssignee?.trim() || c.default_assignee,
      slaDays: patch.slaDays,
      sensitive:
        typeof patch.sensitive === "boolean" ? patch.sensitive : c.sensitive,
      identityHiding:
        typeof patch.identityHiding === "boolean"
          ? patch.identityHiding
          : c.identity_hiding,
      autoResolutionAllowed:
        typeof patch.autoResolutionAllowed === "boolean"
          ? patch.autoResolutionAllowed
          : c.auto_resolution_allowed,
      policyNote:
        patch.policyNote !== undefined ? patch.policyNote : c.policy_note,
    };
  });

  // Replace entire schema list if provided; otherwise preserve current fields
  const schemaFields: PolicySchemaFieldInput[] = proposal.schemaFields.map(
    (f, idx) => ({
      categoryId: f.categoryId.trim(),
      fieldName: f.fieldName.trim(),
      fieldLabel: f.fieldLabel.trim(),
      fieldType: f.fieldType,
      required: Boolean(f.required),
      validationRules: f.validationRules ?? {},
      helpText: f.helpText?.trim() || null,
      displayOrder: f.displayOrder ?? idx,
      active: f.active !== false,
    })
  );

  // If caller did not specify any schemaFields and also has none yet, keep existing
  const finalSchema =
    proposal.schemaFields.length === 0 && currentSnapshot.schemaFields.length > 0
      ? currentSnapshot.schemaFields
      : schemaFields;

  return { categoryRules, schemaFields: finalSchema };
}

/**
 * Ensures at least baseline version V1 exists in PostgreSQL, bootstrapped from live Category rows.
 */
export async function ensureActivePolicyVersion(): Promise<
  PolicyVersion & { schemaFields: PolicySchemaField[] }
> {
  const existing = await prisma.policyVersion.findFirst({
    where: { status: "ACTIVE" },
    orderBy: { versionNumber: "desc" },
    include: {
      schemaFields: { orderBy: [{ categoryId: "asc" }, { displayOrder: "asc" }] },
    },
  });
  if (existing) return existing;

  // Atomic bootstrap guarded by unique versionNumber=1
  const categories = await prisma.category.findMany({
    orderBy: { category_id: "asc" },
  });
  const snapshot = buildSnapshotFromDb(categories, []);

  try {
    return await prisma.$transaction(async (tx) => {
      const created = await tx.policyVersion.create({
        data: {
          versionNumber: 1,
          versionTag: "V1",
          status: "ACTIVE",
          summary:
            "Initial baseline policy bootstrapped from live Category & Department catalog.",
          changeReason: "Automatic initial V1 policy bootstrap",
          snapshotJson: toJson(snapshot),
          diffJson: toJson({ categoryChanges: [], fieldChanges: [], totalChanges: 0 }),
          validationSummary: toJson({ valid: true, errors: [] }),
          publishedByEmail: "system@civitas-lens.local",
          activatedAt: new Date(),
        },
        include: { schemaFields: true },
      });

      await tx.policyAuditLog.create({
        data: {
          policyVersionId: created.id,
          versionTag: "V1",
          action: "POLICY_BOOTSTRAP",
          status: "SUCCESS",
          actorEmail: "system@civitas-lens.local",
          actorRole: "SYSTEM",
          reason: "Bootstrapped V1 baseline from existing database catalog.",
          newValueJson: toJson({
            categoriesCount: categories.length,
            schemaFieldsCount: 0,
          }),
        },
      });

      return created;
    });
  } catch {
    // Handle concurrent bootstrap race cleanly
    return prisma.policyVersion.findFirstOrThrow({
      where: { status: "ACTIVE" },
      orderBy: { versionNumber: "desc" },
      include: {
        schemaFields: { orderBy: [{ categoryId: "asc" }, { displayOrder: "asc" }] },
      },
    });
  }
}

export async function getActiveSchemaForCategory(
  categoryId: string | null | undefined
): Promise<{
  versionTag: string;
  policyVersionId: string;
  fields: PolicySchemaFieldInput[];
}> {
  const active = await ensureActivePolicyVersion();
  const matched = active.schemaFields
    .filter(
      (f) =>
        f.active &&
        (f.categoryId === "*" ||
          (Boolean(categoryId) &&
            f.categoryId.toLowerCase() === categoryId!.trim().toLowerCase()))
    )
    .sort((a, b) => a.displayOrder - b.displayOrder)
    .map(serializeSchemaFieldInput);

  return {
    versionTag: active.versionTag,
    policyVersionId: active.id,
    fields: matched,
  };
}

export async function getActivePolicyOverview() {
  const [active, categories, departments, versions] = await Promise.all([
    ensureActivePolicyVersion(),
    prisma.category.findMany({ orderBy: { category_id: "asc" } }),
    prisma.department.findMany({ orderBy: { department_id: "asc" } }),
    prisma.policyVersion.findMany({
      orderBy: { versionNumber: "desc" },
      take: 25,
      select: {
        id: true,
        versionNumber: true,
        versionTag: true,
        previousVersionId: true,
        status: true,
        summary: true,
        changeReason: true,
        diffJson: true,
        validationSummary: true,
        migrationStatsJson: true,
        publishedByEmail: true,
        publishedAt: true,
        activatedAt: true,
      },
    }),
  ]);

  const activeSchemaFields = active.schemaFields.map(serializeSchemaFieldInput);
  const mandatoryFieldsCount = activeSchemaFields.filter(
    (f) => f.active !== false && f.required
  ).length;

  return {
    activeVersion: {
      id: active.id,
      versionNumber: active.versionNumber,
      versionTag: active.versionTag,
      nextExpectedVersionTag: `V${active.versionNumber + 1}`,
      status: active.status,
      summary: active.summary,
      changeReason: active.changeReason,
      publishedByEmail: active.publishedByEmail,
      publishedAt: active.publishedAt,
      activatedAt: active.activatedAt,
      migrationStats: active.migrationStatsJson,
    },
    counts: {
      activeCategories: categories.length,
      configuredDepartments: departments.length,
      activeSlaRules: categories.filter((c) => c.sla_days > 0).length,
      mandatoryFields: mandatoryFieldsCount,
      totalSchemaFields: activeSchemaFields.length,
    },
    categories,
    departments,
    schemaFields: activeSchemaFields,
    versions,
  };
}

export async function previewPolicyImpact(proposal: PolicyPublishProposal): Promise<{
  valid: boolean;
  statusCode: 200 | 400 | 409;
  errors: PolicyValidationErrorItem[];
  expectedVersionTag: string;
  diff: ReturnType<typeof computePolicyDiff> | null;
  impact: {
    openGrievancesEvaluated: number;
    reassignments: number;
    slaRecalculations: number;
    newlyOverdue: number;
    missingInfoPrompts: number;
  } | null;
}> {
  const [active, categories, departments, openReports] = await Promise.all([
    ensureActivePolicyVersion(),
    prisma.category.findMany({ orderBy: { category_id: "asc" } }),
    prisma.department.findMany({ orderBy: { department_id: "asc" } }),
    prisma.report.findMany({
      where: { status: { notIn: ["RESOLVED", "CLOSED"] } },
      select: {
        id: true,
        categoryId: true,
        departmentId: true,
        slaDueAt: true,
        createdAt: true,
        customFieldsJson: true,
      },
    }),
  ]);

  const validation = validatePolicyProposal(proposal, {
    activeVersionNumber: active.versionNumber,
    activeVersionTag: active.versionTag,
    categories,
    departments,
  });

  if (!validation.valid) {
    return {
      valid: false,
      statusCode: validation.statusCode,
      errors: validation.errors,
      expectedVersionTag: `V${active.versionNumber + 1}`,
      diff: null,
      impact: null,
    };
  }

  const prevSnapshot = buildSnapshotFromDb(
    categories,
    active.schemaFields.map(serializeSchemaFieldInput)
  );
  const nextSnapshot = buildMergedSnapshot(
    prevSnapshot,
    proposal,
    categories,
    departments
  );
  const diff = computePolicyDiff(prevSnapshot, nextSnapshot);
  const nextRuleByCat = new Map(
    nextSnapshot.categoryRules.map((r) => [r.categoryId, r])
  );
  const now = Date.now();

  let reassignments = 0;
  let slaRecalculations = 0;
  let newlyOverdue = 0;
  let missingInfoPrompts = 0;

  for (const rep of openReports) {
    if (!rep.categoryId) continue;
    const rule = nextRuleByCat.get(rep.categoryId);
    if (!rule) continue;

    if (rep.departmentId !== rule.departmentId) reassignments += 1;

    const newDueMs = rep.createdAt.getTime() + rule.slaDays * DAY_MS;
    const prevDueMs = rep.slaDueAt?.getTime() ?? null;
    if (prevDueMs === null || Math.abs(prevDueMs - newDueMs) > 60_000) {
      slaRecalculations += 1;
      if (newDueMs <= now && (prevDueMs === null || prevDueMs > now)) {
        newlyOverdue += 1;
      }
    }

    const customFields = asRecord(rep.customFieldsJson);
    const reqFields = nextSnapshot.schemaFields.filter(
      (f) =>
        f.active !== false &&
        f.required &&
        (f.categoryId === "*" || f.categoryId === rep.categoryId)
    );
    for (const f of reqFields) {
      if (!isFieldValuePresent(customFields[f.fieldName])) {
        missingInfoPrompts += 1;
      }
    }
  }

  return {
    valid: true,
    statusCode: 200,
    errors: [],
    expectedVersionTag: `V${active.versionNumber + 1}`,
    diff,
    impact: {
      openGrievancesEvaluated: openReports.length,
      reassignments,
      slaRecalculations,
      newlyOverdue,
      missingInfoPrompts,
    },
  };
}

export async function publishPolicyVersion(
  proposal: PolicyPublishProposal,
  actor: PolicyActorContext,
  options?: { isRollbackFromTag?: string }
): Promise<
  | {
      ok: true;
      idempotentReplay: boolean;
      statusCode: 200 | 201;
      policyVersion: PolicyVersion;
      migrationStats: PolicyMigrationStats;
      diff: ReturnType<typeof computePolicyDiff>;
    }
  | {
      ok: false;
      statusCode: 400 | 409;
      errors: PolicyValidationErrorItem[];
      activeVersionTag: string;
    }
> {
  const active = await ensureActivePolicyVersion();
  const normalizedTag = normalizeVersionTag(proposal.targetVersionTag || "");
  const payloadHash = computeCanonicalPayloadHash({
    targetVersionTag: normalizedTag || proposal.targetVersionTag || "",
    categoryRules: Array.isArray(proposal.categoryRules) ? proposal.categoryRules : [],
    schemaFields: Array.isArray(proposal.schemaFields) ? proposal.schemaFields : [],
  });
  const explicitKey = proposal.idempotencyKey?.trim() || null;

  // ── IDEMPOTENCY CHECK (runs BEFORE sequence check so duplicate V2 replays never fail or duplicate) ──
  const replay = await prisma.policyVersion.findFirst({
    where: {
      OR: [
        ...(explicitKey ? [{ idempotencyKey: explicitKey }] : []),
        ...(normalizedTag
          ? [{ versionTag: normalizedTag, payloadHash }]
          : []),
      ],
    },
  });

  if (replay) {
    return {
      ok: true,
      idempotentReplay: true,
      statusCode: 200,
      policyVersion: replay,
      migrationStats: (replay.migrationStatsJson as unknown as PolicyMigrationStats) ?? {
        openEvaluated: 0,
        reassignedCount: 0,
        slaRecalculatedCount: 0,
        newlyOverdueCount: 0,
        missingInfoRequestsCreated: 0,
        workOrdersReassigned: 0,
        impactedGrievancesCount: 0,
      },
      diff: (replay.diffJson as unknown as ReturnType<typeof computePolicyDiff>) ?? {
        categoryChanges: [],
        fieldChanges: [],
        totalChanges: 0,
      },
    };
  }

  const [categories, departments] = await Promise.all([
    prisma.category.findMany({ orderBy: { category_id: "asc" } }),
    prisma.department.findMany({ orderBy: { department_id: "asc" } }),
  ]);

  const validation = validatePolicyProposal(proposal, {
    activeVersionNumber: active.versionNumber,
    activeVersionTag: active.versionTag,
    categories,
    departments,
  });

  if (!validation.valid) {
    await prisma.policyAuditLog.create({
      data: {
        policyVersionId: active.id,
        versionTag: normalizedTag || proposal.targetVersionTag || null,
        action: "POLICY_PUBLISH_FAILED",
        status: "FAILED",
        actorUserId: actor.userId,
        actorEmail: actor.email,
        actorRole: actor.role,
        reason: proposal.changeReason || "Validation failed during policy publication",
        validationErrorsJson: toJson(validation.errors),
      },
    });
    return {
      ok: false,
      statusCode: validation.statusCode === 409 ? 409 : 400,
      errors: validation.errors,
      activeVersionTag: active.versionTag,
    };
  }

  const prevSnapshot = buildSnapshotFromDb(
    categories,
    active.schemaFields.map(serializeSchemaFieldInput)
  );
  const nextSnapshot = buildMergedSnapshot(
    prevSnapshot,
    proposal,
    categories,
    departments
  );
  const diff = computePolicyDiff(prevSnapshot, nextSnapshot);
  const targetNumber = parseVersionTag(normalizedTag)!;
  const deptById = new Map(departments.map((d) => [d.department_id, d]));
  const prevCatById = new Map(categories.map((c) => [c.category_id, c]));
  const nextRuleByCat = new Map(
    nextSnapshot.categoryRules.map((r) => [r.categoryId, r])
  );

  const benchmarks = await getCachedSlaBenchmarks().catch(() => []);
  const now = new Date();
  const effectiveKey = explicitKey || `auto:${normalizedTag}:${payloadHash.slice(0, 24)}`;

  const txResult = await prisma.$transaction(
    async (tx) => {
      // 1. Mark previous active version as superseded
      await tx.policyVersion.updateMany({
        where: { status: "ACTIVE" },
        data: { status: "SUPERSEDED" },
      });

      // 2. Create immutable new PolicyVersion
      const createdVersion = await tx.policyVersion.create({
        data: {
          versionNumber: targetNumber,
          versionTag: normalizedTag,
          previousVersionId: active.id,
          status: "ACTIVE",
          idempotencyKey: effectiveKey,
          payloadHash,
          summary:
            proposal.summary?.trim() ||
            (options?.isRollbackFromTag
              ? `Rolled back policy to ${options.isRollbackFromTag} configuration as ${normalizedTag}.`
              : `Policy ${normalizedTag}: ${diff.categoryChanges.length} category rule change(s), ${diff.fieldChanges.length} schema field change(s).`),
          changeReason: proposal.changeReason?.trim() || null,
          snapshotJson: toJson(nextSnapshot),
          diffJson: toJson(diff),
          validationSummary: toJson({ valid: true, errors: [] }),
          publishedByUserId: actor.userId,
          publishedByEmail: actor.email,
          activatedAt: now,
        },
      });

      // 3. Persist schema fields for this immutable version
      if (nextSnapshot.schemaFields.length > 0) {
        await tx.policySchemaField.createMany({
          data: nextSnapshot.schemaFields.map((f, idx) => ({
            policyVersionId: createdVersion.id,
            categoryId: f.categoryId,
            fieldName: f.fieldName,
            fieldLabel: f.fieldLabel,
            fieldType: f.fieldType,
            required: Boolean(f.required),
            validationRules: toJson(f.validationRules ?? {}),
            helpText: f.helpText ?? null,
            displayOrder: f.displayOrder ?? idx,
            active: f.active !== false,
          })),
          skipDuplicates: true,
        });
      }

      // 4. Update ONLY changed live Category table rules (single source of truth for SLA, intake & routing)
      for (const rule of nextSnapshot.categoryRules) {
        const prevCat = prevCatById.get(rule.categoryId);
        if (!prevCat) continue;
        const ruleChanged =
          prevCat.responsible_department_id !== rule.departmentId ||
          prevCat.responsible_department !== rule.departmentName ||
          prevCat.default_assignee !== rule.defaultAssignee ||
          prevCat.sla_days !== rule.slaDays ||
          prevCat.sensitive !== rule.sensitive ||
          prevCat.identity_hiding !== rule.identityHiding ||
          prevCat.auto_resolution_allowed !== rule.autoResolutionAllowed ||
          (prevCat.policy_note ?? null) !== (rule.policyNote ?? null);
        if (!ruleChanged) continue;
        await tx.category.update({
          where: { category_id: rule.categoryId },
          data: {
            responsible_department_id: rule.departmentId,
            responsible_department: rule.departmentName,
            default_assignee: rule.defaultAssignee,
            sla_days: rule.slaDays,
            sensitive: rule.sensitive,
            identity_hiding: rule.identityHiding,
            auto_resolution_allowed: rule.autoResolutionAllowed,
            policy_note: rule.policyNote,
          },
        });
      }

      // 5. Migrate ALL affected open grievances (preserving ID, trackingRef, createdAt & history!)
      const openReports = await tx.report.findMany({
        where: { status: { notIn: ["RESOLVED", "CLOSED"] } },
        include: { citizenIdentity: true },
      });

      const backlogCounts = new Map<string, number>();
      for (const r of openReports) {
        const nextDept = r.categoryId
          ? nextRuleByCat.get(r.categoryId)?.departmentId ?? r.departmentId
          : r.departmentId;
        if (nextDept) {
          backlogCounts.set(nextDept, (backlogCounts.get(nextDept) || 0) + 1);
        }
      }

      const stats: PolicyMigrationStats = {
        openEvaluated: openReports.length,
        reassignedCount: 0,
        slaRecalculatedCount: 0,
        newlyOverdueCount: 0,
        missingInfoRequestsCreated: 0,
        workOrdersReassigned: 0,
        impactedGrievancesCount: 0,
      };

      const unchangedReportIds: string[] = [];
      const policyAppRows: Prisma.GrievancePolicyApplicationCreateManyInput[] = [];
      const missingInfoRows: Prisma.MissingInfoRequestCreateManyInput[] = [];
      const statusUpdateRows: Prisma.StatusUpdateCreateManyInput[] = [];
      const auditRows: Prisma.AuditLogCreateManyInput[] = [];
      const webhookRows: Prisma.WebhookEventCreateManyInput[] = [];
      const notificationRows: Prisma.NotificationCreateManyInput[] = [];
      const impactedEmailTargets: Array<{
        reportId: string;
        trackingRef: string;
        status: string;
        prevAssignedOfficerId: string | null;
        deptChanged: boolean;
        newDepartmentId: string;
        departmentName: string;
        newSlaDueAt: Date;
        changesSummary: string;
        missingFieldLabels: string[];
        versionTag: string;
      }> = [];

      for (const rep of openReports) {
        if (!rep.categoryId) continue;
        const rule = nextRuleByCat.get(rep.categoryId);
        if (!rule) continue;

        const prevDeptId = rep.departmentId;
        const prevSlaDueAt = rep.slaDueAt;
        const prevCat = prevCatById.get(rep.categoryId);
        const prevSlaDays = prevCat?.sla_days ?? rule.slaDays;

        // STRICT REQUIREMENT: Recalculate deadline from ORIGINAL submission date (createdAt), NEVER publication date!
        const newSlaDueAt = new Date(
          rep.createdAt.getTime() + rule.slaDays * DAY_MS
        );
        const deptChanged = prevDeptId !== rule.departmentId;
        const slaChanged =
          !prevSlaDueAt ||
          Math.abs(prevSlaDueAt.getTime() - newSlaDueAt.getTime()) > 60_000;

        if (
          slaChanged &&
          newSlaDueAt.getTime() <= now.getTime() &&
          (!prevSlaDueAt || prevSlaDueAt.getTime() > now.getTime())
        ) {
          stats.newlyOverdueCount += 1;
        }

        const customFields = asRecord(rep.customFieldsJson);
        const requiredFields = nextSnapshot.schemaFields.filter(
          (f) =>
            f.active !== false &&
            f.required &&
            (f.categoryId === "*" || f.categoryId === rep.categoryId)
        );
        const missingFields = requiredFields.filter(
          (f) => !isFieldValuePresent(customFields[f.fieldName])
        );

        const changed = deptChanged || slaChanged || missingFields.length > 0;
        if (!changed) {
          unchangedReportIds.push(rep.id);
          continue;
        }

        stats.impactedGrievancesCount += 1;
        if (deptChanged) stats.reassignedCount += 1;
        if (slaChanged) stats.slaRecalculatedCount += 1;

        const benchmark = matchBenchmark(
          benchmarks,
          rep.categoryId,
          rep.locationText
        );
        const prediction = predictBreachRisk({
          status: rep.status,
          createdAt: rep.createdAt,
          slaDueAt: newSlaDueAt,
          slaDays: rule.slaDays,
          disputeCount: rep.disputeCount,
          departmentBacklogCount: backlogCounts.get(rule.departmentId) ?? 0,
          benchmark,
          now,
        });

        await tx.report.update({
          where: { id: rep.id },
          data: {
            departmentId: rule.departmentId,
            assigneeId: deptChanged ? rule.defaultAssignee : rep.assigneeId,
            ...(deptChanged ? { assignedOfficerId: null } : {}),
            slaDueAt: newSlaDueAt,
            breachRisk: prediction.breachRiskBand,
            breachRiskScore: prediction.breachRisk,
            identityHidden: rep.identityHidden || rule.identityHiding,
            appliedPolicyVersionId: createdVersion.id,
            appliedPolicyVersionTag: createdVersion.versionTag,
            lastSlaCheckedAt: now,
          },
        });
        if (deptChanged) {
          await tx.reportAssignment.updateMany({
            where: { reportId: rep.id, active: true },
            data: {
              active: false,
              revokedAt: now,
              revokedReason: `Department reassigned by policy ${createdVersion.versionTag}`,
            },
          });
        }

        const summaryParts: string[] = [];
        if (deptChanged) {
          summaryParts.push(
            `Department reassigned ${prevDeptId || "UNASSIGNED"} -> ${rule.departmentId} (${rule.departmentName})`
          );
        }
        if (slaChanged) {
          summaryParts.push(
            `SLA updated to ${rule.slaDays}d from original submission date (due ${newSlaDueAt.toISOString().slice(0, 10)})`
          );
        }
        if (missingFields.length > 0) {
          summaryParts.push(
            `Missing mandatory field(s) requested: ${missingFields.map((f) => f.fieldLabel).join(", ")}`
          );
        }
        const changesSummary = summaryParts.join("; ");

        policyAppRows.push({
          reportId: rep.id,
          policyVersionId: createdVersion.id,
          versionTag: createdVersion.versionTag,
          previousDepartmentId: prevDeptId,
          newDepartmentId: rule.departmentId,
          previousSlaDueAt: prevSlaDueAt,
          newSlaDueAt,
          previousSlaDays: prevSlaDays,
          newSlaDays: rule.slaDays,
          missingFieldsJson: toJson(missingFields.map((f) => f.fieldName)),
          changesSummary,
        });

        for (const mf of missingFields) {
          missingInfoRows.push({
            reportId: rep.id,
            policyVersionId: createdVersion.id,
            fieldName: mf.fieldName,
            fieldLabel: mf.fieldLabel,
            fieldType: mf.fieldType,
            validationRules: toJson(mf.validationRules ?? {}),
            helpText: mf.helpText ?? null,
            promptMessage: `Your complaint is still active. Could you provide "${mf.fieldLabel}" to help the ${rule.departmentName} team resolve the issue?`,
            status: "PENDING",
          });
          stats.missingInfoRequestsCreated += 1;
        }

        statusUpdateRows.push({
          reportId: rep.id,
          status: rep.status,
          actor: "HUMAN_OFFICER",
          note: `Policy ${createdVersion.versionTag} applied by Superadmin: ${changesSummary}`,
        });

        auditRows.push({
          grievanceId: rep.id,
          userId: actor.userId,
          actor: "HUMAN_OFFICER",
          action: "POLICY_MIGRATION_APPLIED",
          reasoning: `Applied ${createdVersion.versionTag}: ${changesSummary}`,
          metadata: JSON.stringify({
            policyVersionId: createdVersion.id,
            versionTag: createdVersion.versionTag,
            previousDepartmentId: prevDeptId,
            newDepartmentId: rule.departmentId,
            previousSlaDueAt: prevSlaDueAt?.toISOString() ?? null,
            newSlaDueAt: newSlaDueAt.toISOString(),
          }),
        });

        if (deptChanged) {
          const newDept = deptById.get(rule.departmentId);
          webhookRows.push({
            reportId: rep.id,
            departmentId: rule.departmentId,
            mockWebhookId:
              newDept?.mock_webhook_id || `wh_${rule.departmentId.toLowerCase()}`,
            eventType: "WORK_ORDER_REASSIGNED",
            requestPayload: JSON.stringify({
              trackingRef: rep.trackingRef,
              policyVersion: createdVersion.versionTag,
              previousDepartmentId: prevDeptId,
              newDepartmentId: rule.departmentId,
              slaDueAt: newSlaDueAt.toISOString(),
              idempotencyKey: `${rep.id}:${createdVersion.versionTag}:reassign`,
            }),
            status: "DELIVERED",
            httpStatus: 200,
            isRealContact: Boolean(newDept?.is_real_contact),
          });
          stats.workOrdersReassigned += 1;
        }

        if (missingFields.length > 0) {
          const labels = missingFields.map((f) => f.fieldLabel).join(", ");
          const maskedNotif = buildMaskedNotification({
            trackingRef: rep.trackingRef,
            status: rep.status,
            category: rep.category,
            note: `Your complaint is still active. Please provide: ${labels} to help the ${rule.departmentName} team locate and resolve the issue.`,
            identityHidden: rep.identityHidden || rule.identityHiding,
            citizenIdentity: rep.citizenIdentity,
          });
          notificationRows.push({
            reportId: rep.id,
            trackingRef: rep.trackingRef,
            channel: "IN_APP",
            recipient: maskedNotif.recipient,
            subject: `Additional info requested (${createdVersion.versionTag}) — ${rep.trackingRef}`,
            body: maskedNotif.body,
            status: "QUEUED",
            identityMasked: maskedNotif.identityMasked,
            isRealContact: false,
          });
        }

        impactedEmailTargets.push({
          reportId: rep.id,
          trackingRef: rep.trackingRef,
          status: rep.status,
          prevAssignedOfficerId: rep.assignedOfficerId ?? null,
          deptChanged,
          newDepartmentId: rule.departmentId,
          departmentName: rule.departmentName,
          newSlaDueAt,
          changesSummary,
          missingFieldLabels: missingFields.map((f) => f.fieldLabel),
          versionTag: createdVersion.versionTag,
        });
      }

      if (unchangedReportIds.length > 0) {
        await tx.report.updateMany({
          where: { id: { in: unchangedReportIds } },
          data: {
            appliedPolicyVersionId: createdVersion.id,
            appliedPolicyVersionTag: createdVersion.versionTag,
          },
        });
      }
      if (policyAppRows.length > 0) {
        await tx.grievancePolicyApplication.createMany({
          data: policyAppRows,
          skipDuplicates: true,
        });
      }
      if (missingInfoRows.length > 0) {
        await tx.missingInfoRequest.createMany({
          data: missingInfoRows,
          skipDuplicates: true,
        });
      }
      if (statusUpdateRows.length > 0) {
        await tx.statusUpdate.createMany({ data: statusUpdateRows });
      }
      if (auditRows.length > 0) {
        await tx.auditLog.createMany({ data: auditRows });
      }
      if (webhookRows.length > 0) {
        await tx.webhookEvent.createMany({ data: webhookRows });
      }
      if (notificationRows.length > 0) {
        await tx.notification.createMany({ data: notificationRows });
      }

      const finalizedVersion = await tx.policyVersion.update({
        where: { id: createdVersion.id },
        data: { migrationStatsJson: toJson(stats) },
      });

      await tx.policyAuditLog.create({
        data: {
          policyVersionId: createdVersion.id,
          versionTag: createdVersion.versionTag,
          action: options?.isRollbackFromTag
            ? "POLICY_ROLLED_BACK"
            : "POLICY_PUBLISHED",
          status: "SUCCESS",
          actorUserId: actor.userId,
          actorEmail: actor.email,
          actorRole: actor.role,
          reason:
            proposal.changeReason?.trim() ||
            (options?.isRollbackFromTag
              ? `Rolled back to ${options.isRollbackFromTag}`
              : null),
          previousValueJson: toJson(prevSnapshot),
          newValueJson: toJson(nextSnapshot),
        },
      });

      return { finalizedVersion, stats, impactedEmailTargets };
    },
    { timeout: 120000, maxWait: 15000 }
  );

  // Immediately invalidate runtime catalog cache so new grievances see the active policy with zero restart!
  invalidateCatalogCache();
  emitOverviewChange("POLICY_CHANGED");
  void refreshSlaBenchmarks().catch(() => {});

  // Bounded post-commit Gmail SMTP notifications so serverless runtimes don't freeze SMTP mid-flight
  if (txResult.impactedEmailTargets.length > 0) {
    const targets = txResult.impactedEmailTargets;
    await settleEmailWithTimeout(
      (async () => {
        const reassignedDeptIds = Array.from(
          new Set(
            targets.filter((t) => t.deptChanged).map((t) => t.newDepartmentId)
          )
        );
        const deptOfficersByDept = new Map<
          string,
          Array<{ id: string; email: string | null }>
        >();
        if (reassignedDeptIds.length > 0) {
          const deptOfficers = await prisma.profile.findMany({
            where: {
              role: "officer",
              isActive: true,
              departmentId: { in: reassignedDeptIds },
            },
            select: { id: true, email: true, departmentId: true },
          });
          for (const off of deptOfficers) {
            if (!off.departmentId) continue;
            const list = deptOfficersByDept.get(off.departmentId) ?? [];
            if (list.length < 10) {
              list.push({ id: off.id, email: off.email });
              deptOfficersByDept.set(off.departmentId, list);
            }
          }
        }

        const tasks: Array<Promise<unknown>> = [];
        for (const target of targets) {
          const citizenNote =
            target.missingFieldLabels.length > 0
              ? `Policy ${target.versionTag} updated your complaint: ${target.changesSummary}. Please open My Reports to provide the requested details.`
              : `Policy ${target.versionTag} updated your complaint: ${target.changesSummary}.`;

          tasks.push(
            dispatchLiveCitizenEmail({
              reportId: target.reportId,
              status: target.status,
              note: citizenNote,
            })
          );

          if (target.prevAssignedOfficerId) {
            const officerSubjectPrefix = target.deptChanged
              ? `Policy Reassignment (${target.trackingRef})`
              : `Policy Update (${target.trackingRef})`;
            const officerNote = target.deptChanged
              ? `Policy ${target.versionTag} reassigned case ${target.trackingRef} to ${target.departmentName}. It has been removed from your active queue. Summary: ${target.changesSummary}.`
              : `Policy ${target.versionTag} updated your assigned case ${target.trackingRef}: ${target.changesSummary}.`;

            tasks.push(
              dispatchLiveOfficerEmail({
                reportId: target.reportId,
                officerUserId: target.prevAssignedOfficerId,
                status: target.status,
                subjectPrefix: officerSubjectPrefix,
                departmentName: target.departmentName,
                slaDueAt: target.newSlaDueAt,
                note: officerNote,
              })
            );
          }

          if (target.deptChanged) {
            const nextDeptOfficers =
              deptOfficersByDept.get(target.newDepartmentId) ?? [];
            for (const off of nextDeptOfficers) {
              if (off.id === target.prevAssignedOfficerId) continue;
              tasks.push(
                dispatchLiveOfficerEmail({
                  reportId: target.reportId,
                  officerUserId: off.id,
                  officerEmail: off.email,
                  status: target.status,
                  subjectPrefix: `Policy Routed Case (${target.trackingRef})`,
                  departmentName: target.departmentName,
                  slaDueAt: target.newSlaDueAt,
                  note: `Policy ${target.versionTag} routed case ${target.trackingRef} to your department (${target.departmentName}). Summary: ${target.changesSummary}.`,
                })
              );
            }
          }
        }

        await Promise.allSettled(tasks);
      })(),
      8_000
    );
  }

  return {
    ok: true,
    idempotentReplay: false,
    statusCode: 201,
    policyVersion: txResult.finalizedVersion,
    migrationStats: txResult.stats,
    diff,
  };
}

export async function rollbackPolicyVersion(
  params: { targetVersionTag: string; reason: string; idempotencyKey?: string },
  actor: PolicyActorContext
) {
  const active = await ensureActivePolicyVersion();
  const normalizedTarget = normalizeVersionTag(params.targetVersionTag || "");

  const target = await prisma.policyVersion.findUnique({
    where: { versionTag: normalizedTarget },
  });
  if (!target) {
    return {
      ok: false as const,
      statusCode: 404 as const,
      errors: [
        {
          code: "TARGET_VERSION_NOT_FOUND",
          field: "targetVersionTag",
          message: `Policy version "${params.targetVersionTag}" not found.`,
        },
      ],
      activeVersionTag: active.versionTag,
    };
  }
  if (target.id === active.id) {
    return {
      ok: false as const,
      statusCode: 400 as const,
      errors: [
        {
          code: "ALREADY_ACTIVE",
          field: "targetVersionTag",
          message: `Policy version ${target.versionTag} is already active.`,
        },
      ],
      activeVersionTag: active.versionTag,
    };
  }

  const targetSnapshot = target.snapshotJson as unknown as PolicySnapshot;
  const nextTag = `V${active.versionNumber + 1}`;

  return publishPolicyVersion(
    {
      targetVersionTag: nextTag,
      idempotencyKey: params.idempotencyKey,
      summary: `Rollback to ${target.versionTag} configuration (published as ${nextTag}).`,
      changeReason: params.reason,
      categoryRules: targetSnapshot.categoryRules.map((r) => ({
        categoryId: r.categoryId,
        departmentId: r.departmentId,
        slaDays: r.slaDays,
        defaultAssignee: r.defaultAssignee,
        sensitive: r.sensitive,
        identityHiding: r.identityHiding,
        autoResolutionAllowed: r.autoResolutionAllowed,
        policyNote: r.policyNote,
      })),
      schemaFields: targetSnapshot.schemaFields ?? [],
    },
    actor,
    { isRollbackFromTag: target.versionTag }
  );
}

export async function submitMissingFieldResponses(params: {
  reportIdOrRef: string;
  responses: Record<string, unknown>;
  actor: { userId: string; email: string | null; role: string; isStaff: boolean };
}) {
  const report = await prisma.report.findFirst({
    where: {
      OR: [{ id: params.reportIdOrRef }, { trackingRef: params.reportIdOrRef }],
    },
    include: {
      missingInfoRequests: {
        where: { status: "PENDING" },
        orderBy: { createdAt: "asc" },
      },
    },
  });

  if (!report) {
    return { ok: false as const, statusCode: 404 as const, error: "Grievance report not found" };
  }
  if (!params.actor.isStaff && report.userId !== params.actor.userId) {
    return {
      ok: false as const,
      statusCode: 403 as const,
      error: "Forbidden: you can only update your own grievance reports",
    };
  }

  if (report.missingInfoRequests.length === 0) {
    return {
      ok: false as const,
      statusCode: 400 as const,
      error: "No pending mandatory field requests on this report.",
    };
  }

  const fieldErrors: Array<{ fieldName: string; message: string }> = [];
  const updatedCustomFields = { ...asRecord(report.customFieldsJson) };
  const toResolve: Array<{ id: string; fieldName: string; fieldLabel: string; serializedValue: string }> = [];

  for (const req of report.missingInfoRequests) {
    if (!(req.fieldName in params.responses)) continue;
    const rawVal = params.responses[req.fieldName];
    const check = validateDynamicFieldValue(
      {
        fieldName: req.fieldName,
        fieldLabel: req.fieldLabel,
        fieldType: req.fieldType,
        required: true,
        validationRules: asRecord(req.validationRules) as PolicyValidationRules,
      },
      rawVal
    );
    if (!check.valid || check.normalized === null) {
      fieldErrors.push({
        fieldName: req.fieldName,
        message: check.error || `Invalid value for ${req.fieldLabel}.`,
      });
      continue;
    }
    updatedCustomFields[req.fieldName] = check.normalized;
    toResolve.push({
      id: req.id,
      fieldName: req.fieldName,
      fieldLabel: req.fieldLabel,
      serializedValue: String(check.normalized),
    });
  }

  if (fieldErrors.length > 0) {
    return {
      ok: false as const,
      statusCode: 400 as const,
      error: fieldErrors[0].message,
      fieldErrors,
    };
  }

  if (toResolve.length === 0) {
    return {
      ok: false as const,
      statusCode: 400 as const,
      error: "Please provide at least one requested field value.",
    };
  }

  const now = new Date();
  const updated = await prisma.$transaction(async (tx) => {
    for (const item of toResolve) {
      await tx.missingInfoRequest.update({
        where: { id: item.id },
        data: {
          status: "ANSWERED",
          responseValue: item.serializedValue,
          respondedAt: now,
          respondedByUserId: params.actor.userId,
        },
      });
    }

    const updatedReport = await tx.report.update({
      where: { id: report.id },
      data: {
        customFieldsJson: toJson(updatedCustomFields),
      },
      include: {
        missingInfoRequests: { orderBy: { createdAt: "asc" } },
        policyApplications: { orderBy: { appliedAt: "desc" } },
      },
    });

    const summary = toResolve
      .map((i) => `${i.fieldLabel}: ${i.serializedValue}`)
      .join(", ");

    await tx.statusUpdate.create({
      data: {
        reportId: report.id,
        status: report.status,
        actor: "CITIZEN",
        note: `Submitted policy-required details (${summary})`,
      },
    });

    await tx.policyAuditLog.create({
      data: {
        policyVersionId: report.appliedPolicyVersionId,
        versionTag: report.appliedPolicyVersionTag,
        action: "POLICY_MISSING_INFO_SUBMITTED",
        status: "SUCCESS",
        actorUserId: params.actor.userId,
        actorEmail: params.actor.email,
        actorRole: params.actor.role,
        reason: `Citizen provided missing mandatory fields for ${report.trackingRef}`,
        newValueJson: toJson({
          reportId: report.id,
          trackingRef: report.trackingRef,
          fields: toResolve.map((i) => i.fieldName),
        }),
      },
    });

    return updatedReport;
  });

  await cancelPendingRemindersForReport(report.id).catch(() => {});

  return { ok: true as const, report: updated, resolvedCount: toResolve.length };
}
