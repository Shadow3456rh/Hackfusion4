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
import {
  extractTalukaFromText,
  parseAndValidatePolicyCsvBundle,
  resolveEffectivePolicyRule,
  type PolicyCsvBundleInput,
  type EffectivePolicyResolution,
} from "./csv-bundle";
import type {
  PolicyActorContext,
  PolicyCsvValidationError,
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
  const [active, categories, departments, versions, localRulesCount] = await Promise.all([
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
    prisma.policyVersion
      .findFirst({
        where: { status: "ACTIVE" },
        orderBy: { versionNumber: "desc" },
        select: { _count: { select: { localRules: true } } },
      })
      .then((v) => v?._count.localRules ?? 0)
      .catch(() => 0),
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
      localRules: localRulesCount,
    },
    categories,
    departments,
    schemaFields: activeSchemaFields,
    versions,
  };
}

/**
 * Resolves the effective routing, SLA, review flag, evidence mode, and escalation window
 * for a (categoryId, talukaOrLocation) pair using the active PolicyVersion's local rules.
 * Returns null if the category does not exist.
 */
export async function resolveActiveEffectivePolicy(
  categoryId: string,
  talukaOrLocation?: string | null
): Promise<EffectivePolicyResolution | null> {
  const [active, category, departments] = await Promise.all([
    ensureActivePolicyVersion(),
    prisma.category.findUnique({ where: { category_id: categoryId } }),
    prisma.department.findMany({
      select: { department_id: true, department_name: true },
    }),
  ]);
  if (!category) return null;

  const rules = await prisma.policyLocalRule.findMany({
    where: { policyVersionId: active.id, categoryId },
  });

  let matchedLocalRule: (typeof rules)[number] | null = null;
  if (rules.length > 0 && talukaOrLocation) {
    const trimmed = talukaOrLocation.trim().toLowerCase();
    matchedLocalRule =
      rules.find((r) => r.taluka.trim().toLowerCase() === trimmed) ?? null;
    if (!matchedLocalRule) {
      const extracted = extractTalukaFromText(
        talukaOrLocation,
        rules.map((r) => r.taluka)
      );
      if (extracted) {
        matchedLocalRule =
          rules.find(
            (r) => r.taluka.trim().toLowerCase() === extracted.toLowerCase()
          ) ?? null;
      }
    }
  }

  const departmentsById = new Map(
    departments.map((d) => [d.department_id, { departmentName: d.department_name }])
  );

  return resolveEffectivePolicyRule({
    category: {
      categoryId: category.category_id,
      departmentId: category.responsible_department_id,
      departmentName: category.responsible_department,
      defaultAssignee: category.default_assignee,
      slaDays: category.sla_days,
      sensitive: category.sensitive,
      identityHiding: category.identity_hiding,
      autoResolutionAllowed: category.auto_resolution_allowed,
      evidenceMode: category.evidence_mode,
      escalationHours: category.escalation_hours,
    },
    localRule: matchedLocalRule
      ? {
          departmentId: matchedLocalRule.departmentId,
          slaDays: matchedLocalRule.slaDays,
          requireReview: matchedLocalRule.requireReview,
        }
      : null,
    departmentsById,
  });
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

      const evaluatedReportIds: string[] = [];

      for (const rep of openReports) {
        if (!rep.categoryId) continue;
        const rule = nextRuleByCat.get(rep.categoryId);
        if (!rule) continue;
        evaluatedReportIds.push(rep.id);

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
          (f) =>
            !isFieldValuePresent(customFields[f.fieldName]) ||
            !validateDynamicFieldValue(f, customFields[f.fieldName]).valid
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
      if (evaluatedReportIds.length > 0) {
        await tx.missingInfoRequest.updateMany({
          where: {
            reportId: { in: evaluatedReportIds },
            status: "PENDING",
            policyVersionId: { not: createdVersion.id },
          },
          data: { status: "SUPERSEDED" },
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
  params: {
    targetVersionTag: string;
    reason: string;
    categoryId?: string;
    idempotencyKey?: string;
  },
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
  if (!params.categoryId && target.id === active.id) {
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
  const activeSnapshot = active.snapshotJson as unknown as PolicySnapshot;
  const nextTag = `V${active.versionNumber + 1}`;

  if (params.categoryId) {
    const catId = params.categoryId.trim();
    const targetRule = targetSnapshot.categoryRules.find(
      (r) => r.categoryId === catId
    );
    if (!targetRule) {
      return {
        ok: false as const,
        statusCode: 404 as const,
        errors: [
          {
            code: "CATEGORY_NOT_IN_VERSION",
            field: "categoryId",
            message: `Category "${catId}" was not found in version ${target.versionTag}.`,
          },
        ],
        activeVersionTag: active.versionTag,
      };
    }

    const mergedRules = activeSnapshot.categoryRules.map((r) =>
      r.categoryId === catId ? targetRule : r
    );
    if (!mergedRules.some((r) => r.categoryId === catId)) {
      mergedRules.push(targetRule);
    }

    const preservedFields = (activeSnapshot.schemaFields ?? []).filter(
      (f) => f.categoryId !== catId
    );
    const targetCatFields = (targetSnapshot.schemaFields ?? []).filter(
      (f) => f.categoryId === catId
    );
    const mergedFields = [...preservedFields, ...targetCatFields];

    return publishPolicyVersion(
      {
        targetVersionTag: nextTag,
        idempotencyKey: params.idempotencyKey,
        summary: `Switched category ${catId} (${targetRule.category}) to ${target.versionTag} configuration (published as ${nextTag}).`,
        changeReason: params.reason,
        categoryRules: mergedRules.map((r) => ({
          categoryId: r.categoryId,
          departmentId: r.departmentId,
          slaDays: r.slaDays,
          defaultAssignee: r.defaultAssignee,
          sensitive: r.sensitive,
          identityHiding: r.identityHiding,
          autoResolutionAllowed: r.autoResolutionAllowed,
          policyNote: r.policyNote,
        })),
        schemaFields: mergedFields,
      },
      actor,
      { isRollbackFromTag: target.versionTag }
    );
  }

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

export interface PolicyCsvImportPreview {
  sourceBundleVersion: string;
  targetVersionTag: string;
  departmentsCount: number;
  departmentsAdded: number;
  categoriesCount: number;
  categoriesAdded: number;
  localRulesCount: number;
  schemaFieldsCount: number;
  hasEvidenceMode: boolean;
  hasEscalationHours: boolean;
  openEvaluated: number;
  reassignments: number;
  slaRecalculations: number;
  newlyOverdue: number;
  missingOrInvalidFieldPrompts: number;
  localRuleMatches: number;
}

/**
 * Extension 01 Official Lab: Atomically imports a 4-file CSV policy snapshot
 * (department_directory.csv, grievance_category_master.csv, local_rules.csv, fields.csv).
 * Never imports policy_cases.csv. Never partially applies an invalid bundle.
 */
export async function importPolicyCsvBundle(
  input: PolicyCsvBundleInput,
  actor: PolicyActorContext,
  options?: { dryRun?: boolean; idempotencyKey?: string }
): Promise<
  | {
      ok: true;
      dryRun: true;
      statusCode: 200;
      preview: PolicyCsvImportPreview;
    }
  | {
      ok: true;
      dryRun: false;
      idempotentReplay: boolean;
      statusCode: 200 | 201;
      policyVersion: PolicyVersion;
      migrationStats: PolicyMigrationStats;
      preview: PolicyCsvImportPreview;
    }
  | {
      ok: false;
      statusCode: 400;
      errors: PolicyCsvValidationError[];
      activeVersionTag: string;
    }
> {
  const active = await ensureActivePolicyVersion();
  const parsed = parseAndValidatePolicyCsvBundle(input);

  if (!parsed.ok) {
    if (!options?.dryRun) {
      await prisma.policyAuditLog.create({
        data: {
          policyVersionId: active.id,
          versionTag: input.versionLabel?.trim().toUpperCase() || null,
          action: "POLICY_PUBLISH_FAILED",
          status: "FAILED",
          actorUserId: actor.userId,
          actorEmail: actor.email,
          actorRole: actor.role,
          reason: `CSV bundle validation failed (${parsed.errors.length} error(s))`,
          validationErrorsJson: toJson(parsed.errors),
        },
      });
    }
    return {
      ok: false,
      statusCode: 400,
      errors: parsed.errors,
      activeVersionTag: active.versionTag,
    };
  }

  const bundle = parsed.bundle;
  const explicitKey = options?.idempotencyKey?.trim() || null;

  // Idempotency check BEFORE creating any version or work orders
  const existingReplay = await prisma.policyVersion.findFirst({
    where: {
      OR: [
        ...(explicitKey ? [{ idempotencyKey: explicitKey }] : []),
        { payloadHash: bundle.payloadHash },
      ],
    },
  });

  if (existingReplay && !options?.dryRun) {
    const existingStats =
      (existingReplay.migrationStatsJson as unknown as PolicyMigrationStats) ?? {
        openEvaluated: 0,
        reassignedCount: 0,
        slaRecalculatedCount: 0,
        newlyOverdueCount: 0,
        missingInfoRequestsCreated: 0,
        workOrdersReassigned: 0,
        impactedGrievancesCount: 0,
      };
    return {
      ok: true,
      dryRun: false,
      idempotentReplay: true,
      statusCode: 200,
      policyVersion: existingReplay,
      migrationStats: existingStats,
      preview: {
        sourceBundleVersion: bundle.versionLabel,
        targetVersionTag: existingReplay.versionTag,
        departmentsCount: bundle.departments.length,
        departmentsAdded: 0,
        categoriesCount: bundle.categories.length,
        categoriesAdded: 0,
        localRulesCount: bundle.localRules.length,
        schemaFieldsCount: bundle.schemaFields.length,
        hasEvidenceMode: bundle.hasEvidenceModeColumn,
        hasEscalationHours: bundle.hasEscalationHoursColumn,
        openEvaluated: existingStats.openEvaluated,
        reassignments: existingStats.reassignedCount,
        slaRecalculations: existingStats.slaRecalculatedCount,
        newlyOverdue: existingStats.newlyOverdueCount,
        missingOrInvalidFieldPrompts: existingStats.missingInfoRequestsCreated,
        localRuleMatches: 0,
      },
    };
  }

  const [existingDepartments, existingCategories, openReports, maxVersionRow] =
    await Promise.all([
      prisma.department.findMany({ select: { department_id: true } }),
      prisma.category.findMany(),
      prisma.report.findMany({
        where: { status: { notIn: ["RESOLVED", "CLOSED", "REJECTED"] } },
        include: { citizenIdentity: true },
      }),
      prisma.policyVersion.findFirst({
        orderBy: { versionNumber: "desc" },
        select: { versionNumber: true },
      }),
    ]);

  const existingDeptIds = new Set(existingDepartments.map((d) => d.department_id));
  const prevCatById = new Map(existingCategories.map((c) => [c.category_id, c]));
  const departmentsById = new Map(
    bundle.departments.map((d) => [
      d.departmentId,
      { departmentName: d.departmentName },
    ])
  );
  const deptSnapById = new Map(bundle.departments.map((d) => [d.departmentId, d]));
  const bundleCatById = new Map(bundle.categories.map((c) => [c.categoryId, c]));

  const localRulesByCat = new Map<string, typeof bundle.localRules>();
  const allTalukas = new Set<string>();
  for (const lr of bundle.localRules) {
    allTalukas.add(lr.taluka);
    const list = localRulesByCat.get(lr.categoryId) ?? [];
    list.push(lr);
    localRulesByCat.set(lr.categoryId, list);
  }
  const talukaList = Array.from(allTalukas);

  const schemaFieldsByCat = new Map<string, PolicySchemaFieldInput[]>();
  for (const f of bundle.schemaFields) {
    const list = schemaFieldsByCat.get(f.categoryId) ?? [];
    list.push(f);
    schemaFieldsByCat.set(f.categoryId, list);
  }

  // Determine non-colliding version tag/number (preserves earlier manual V2 if already taken)
  const requestedNum = parseVersionTag(bundle.versionLabel);
  const nextSeqNum = (maxVersionRow?.versionNumber ?? active.versionNumber) + 1;
  const requestedTaken = requestedNum
    ? Boolean(
        await prisma.policyVersion.findFirst({
          where: {
            OR: [
              { versionNumber: requestedNum },
              { versionTag: bundle.versionLabel },
            ],
          },
          select: { id: true },
        })
      )
    : true;
  const targetVersionNumber =
    requestedNum && !requestedTaken ? requestedNum : nextSeqNum;
  const targetVersionTag =
    requestedNum && !requestedTaken ? bundle.versionLabel : `V${nextSeqNum}`;

  const now = new Date();
  let previewReassignments = 0;
  let previewSlaRecalcs = 0;
  let previewNewlyOverdue = 0;
  let previewMissingOrInvalid = 0;
  let previewLocalMatches = 0;

  for (const rep of openReports) {
    if (!rep.categoryId) continue;
    const cat = bundleCatById.get(rep.categoryId);
    if (!cat) continue;
    const catLocalRules = localRulesByCat.get(rep.categoryId) ?? [];
    const taluka = extractTalukaFromText(
      [rep.locationText, rep.address].filter(Boolean).join(" "),
      talukaList
    );
    const matchedLocal = taluka
      ? catLocalRules.find(
          (r) => r.taluka.toLowerCase() === taluka.toLowerCase()
        ) ?? null
      : null;
    if (matchedLocal) previewLocalMatches += 1;

    const eff = resolveEffectivePolicyRule({
      category: cat,
      localRule: matchedLocal,
      departmentsById,
    });
    if (rep.departmentId !== eff.departmentId) previewReassignments += 1;
    const newDueMs = rep.createdAt.getTime() + eff.slaDays * DAY_MS;
    const prevDueMs = rep.slaDueAt?.getTime() ?? null;
    if (prevDueMs === null || Math.abs(prevDueMs - newDueMs) > 60_000) {
      previewSlaRecalcs += 1;
      if (newDueMs <= now.getTime() && (prevDueMs === null || prevDueMs > now.getTime())) {
        previewNewlyOverdue += 1;
      }
    }
    const customFields = asRecord(rep.customFieldsJson);
    const reqFields = schemaFieldsByCat.get(rep.categoryId) ?? [];
    for (const f of reqFields) {
      const check = validateDynamicFieldValue(f, customFields[f.fieldName]);
      if (!check.valid) previewMissingOrInvalid += 1;
    }
  }

  const preview: PolicyCsvImportPreview = {
    sourceBundleVersion: bundle.versionLabel,
    targetVersionTag,
    departmentsCount: bundle.departments.length,
    departmentsAdded: bundle.departments.filter(
      (d) => !existingDeptIds.has(d.departmentId)
    ).length,
    categoriesCount: bundle.categories.length,
    categoriesAdded: bundle.categories.filter(
      (c) => !prevCatById.has(c.categoryId)
    ).length,
    localRulesCount: bundle.localRules.length,
    schemaFieldsCount: bundle.schemaFields.length,
    hasEvidenceMode: bundle.hasEvidenceModeColumn,
    hasEscalationHours: bundle.hasEscalationHoursColumn,
    openEvaluated: openReports.length,
    reassignments: previewReassignments,
    slaRecalculations: previewSlaRecalcs,
    newlyOverdue: previewNewlyOverdue,
    missingOrInvalidFieldPrompts: previewMissingOrInvalid,
    localRuleMatches: previewLocalMatches,
  };

  if (options?.dryRun) {
    return {
      ok: true,
      dryRun: true,
      statusCode: 200,
      preview,
    };
  }

  const prevSnapshot = buildSnapshotFromDb(
    existingCategories,
    active.schemaFields.map(serializeSchemaFieldInput)
  );
  const nextSnapshot: PolicySnapshot = {
    categoryRules: bundle.categories,
    schemaFields: bundle.schemaFields,
    localRules: bundle.localRules,
    departments: bundle.departments,
    sourceBundleVersion: bundle.versionLabel,
  };
  const diff = computePolicyDiff(prevSnapshot, nextSnapshot);
  const benchmarks = await getCachedSlaBenchmarks().catch(() => []);
  const effectiveKey =
    explicitKey || `csv:${bundle.versionLabel}:${bundle.payloadHash.slice(0, 24)}`;

  const txResult = await prisma.$transaction(
    async (tx) => {
      // 1. Supersede current active policy
      await tx.policyVersion.updateMany({
        where: { status: "ACTIVE" },
        data: { status: "SUPERSEDED" },
      });

      // 2. Create immutable PolicyVersion
      const createdVersion = await tx.policyVersion.create({
        data: {
          versionNumber: targetVersionNumber,
          versionTag: targetVersionTag,
          previousVersionId: active.id,
          status: "ACTIVE",
          idempotencyKey: effectiveKey,
          payloadHash: bundle.payloadHash,
          summary: `CSV Bundle ${bundle.versionLabel} activated as ${targetVersionTag}: ${bundle.departments.length} depts, ${bundle.categories.length} categories, ${bundle.localRules.length} local rules, ${bundle.schemaFields.length} schema field links.`,
          changeReason: `Official CSV snapshot import (${bundle.versionLabel})`,
          snapshotJson: toJson(nextSnapshot),
          diffJson: toJson(diff),
          validationSummary: toJson({ valid: true, errors: [] }),
          publishedByUserId: actor.userId,
          publishedByEmail: actor.email,
          activatedAt: now,
        },
      });

      // 3. Upsert all Departments (e.g. D001-D028)
      for (const d of bundle.departments) {
        await tx.department.upsert({
          where: { department_id: d.departmentId },
          update: {
            department_name: d.departmentName,
            service_scope: d.serviceScope,
            jurisdiction_type: d.jurisdictionType,
            jurisdiction_mapping: d.jurisdictionMapping,
            contact_email_demo: d.contactEmailDemo,
            contact_channel: d.contactChannel,
            mock_webhook_id: d.mockWebhookId,
            is_real_contact: d.isRealContact,
            notes: d.notes,
          },
          create: {
            department_id: d.departmentId,
            department_name: d.departmentName,
            service_scope: d.serviceScope,
            jurisdiction_type: d.jurisdictionType,
            jurisdiction_mapping: d.jurisdictionMapping,
            contact_email_demo: d.contactEmailDemo,
            contact_channel: d.contactChannel,
            mock_webhook_id: d.mockWebhookId,
            is_real_contact: d.isRealContact,
            notes: d.notes,
          },
        });
      }

      // 4. Upsert all Categories (e.g. C001-C040/50/60)
      for (const c of bundle.categories) {
        await tx.category.upsert({
          where: { category_id: c.categoryId },
          update: {
            category: c.category,
            subcategory: c.subcategory,
            responsible_department_id: c.departmentId,
            responsible_department: c.departmentName,
            default_assignee: c.defaultAssignee,
            sla_days: c.slaDays,
            sensitive: c.sensitive,
            identity_hiding: c.identityHiding,
            default_priority: c.defaultPriority || "MEDIUM",
            auto_resolution_allowed: c.autoResolutionAllowed,
            policy_note: c.policyNote,
            required_fields: c.requiredFields?.join("|") || null,
            evidence_mode: c.evidenceMode || "default",
            escalation_hours: c.escalationHours || "24|12",
          },
          create: {
            category_id: c.categoryId,
            category: c.category,
            subcategory: c.subcategory,
            responsible_department_id: c.departmentId,
            responsible_department: c.departmentName,
            default_assignee: c.defaultAssignee,
            sla_days: c.slaDays,
            sensitive: c.sensitive,
            identity_hiding: c.identityHiding,
            default_priority: c.defaultPriority || "MEDIUM",
            auto_resolution_allowed: c.autoResolutionAllowed,
            policy_note: c.policyNote,
            required_fields: c.requiredFields?.join("|") || null,
            evidence_mode: c.evidenceMode || "default",
            escalation_hours: c.escalationHours || "24|12",
          },
        });
      }

      // 5. Store PolicySchemaField and PolicyLocalRule rows for this immutable version
      if (bundle.schemaFields.length > 0) {
        await tx.policySchemaField.createMany({
          data: bundle.schemaFields.map((f, idx) => ({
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

      if (bundle.localRules.length > 0) {
        await tx.policyLocalRule.createMany({
          data: bundle.localRules.map((lr) => ({
            policyVersionId: createdVersion.id,
            categoryId: lr.categoryId,
            taluka: lr.taluka,
            departmentId: lr.departmentId,
            slaDays: lr.slaDays,
            requireReview: lr.requireReview,
          })),
          skipDuplicates: true,
        });
      }

      // 6. Re-evaluate ALL open grievances against effective (category, taluka) rules
      const backlogCounts = new Map<string, number>();
      for (const r of openReports) {
        const nextDept = r.categoryId
          ? bundleCatById.get(r.categoryId)?.departmentId ?? r.departmentId
          : r.departmentId;
        if (nextDept) backlogCounts.set(nextDept, (backlogCounts.get(nextDept) || 0) + 1);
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

      const evaluatedReportIds: string[] = [];

      for (const rep of openReports) {
        if (!rep.categoryId) continue;
        const cat = bundleCatById.get(rep.categoryId);
        if (!cat) continue;
        evaluatedReportIds.push(rep.id);

        const catLocalRules = localRulesByCat.get(rep.categoryId) ?? [];
        const matchedTaluka = extractTalukaFromText(
          [rep.locationText, rep.address].filter(Boolean).join(" "),
          talukaList
        );
        const matchedLocal = matchedTaluka
          ? catLocalRules.find(
              (r) => r.taluka.toLowerCase() === matchedTaluka.toLowerCase()
            ) ?? null
          : null;
        const eff = resolveEffectivePolicyRule({
          category: cat,
          localRule: matchedLocal,
          departmentsById,
        });

        const prevDeptId = rep.departmentId;
        const prevSlaDueAt = rep.slaDueAt;
        const prevCat = prevCatById.get(rep.categoryId);
        const prevSlaDays = prevCat?.sla_days ?? eff.slaDays;
        const newSlaDueAt = new Date(rep.createdAt.getTime() + eff.slaDays * DAY_MS);

        const deptChanged = prevDeptId !== eff.departmentId;
        const slaChanged =
          !prevSlaDueAt || Math.abs(prevSlaDueAt.getTime() - newSlaDueAt.getTime()) > 60_000;
        const reviewAdded = eff.requiresHumanReview && !rep.needsManualReview;

        if (
          slaChanged &&
          newSlaDueAt.getTime() <= now.getTime() &&
          (!prevSlaDueAt || prevSlaDueAt.getTime() > now.getTime())
        ) {
          stats.newlyOverdueCount += 1;
        }

        const customFields = asRecord(rep.customFieldsJson);
        const reqFields = schemaFieldsByCat.get(rep.categoryId) ?? [];
        const flaggedFields: Array<{
          field: PolicySchemaFieldInput;
          reason: "MISSING" | "INVALID";
          errorText?: string;
        }> = [];
        for (const f of reqFields) {
          if (!isFieldValuePresent(customFields[f.fieldName])) {
            flaggedFields.push({ field: f, reason: "MISSING" });
          } else {
            const check = validateDynamicFieldValue(f, customFields[f.fieldName]);
            if (!check.valid) {
              flaggedFields.push({
                field: f,
                reason: "INVALID",
                errorText: check.error,
              });
            }
          }
        }

        if (!deptChanged && !slaChanged && !reviewAdded && flaggedFields.length === 0) {
          unchangedReportIds.push(rep.id);
          continue;
        }

        stats.impactedGrievancesCount += 1;
        if (deptChanged) stats.reassignedCount += 1;
        if (slaChanged) stats.slaRecalculatedCount += 1;

        const benchmark = matchBenchmark(benchmarks, rep.categoryId, rep.locationText);
        const prediction = predictBreachRisk({
          status: rep.status,
          createdAt: rep.createdAt,
          slaDueAt: newSlaDueAt,
          slaDays: eff.slaDays,
          disputeCount: rep.disputeCount,
          departmentBacklogCount: backlogCounts.get(eff.departmentId) ?? 0,
          benchmark,
          now,
        });

        await tx.report.update({
          where: { id: rep.id },
          data: {
            departmentId: eff.departmentId,
            assigneeId: deptChanged ? eff.defaultAssignee : rep.assigneeId,
            ...(deptChanged ? { assignedOfficerId: null } : {}),
            slaDueAt: newSlaDueAt,
            breachRisk: prediction.breachRiskBand,
            breachRiskScore: prediction.breachRisk,
            identityHidden: rep.identityHidden || eff.identityHidden,
            needsManualReview: rep.needsManualReview || eff.requiresHumanReview,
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
              revokedReason: `Department reassigned by policy ${createdVersion.versionTag} (${bundle.versionLabel})`,
            },
          });
        }

        const summaryParts: string[] = [];
        if (matchedLocal) {
          summaryParts.push(`Local rule (${matchedLocal.taluka}) applied`);
        }
        if (deptChanged) {
          summaryParts.push(
            `Department reassigned ${prevDeptId || "UNASSIGNED"} -> ${eff.departmentId} (${eff.departmentName})`
          );
        }
        if (slaChanged) {
          summaryParts.push(
            `SLA updated to ${eff.slaDays}d from original submission date (due ${newSlaDueAt.toISOString().slice(0, 10)})`
          );
        }
        if (reviewAdded) {
          summaryParts.push("Flagged for mandatory human review");
        }
        if (flaggedFields.length > 0) {
          summaryParts.push(
            `Follow-up requested for field(s): ${flaggedFields.map((x) => `${x.field.fieldLabel} (${x.reason.toLowerCase()})`).join(", ")}`
          );
        }
        const changesSummary = summaryParts.join("; ");

        policyAppRows.push({
          reportId: rep.id,
          policyVersionId: createdVersion.id,
          versionTag: createdVersion.versionTag,
          previousDepartmentId: prevDeptId,
          newDepartmentId: eff.departmentId,
          previousSlaDueAt: prevSlaDueAt,
          newSlaDueAt,
          previousSlaDays: prevSlaDays,
          newSlaDays: eff.slaDays,
          missingFieldsJson: toJson(flaggedFields.map((x) => x.field.fieldName)),
          changesSummary,
        });

        for (const item of flaggedFields) {
          const f = item.field;
          const promptMessage =
            item.reason === "INVALID"
              ? `Your complaint is still active, but your previous answer for "${f.fieldLabel}" no longer meets policy ${createdVersion.versionTag} rules (${item.errorText ?? "invalid value"}). Please update it.`
              : `Your complaint is still active. Could you provide "${f.fieldLabel}" to help the ${eff.departmentName} team resolve the issue?`;
          missingInfoRows.push({
            reportId: rep.id,
            policyVersionId: createdVersion.id,
            fieldName: f.fieldName,
            fieldLabel: f.fieldLabel,
            fieldType: f.fieldType,
            validationRules: toJson(f.validationRules ?? {}),
            helpText: f.helpText ?? null,
            promptMessage,
            status: "PENDING",
          });
          stats.missingInfoRequestsCreated += 1;
        }

        statusUpdateRows.push({
          reportId: rep.id,
          status: rep.status,
          actor: "HUMAN_OFFICER",
          note: `Policy ${createdVersion.versionTag} (${bundle.versionLabel}) applied: ${changesSummary}`,
        });

        auditRows.push({
          grievanceId: rep.id,
          userId: actor.userId,
          actor: "HUMAN_OFFICER",
          action: "POLICY_MIGRATION_APPLIED",
          reasoning: `Applied ${createdVersion.versionTag} (${bundle.versionLabel}): ${changesSummary}`,
          metadata: JSON.stringify({
            policyVersionId: createdVersion.id,
            versionTag: createdVersion.versionTag,
            sourceBundleVersion: bundle.versionLabel,
            matchedLocalRule: Boolean(matchedLocal),
            previousDepartmentId: prevDeptId,
            newDepartmentId: eff.departmentId,
            previousSlaDueAt: prevSlaDueAt?.toISOString() ?? null,
            newSlaDueAt: newSlaDueAt.toISOString(),
          }),
        });

        if (deptChanged) {
          const newDept = deptSnapById.get(eff.departmentId);
          webhookRows.push({
            reportId: rep.id,
            departmentId: eff.departmentId,
            mockWebhookId:
              newDept?.mockWebhookId || `MOCK-WEBHOOK-${eff.departmentId}`,
            eventType: "WORK_ORDER_REASSIGNED",
            requestPayload: JSON.stringify({
              trackingRef: rep.trackingRef,
              policyVersion: createdVersion.versionTag,
              sourceBundleVersion: bundle.versionLabel,
              previousDepartmentId: prevDeptId,
              newDepartmentId: eff.departmentId,
              slaDueAt: newSlaDueAt.toISOString(),
              idempotencyKey: `${rep.id}:${createdVersion.versionTag}:reassign`,
            }),
            status: "DELIVERED",
            httpStatus: 200,
            isRealContact: Boolean(newDept?.isRealContact),
          });
          stats.workOrdersReassigned += 1;
        }

        if (flaggedFields.length > 0) {
          const labels = flaggedFields.map((x) => x.field.fieldLabel).join(", ");
          const maskedNotif = buildMaskedNotification({
            trackingRef: rep.trackingRef,
            status: rep.status,
            category: rep.category,
            note: `Your complaint is still active. Please provide/update: ${labels} to help the ${eff.departmentName} team locate and resolve the issue.`,
            identityHidden: rep.identityHidden || eff.identityHidden,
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
          newDepartmentId: eff.departmentId,
          departmentName: eff.departmentName,
          newSlaDueAt,
          changesSummary,
          missingFieldLabels: flaggedFields.map((x) => x.field.fieldLabel),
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
      if (evaluatedReportIds.length > 0) {
        await tx.missingInfoRequest.updateMany({
          where: {
            reportId: { in: evaluatedReportIds },
            status: "PENDING",
            policyVersionId: { not: createdVersion.id },
          },
          data: { status: "SUPERSEDED" },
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
          action: "POLICY_PUBLISHED",
          status: "SUCCESS",
          actorUserId: actor.userId,
          actorEmail: actor.email,
          actorRole: actor.role,
          reason: `Activated CSV policy bundle ${bundle.versionLabel} (${bundle.categories.length} categories, ${bundle.localRules.length} local rules)`,
          previousValueJson: toJson({ activeVersion: active.versionTag }),
          newValueJson: toJson(preview),
        },
      });

      return { finalizedVersion, stats, impactedEmailTargets };
    },
    { timeout: 120000, maxWait: 15000 }
  );

  invalidateCatalogCache();
  emitOverviewChange("POLICY_CHANGED");
  void refreshSlaBenchmarks().catch(() => {});

  if (txResult.impactedEmailTargets.length > 0) {
    const targets = txResult.impactedEmailTargets;
    await settleEmailWithTimeout(
      (async () => {
        const tasks: Array<Promise<unknown>> = [];
        for (const target of targets.slice(0, 25)) {
          tasks.push(
            dispatchLiveCitizenEmail({
              reportId: target.reportId,
              status: target.status,
              note:
                target.missingFieldLabels.length > 0
                  ? `Policy ${target.versionTag} updated your complaint: ${target.changesSummary}. Please open My Reports to provide the requested details.`
                  : `Policy ${target.versionTag} updated your complaint: ${target.changesSummary}.`,
            })
          );
          if (target.prevAssignedOfficerId) {
            tasks.push(
              dispatchLiveOfficerEmail({
                reportId: target.reportId,
                officerUserId: target.prevAssignedOfficerId,
                status: target.status,
                subjectPrefix: target.deptChanged
                  ? `Policy Reassignment (${target.trackingRef})`
                  : `Policy Update (${target.trackingRef})`,
                departmentName: target.departmentName,
                slaDueAt: target.newSlaDueAt,
                note: `Policy ${target.versionTag} updated case ${target.trackingRef}: ${target.changesSummary}.`,
              })
            );
          }
        }
        await Promise.allSettled(tasks);
      })(),
      8_000
    );
  }

  return {
    ok: true,
    dryRun: false,
    idempotentReplay: false,
    statusCode: 201,
    policyVersion: txResult.finalizedVersion,
    migrationStats: txResult.stats,
    preview,
  };
}
