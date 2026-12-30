import fs from "node:fs";
import path from "node:path";
import type { Prisma } from "@prisma/client";
import { prisma } from "../src/lib/db/prisma";

const BACKUP_PATH = path.resolve(
  process.cwd(),
  "backups",
  "policy-pre-official-backup.json"
);

function parseDateOrNull(val: string | null | undefined): Date | null {
  if (!val) return null;
  const d = new Date(val);
  return Number.isNaN(d.getTime()) ? null : d;
}

function toJson(val: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(val ?? {})) as Prisma.InputJsonValue;
}

function toNullableJson(
  val: unknown
): Prisma.InputJsonValue | undefined {
  if (val === undefined || val === null) return undefined;
  return JSON.parse(JSON.stringify(val)) as Prisma.InputJsonValue;
}

async function main() {
  if (!fs.existsSync(BACKUP_PATH)) {
    console.error(`[restore] Backup file not found: ${BACKUP_PATH}`);
    process.exit(1);
  }

  const backup = JSON.parse(fs.readFileSync(BACKUP_PATH, "utf-8")) as {
    capturedAt: string;
    departments: Array<Record<string, unknown>>;
    categories: Array<Record<string, unknown>>;
    policyVersions: Array<Record<string, unknown>>;
    policySchemaFields: Array<Record<string, unknown>>;
    policyLocalRules: Array<Record<string, unknown>>;
    policyAuditLogs: Array<Record<string, unknown>>;
    grievancePolicyApplications: Array<Record<string, unknown>>;
    missingInfoRequests: Array<Record<string, unknown>>;
    reportsPolicyFields: Array<Record<string, unknown>>;
  };

  if (!Array.isArray(backup.policyVersions) || backup.policyVersions.length === 0) {
    console.error("[restore] Backup file appears invalid (no policyVersions).");
    process.exit(1);
  }

  console.log(
    `[restore] Restoring snapshot from ${backup.capturedAt} (${backup.policyVersions.length} versions, ${backup.departments.length} depts, ${backup.categories.length} cats, ${backup.reportsPolicyFields.length} reports)...`
  );

  await prisma.$transaction(
    async (tx) => {
      for (const d of backup.departments) {
        const deptId = String(d.department_id);
        const deptData = {
          department_name: String(d.department_name),
          service_scope: String(d.service_scope),
          jurisdiction_type: String(d.jurisdiction_type),
          jurisdiction_mapping: String(d.jurisdiction_mapping),
          contact_email_demo: String(d.contact_email_demo),
          contact_channel: String(d.contact_channel),
          mock_webhook_id: String(d.mock_webhook_id),
          is_real_contact: Boolean(d.is_real_contact),
          notes: d.notes != null ? String(d.notes) : null,
        };
        await tx.department.upsert({
          where: { department_id: deptId },
          create: {
            department_id: deptId,
            ...deptData,
          },
          update: deptData,
        });
      }

      for (const c of backup.categories) {
        const catId = String(c.category_id);
        const catData = {
          category: String(c.category),
          subcategory: String(c.subcategory),
          responsible_department_id: String(c.responsible_department_id),
          responsible_department: String(c.responsible_department),
          default_assignee: String(c.default_assignee),
          sla_days: Number(c.sla_days),
          sensitive: Boolean(c.sensitive),
          identity_hiding: Boolean(c.identity_hiding),
          default_priority: String(c.default_priority),
          auto_resolution_allowed: Boolean(c.auto_resolution_allowed),
          policy_note: c.policy_note != null ? String(c.policy_note) : null,
          required_fields:
            c.required_fields != null ? String(c.required_fields) : null,
          evidence_mode: String(c.evidence_mode ?? "default"),
          escalation_hours: String(c.escalation_hours ?? "24|12"),
        };
        await tx.category.upsert({
          where: { category_id: catId },
          create: {
            category_id: catId,
            ...catData,
          },
          update: catData,
        });
      }

      await tx.missingInfoRequest.deleteMany({});
      await tx.grievancePolicyApplication.deleteMany({});
      await tx.policyLocalRule.deleteMany({});
      await tx.policySchemaField.deleteMany({});
      await tx.policyAuditLog.deleteMany({});
      await tx.policyVersion.deleteMany({});

      const versionsSorted = [...backup.policyVersions].sort(
        (a, b) => Number(a.versionNumber) - Number(b.versionNumber)
      );
      for (const v of versionsSorted) {
        await tx.policyVersion.create({
          data: {
            id: String(v.id),
            versionNumber: Number(v.versionNumber),
            versionTag: String(v.versionTag),
            previousVersionId: v.previousVersionId ? String(v.previousVersionId) : null,
            status: String(v.status),
            idempotencyKey: v.idempotencyKey ? String(v.idempotencyKey) : null,
            payloadHash: v.payloadHash ? String(v.payloadHash) : null,
            summary: String(v.summary),
            changeReason: v.changeReason ? String(v.changeReason) : null,
            snapshotJson: toJson(v.snapshotJson),
            diffJson: toJson(v.diffJson),
            validationSummary: toJson(v.validationSummary),
            migrationStatsJson: toNullableJson(v.migrationStatsJson),
            publishedByUserId: v.publishedByUserId ? String(v.publishedByUserId) : null,
            publishedByEmail: v.publishedByEmail ? String(v.publishedByEmail) : null,
            publishedAt: parseDateOrNull(v.publishedAt as string) ?? new Date(),
            activatedAt: parseDateOrNull(v.activatedAt as string),
          },
        });
      }

      if (backup.policySchemaFields.length > 0) {
        await tx.policySchemaField.createMany({
          data: backup.policySchemaFields.map((f) => ({
            id: String(f.id),
            policyVersionId: String(f.policyVersionId),
            categoryId: String(f.categoryId),
            fieldName: String(f.fieldName),
            fieldLabel: String(f.fieldLabel),
            fieldType: String(f.fieldType),
            required: Boolean(f.required),
            validationRules: toJson(f.validationRules),
            helpText: f.helpText ? String(f.helpText) : null,
            displayOrder: Number(f.displayOrder ?? 0),
            active: Boolean(f.active ?? true),
            createdAt: parseDateOrNull(f.createdAt as string) ?? new Date(),
          })),
        });
      }

      if (backup.policyLocalRules.length > 0) {
        await tx.policyLocalRule.createMany({
          data: backup.policyLocalRules.map((lr) => ({
            id: String(lr.id),
            policyVersionId: String(lr.policyVersionId),
            categoryId: String(lr.categoryId),
            taluka: String(lr.taluka),
            departmentId: String(lr.departmentId),
            slaDays: Number(lr.slaDays),
            requireReview: Boolean(lr.requireReview),
            createdAt: parseDateOrNull(lr.createdAt as string) ?? new Date(),
          })),
        });
      }

      if (backup.policyAuditLogs.length > 0) {
        await tx.policyAuditLog.createMany({
          data: backup.policyAuditLogs.map((al) => ({
            id: String(al.id),
            policyVersionId: al.policyVersionId ? String(al.policyVersionId) : null,
            versionTag: al.versionTag ? String(al.versionTag) : null,
            action: String(al.action),
            status: String(al.status),
            actorUserId: al.actorUserId ? String(al.actorUserId) : null,
            actorEmail: al.actorEmail ? String(al.actorEmail) : null,
            actorRole: String(al.actorRole),
            reason: al.reason ? String(al.reason) : null,
            previousValueJson: toNullableJson(al.previousValueJson),
            newValueJson: toNullableJson(al.newValueJson),
            validationErrorsJson: toNullableJson(al.validationErrorsJson),
            createdAt: parseDateOrNull(al.createdAt as string) ?? new Date(),
          })),
        });
      }

      for (const r of backup.reportsPolicyFields) {
        await tx.report.update({
          where: { id: String(r.id) },
          data: {
            departmentId: r.departmentId ? String(r.departmentId) : null,
            assigneeId: r.assigneeId ? String(r.assigneeId) : null,
            slaDueAt: parseDateOrNull(r.slaDueAt as string),
            breachRisk: r.breachRisk ? String(r.breachRisk) : null,
            breachRiskScore:
              typeof r.breachRiskScore === "number" ? r.breachRiskScore : null,
            appliedPolicyVersionTag: r.appliedPolicyVersionTag
              ? String(r.appliedPolicyVersionTag)
              : null,
            appliedPolicyVersionId: r.appliedPolicyVersionId
              ? String(r.appliedPolicyVersionId)
              : null,
            status: String(r.status),
            needsManualReview: Boolean(r.needsManualReview),
            policyDecision: r.policyDecision ? String(r.policyDecision) : null,
            policyReason: r.policyReason ? String(r.policyReason) : null,
            escalationLevel: Number(r.escalationLevel ?? 1),
            humanInterventionRequired: Boolean(r.humanInterventionRequired),
          },
        });
      }

      if (backup.grievancePolicyApplications.length > 0) {
        await tx.grievancePolicyApplication.createMany({
          data: backup.grievancePolicyApplications.map((a) => ({
            id: String(a.id),
            reportId: String(a.reportId),
            policyVersionId: String(a.policyVersionId),
            versionTag: String(a.versionTag),
            previousDepartmentId: a.previousDepartmentId
              ? String(a.previousDepartmentId)
              : null,
            newDepartmentId: a.newDepartmentId ? String(a.newDepartmentId) : null,
            previousSlaDueAt: parseDateOrNull(a.previousSlaDueAt as string),
            newSlaDueAt: parseDateOrNull(a.newSlaDueAt as string),
            previousSlaDays:
              typeof a.previousSlaDays === "number" ? a.previousSlaDays : null,
            newSlaDays: typeof a.newSlaDays === "number" ? a.newSlaDays : null,
            missingFieldsJson: toJson(a.missingFieldsJson),
            changesSummary: String(a.changesSummary),
            appliedAt: parseDateOrNull(a.appliedAt as string) ?? new Date(),
          })),
        });
      }

      if (backup.missingInfoRequests.length > 0) {
        await tx.missingInfoRequest.createMany({
          data: backup.missingInfoRequests.map((m) => ({
            id: String(m.id),
            reportId: String(m.reportId),
            policyVersionId: String(m.policyVersionId),
            fieldName: String(m.fieldName),
            fieldLabel: String(m.fieldLabel),
            fieldType: String(m.fieldType),
            validationRules: toJson(m.validationRules),
            helpText: m.helpText ? String(m.helpText) : null,
            promptMessage: String(m.promptMessage),
            status: String(m.status),
            responseValue: m.responseValue ? String(m.responseValue) : null,
            respondedAt: parseDateOrNull(m.respondedAt as string),
            respondedByUserId: m.respondedByUserId
              ? String(m.respondedByUserId)
              : null,
            createdAt: parseDateOrNull(m.createdAt as string) ?? new Date(),
          })),
        });
      }

      const backupCatIds = new Set(backup.categories.map((c) => String(c.category_id)));
      const backupDeptIds = new Set(backup.departments.map((d) => String(d.department_id)));

      const extraCats = await tx.category.findMany({
        where: { category_id: { notIn: Array.from(backupCatIds) } },
        select: { category_id: true, _count: { select: { reports: true } } },
      });
      for (const ec of extraCats) {
        if (ec._count.reports === 0) {
          await tx.category.delete({ where: { category_id: ec.category_id } }).catch(() => {});
        }
      }

      const extraDepts = await tx.department.findMany({
        where: { department_id: { notIn: Array.from(backupDeptIds) } },
        select: { department_id: true, _count: { select: { reports: true, categories: true } } },
      });
      for (const ed of extraDepts) {
        if (ed._count.reports === 0 && ed._count.categories === 0) {
          await tx.department.delete({ where: { department_id: ed.department_id } }).catch(() => {});
        }
      }
    },
    { timeout: 120_000, maxWait: 20_000 }
  );

  console.log("[restore] SUCCESS — database restored to pre-import state.");
  await prisma.$disconnect();
}

main().catch(async (err) => {
  console.error("[restore] FAILED:", err);
  await prisma.$disconnect();
  process.exit(1);
});
