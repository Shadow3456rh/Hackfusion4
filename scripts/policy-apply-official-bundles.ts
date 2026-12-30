import fs from "node:fs";
import path from "node:path";
import { prisma } from "../src/lib/db/prisma";
import { importPolicyCsvBundle } from "../src/lib/policy/engine";
import type { PolicySnapshot } from "../src/lib/policy/types";

const PACK_DIR = path.resolve(process.cwd(), "HackFusion_Policy_Updates 2");
const BACKUP_DIR = path.resolve(process.cwd(), "backups");
const BACKUP_PATH = path.join(BACKUP_DIR, "policy-pre-official-backup.json");

async function main() {
  if (!fs.existsSync(PACK_DIR)) {
    throw new Error(`Official policy pack folder not found: ${PACK_DIR}`);
  }

  // ── PHASE 1: Full Revertable Backup (reuse existing snapshot if already captured) ──
  let policyVersions: Awaited<ReturnType<typeof prisma.policyVersion.findMany>>;
  if (fs.existsSync(BACKUP_PATH)) {
    const existing = JSON.parse(fs.readFileSync(BACKUP_PATH, "utf-8")) as {
      capturedAt: string;
      policyVersions: Awaited<ReturnType<typeof prisma.policyVersion.findMany>>;
      categories: unknown[];
      departments: unknown[];
      reportsPolicyFields: unknown[];
    };
    if (Array.isArray(existing.policyVersions) && existing.policyVersions.length > 0) {
      policyVersions = existing.policyVersions;
      console.log(
        `[apply] Phase 1: Reusing verified backup from ${existing.capturedAt}: ${BACKUP_PATH} (${policyVersions.length} versions, ${existing.categories.length} cats, ${existing.departments.length} depts, ${existing.reportsPolicyFields.length} reports).`
      );
    } else {
      throw new Error(`Existing backup at ${BACKUP_PATH} is invalid.`);
    }
  } else {
    console.log("[apply] Phase 1: Capturing full pre-import backup...");
    const departments = await prisma.department.findMany({ orderBy: { department_id: "asc" } });
    const categories = await prisma.category.findMany({ orderBy: { category_id: "asc" } });
    policyVersions = await prisma.policyVersion.findMany({ orderBy: { versionNumber: "asc" } });
    const policySchemaFields = await prisma.policySchemaField.findMany({});
    const policyLocalRules = await prisma.policyLocalRule.findMany({});
    const policyAuditLogs = await prisma.policyAuditLog.findMany({ orderBy: { createdAt: "asc" } });
    const grievancePolicyApplications = await prisma.grievancePolicyApplication.findMany({ orderBy: { appliedAt: "asc" } });
    const missingInfoRequests = await prisma.missingInfoRequest.findMany({ orderBy: { createdAt: "asc" } });
    const reportsPolicyFields = await prisma.report.findMany({
      select: {
        id: true,
        departmentId: true,
        assigneeId: true,
        slaDueAt: true,
        breachRisk: true,
        breachRiskScore: true,
        appliedPolicyVersionTag: true,
        appliedPolicyVersionId: true,
        status: true,
        needsManualReview: true,
        policyDecision: true,
        policyReason: true,
        escalationLevel: true,
        humanInterventionRequired: true,
      },
    });

    fs.mkdirSync(BACKUP_DIR, { recursive: true });
    const backupPayload = {
      capturedAt: new Date().toISOString(),
      departments,
      categories,
      policyVersions,
      policySchemaFields,
      policyLocalRules,
      policyAuditLogs,
      grievancePolicyApplications,
      missingInfoRequests,
      reportsPolicyFields,
    };
    fs.writeFileSync(BACKUP_PATH, JSON.stringify(backupPayload, null, 2), "utf-8");

    const verify = JSON.parse(fs.readFileSync(BACKUP_PATH, "utf-8")) as {
      policyVersions: unknown[];
    };
    if (!Array.isArray(verify.policyVersions) || verify.policyVersions.length === 0) {
      throw new Error("Backup verification failed — aborting before any DB change.");
    }
    console.log(
      `[apply] Backup saved & verified: ${BACKUP_PATH} (${policyVersions.length} versions, ${categories.length} cats, ${departments.length} depts, ${reportsPolicyFields.length} reports).`
    );
  }

  // ── PHASE 2: Reset Manual V2–V4 Back to Baseline V1 ──
  console.log("[apply] Phase 2: Resetting manual test V2–V4 back to baseline V1...");
  const v1 = policyVersions.find((v) => v.versionNumber === 1);
  if (!v1) {
    throw new Error("Baseline V1 PolicyVersion not found in database.");
  }
  const v1Snapshot = v1.snapshotJson as unknown as PolicySnapshot;

  await prisma.$transaction(
    async (tx) => {
      for (const r of v1Snapshot.categoryRules) {
        await tx.category.updateMany({
          where: { category_id: r.categoryId },
          data: {
            responsible_department_id: r.departmentId,
            responsible_department: r.departmentName,
            default_assignee: r.defaultAssignee,
            sla_days: r.slaDays,
            sensitive: r.sensitive,
            identity_hiding: r.identityHiding,
            auto_resolution_allowed: r.autoResolutionAllowed,
            policy_note: r.policyNote ?? null,
          },
        });
      }

      // Repoint reports referencing V2–V4 back to baseline V1
      await tx.report.updateMany({
        where: { appliedPolicyVersionId: { not: v1.id } },
        data: {
          appliedPolicyVersionId: v1.id,
          appliedPolicyVersionTag: v1.versionTag,
        },
      });

      // Delete V2+ (cascades schemaFields, localRules, applications, missingInfoRequests)
      await tx.policyVersion.deleteMany({
        where: { versionNumber: { gt: 1 } },
      });

      await tx.policyVersion.update({
        where: { id: v1.id },
        data: {
          status: "ACTIVE",
        },
      });
    },
    { timeout: 60_000 }
  );
  console.log("[apply] Baseline V1 restored and marked ACTIVE.");

  // ── PHASE 3: Sequentially Activate Official V2 → V3 → V4 ──
  const actor = {
    userId: null,
    email: "superadmin@civitaslens.local",
    role: "super_admin",
  };

  for (const version of ["V2", "V3", "V4"] as const) {
    const dir = path.join(PACK_DIR, version);
    console.log(`[apply] Phase 3: Activating official ${version} from ${dir}...`);

    const result = await importPolicyCsvBundle(
      {
        versionLabel: version,
        departmentDirectoryCsv: fs.readFileSync(
          path.join(dir, "department_directory.csv"),
          "utf-8"
        ),
        categoryMasterCsv: fs.readFileSync(
          path.join(dir, "grievance_category_master.csv"),
          "utf-8"
        ),
        localRulesCsv: fs.readFileSync(path.join(dir, "local_rules.csv"), "utf-8"),
        fieldsCsv: fs.readFileSync(path.join(dir, "fields.csv"), "utf-8"),
      },
      actor,
      { dryRun: false }
    );

    if (!result.ok) {
      console.error(
        `[apply] ERROR activating ${version}:`,
        JSON.stringify(result.errors, null, 2)
      );
      console.error(
        "[apply] Run scripts/policy-restore-backup.ts to revert immediately."
      );
      process.exit(1);
    }

    console.log(
      `[apply] Activated ${version}:`,
      JSON.stringify({
        statusCode: result.statusCode,
        preview: "preview" in result ? result.preview : undefined,
        migrationStats:
          "migrationStats" in result ? result.migrationStats : undefined,
      })
    );
  }

  console.log("[apply] ALL DONE — Official V2, V3, V4 activated cleanly!");
  await prisma.$disconnect();
}

main().catch(async (err) => {
  console.error("[apply] FATAL:", err);
  await prisma.$disconnect();
  process.exit(1);
});
