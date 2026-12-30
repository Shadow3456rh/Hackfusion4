import { Prisma, PrismaClient, type Category } from "@prisma/client";
import {
  parseCsvBoolean,
  parseCsvFile,
  resolveDataCsvPath,
} from "../src/lib/csv/parseCsv";

const prisma = new PrismaClient({
  datasources: {
    db: {
      url: process.env.DIRECT_URL || process.env.DATABASE_URL,
    },
  },
});

function parseOptionalDate(val: string | undefined): Date | null {
  if (!val || !val.trim()) return null;
  const d = new Date(val.trim());
  return Number.isNaN(d.getTime()) ? null : d;
}

async function seedDepartments() {
  const filePath = resolveDataCsvPath({
    envVar: "DEPARTMENT_DIRECTORY_CSV",
    basePrefix: "department_directory",
  });
  const rows = parseCsvFile(filePath);
  console.log(`Loading ${rows.length} departments from ${filePath}...`);

  if (rows.length > 0) {
    const values = rows.map(
      (row) => Prisma.sql`(
        ${row.department_id},
        ${row.department_name},
        ${row.service_scope},
        ${row.jurisdiction_type},
        ${row.jurisdiction_mapping},
        ${row.contact_email_demo},
        ${row.contact_channel},
        ${row.mock_webhook_id},
        ${parseCsvBoolean(row.is_real_contact)},
        ${row.notes || null}
      )`
    );

    await prisma.$executeRaw`
      INSERT INTO "Department" (
        "department_id", "department_name", "service_scope", "jurisdiction_type",
        "jurisdiction_mapping", "contact_email_demo", "contact_channel",
        "mock_webhook_id", "is_real_contact", "notes"
      )
      VALUES ${Prisma.join(values)}
      ON CONFLICT ("department_id") DO UPDATE SET
        "department_name" = EXCLUDED."department_name",
        "service_scope" = EXCLUDED."service_scope",
        "jurisdiction_type" = EXCLUDED."jurisdiction_type",
        "jurisdiction_mapping" = EXCLUDED."jurisdiction_mapping",
        "contact_email_demo" = EXCLUDED."contact_email_demo",
        "contact_channel" = EXCLUDED."contact_channel",
        "mock_webhook_id" = EXCLUDED."mock_webhook_id",
        "is_real_contact" = EXCLUDED."is_real_contact",
        "notes" = EXCLUDED."notes"
    `;
  }
  return rows.length;
}

async function seedCategories() {
  const filePath = resolveDataCsvPath({
    envVar: "CATEGORY_MASTER_CSV",
    basePrefix: "grievance_category_master",
  });
  const rows = parseCsvFile(filePath);
  console.log(`Loading ${rows.length} categories from ${filePath}...`);

  if (rows.length > 0) {
    const values = rows.map((row) => {
      const parsedSla = parseInt(row.sla_days, 10);
      const slaDays = Number.isFinite(parsedSla) ? parsedSla : 5;
      return Prisma.sql`(
        ${row.category_id},
        ${row.category},
        ${row.subcategory},
        ${row.responsible_department_id},
        ${row.responsible_department},
        ${row.default_assignee},
        ${slaDays},
        ${parseCsvBoolean(row.sensitive)},
        ${parseCsvBoolean(row.identity_hiding)},
        ${row.default_priority},
        ${parseCsvBoolean(row.auto_resolution_allowed)},
        ${row.policy_note || null}
      )`;
    });

    await prisma.$executeRaw`
      INSERT INTO "Category" (
        "category_id", "category", "subcategory", "responsible_department_id",
        "responsible_department", "default_assignee", "sla_days", "sensitive",
        "identity_hiding", "default_priority", "auto_resolution_allowed", "policy_note"
      )
      VALUES ${Prisma.join(values)}
      ON CONFLICT ("category_id") DO UPDATE SET
        "category" = EXCLUDED."category",
        "subcategory" = EXCLUDED."subcategory",
        "responsible_department_id" = EXCLUDED."responsible_department_id",
        "responsible_department" = EXCLUDED."responsible_department",
        "default_assignee" = EXCLUDED."default_assignee",
        "sla_days" = EXCLUDED."sla_days",
        "sensitive" = EXCLUDED."sensitive",
        "identity_hiding" = EXCLUDED."identity_hiding",
        "default_priority" = EXCLUDED."default_priority",
        "auto_resolution_allowed" = EXCLUDED."auto_resolution_allowed",
        "policy_note" = EXCLUDED."policy_note"
    `;
  }
  return rows.length;
}

async function seedHistoricalGrievances() {
  const filePath = resolveDataCsvPath({
    envVar: "GRIEVANCE_HISTORY_CSV",
    basePrefix: "mock_grievance_history",
  });
  const rows = parseCsvFile(filePath);
  console.log(`Loading ${rows.length} historical grievances from ${filePath}...`);

  const batchSize = 50;
  for (let i = 0; i < rows.length; i += batchSize) {
    const chunk = rows.slice(i, i + batchSize);
    const values = chunk.map((row) => {
      const parsedSla = parseInt(row.sla_days, 10);
      const slaDays = Number.isFinite(parsedSla) ? parsedSla : 5;
      const submissionDate = parseOptionalDate(row.submission_date) ?? new Date();
      const resolutionDate = parseOptionalDate(row.resolution_date);
      return Prisma.sql`(
        ${row.grievance_id},
        ${row.complaint_text},
        ${row.category_id},
        ${row.category},
        ${row.subcategory},
        ${row.department_id},
        ${row.broad_location_taluka},
        ${row.broad_location_locality},
        ${submissionDate},
        ${resolutionDate},
        ${row.status},
        ${row.resolution_text || null},
        ${row.citizen_feedback || null},
        ${row.priority},
        ${slaDays},
        ${parseCsvBoolean(row.sensitive)},
        ${parseCsvBoolean(row.identity_hiding)},
        ${row.resolution_actor},
        ${parseCsvBoolean(row.ai_auto_closed)},
        ${row.data_origin}
      )`;
    });

    await prisma.$executeRaw`
      INSERT INTO "HistoricalGrievance" (
        "grievance_id", "complaint_text", "category_id", "category", "subcategory",
        "department_id", "broad_location_taluka", "broad_location_locality",
        "submission_date", "resolution_date", "status", "resolution_text",
        "citizen_feedback", "priority", "sla_days", "sensitive",
        "identity_hiding", "resolution_actor", "ai_auto_closed", "data_origin"
      )
      VALUES ${Prisma.join(values)}
      ON CONFLICT ("grievance_id") DO UPDATE SET
        "complaint_text" = EXCLUDED."complaint_text",
        "category_id" = EXCLUDED."category_id",
        "category" = EXCLUDED."category",
        "subcategory" = EXCLUDED."subcategory",
        "department_id" = EXCLUDED."department_id",
        "broad_location_taluka" = EXCLUDED."broad_location_taluka",
        "broad_location_locality" = EXCLUDED."broad_location_locality",
        "submission_date" = EXCLUDED."submission_date",
        "resolution_date" = EXCLUDED."resolution_date",
        "status" = EXCLUDED."status",
        "resolution_text" = EXCLUDED."resolution_text",
        "citizen_feedback" = EXCLUDED."citizen_feedback",
        "priority" = EXCLUDED."priority",
        "sla_days" = EXCLUDED."sla_days",
        "sensitive" = EXCLUDED."sensitive",
        "identity_hiding" = EXCLUDED."identity_hiding",
        "resolution_actor" = EXCLUDED."resolution_actor",
        "ai_auto_closed" = EXCLUDED."ai_auto_closed",
        "data_origin" = EXCLUDED."data_origin"
    `;
  }
  return rows.length;
}

function mapHistoryStatusToReportStatus(status: string): string {
  const normalized = status.trim().toLowerCase();
  if (normalized === "resolved") return "RESOLVED";
  if (normalized === "closed") return "CLOSED";
  if (normalized === "in progress") return "IN_PROGRESS";
  return "RECEIVED";
}

function mapPriorityToSeverity(priority: string): number {
  switch (priority.trim().toUpperCase()) {
    case "CRITICAL":
      return 5;
    case "HIGH":
      return 4;
    case "MEDIUM":
      return 3;
    default:
      return 2;
  }
}

async function seedDemoReportsFromDb() {
  const existingReports = await prisma.report.count();
  if (existingReports > 0) {
    console.log(
      `Skipping demo report creation (${existingReports} reports already exist).`
    );
    return;
  }

  const categories = await prisma.category.findMany();
  const categoryById = new Map<string, Category>(
    categories.map((c) => [c.category_id, c])
  );

  const sampleHistory = await prisma.historicalGrievance.findMany({
    take: 15,
    orderBy: { submission_date: "desc" },
  });

  if (sampleHistory.length === 0) {
    console.log("No historical grievances available to derive demo reports.");
    return;
  }

  const baseLat = Number(process.env.GEOCODE_DEFAULT_LAT ?? 20.5937);
  const baseLng = Number(process.env.GEOCODE_DEFAULT_LNG ?? 78.9629);
  const cityCode = process.env.CITY_CODE || "CIV";
  const year = new Date().getFullYear();

  const clusterByCategoryAndTaluka = new Map<string, string>();

  for (let i = 0; i < sampleHistory.length; i++) {
    const h = sampleHistory[i];
    const cat = categoryById.get(h.category_id);
    if (!cat) continue;

    const trackingRef = `CL-${year}-${cityCode}-${String(i + 1).padStart(5, "0")}`;
    const reportStatus = mapHistoryStatusToReportStatus(h.status);
    const severity = mapPriorityToSeverity(h.priority);
    const createdAt = h.submission_date;
    const slaDueAt = new Date(
      createdAt.getTime() + cat.sla_days * 24 * 60 * 60 * 1000
    );

    const talukaHash = h.broad_location_taluka
      .split("")
      .reduce((acc, ch) => acc + ch.charCodeAt(0), 0);
    const lat = baseLat + ((talukaHash % 15) - 7) * 0.012;
    const lng = baseLng + (((talukaHash >> 2) % 15) - 7) * 0.012;

    const clusterKey = `${cat.category_id}:${h.broad_location_taluka}`;
    let clusterId = clusterByCategoryAndTaluka.get(clusterKey);

    if (!clusterId) {
      const incident = await prisma.incident.create({
        data: {
          category: cat.category,
          centroidLat: lat,
          centroidLng: lng,
          reportCount: 1,
          maxSeverity: severity,
          hasEscalation: cat.sensitive || severity >= 5,
          firstReportedAt: createdAt,
          lastReportedAt: createdAt,
          status: reportStatus,
          aiSummary: `Reports of ${cat.subcategory} in ${h.broad_location_locality}, ${h.broad_location_taluka}.`,
        },
      });
      clusterId = incident.id;
      clusterByCategoryAndTaluka.set(clusterKey, clusterId);
    } else {
      const existingIncident = await prisma.incident.findUnique({
        where: { id: clusterId },
      });
      if (existingIncident) {
        await prisma.incident.update({
          where: { id: clusterId },
          data: {
            reportCount: existingIncident.reportCount + 1,
            maxSeverity: Math.max(existingIncident.maxSeverity, severity),
            lastReportedAt: createdAt,
          },
        });
      }
    }

    const policyDecision =
      cat.sensitive || !cat.auto_resolution_allowed
        ? "HUMAN_REVIEW"
        : "AUTO_RESOLVE";

    const report = await prisma.report.upsert({
      where: { trackingRef },
      update: {},
      create: {
        trackingRef,
        originalText: h.complaint_text,
        originalLanguage: "en",
        category: cat.category,
        categoryId: cat.category_id,
        departmentId: cat.responsible_department_id,
        assigneeId: cat.default_assignee,
        subcategory: cat.subcategory,
        summary: h.complaint_text.slice(0, 100),
        structuredDescription: h.complaint_text,
        citizenVoiceSummary: h.complaint_text,
        locationText: `${h.broad_location_locality}, ${h.broad_location_taluka}`,
        lat,
        lng,
        address: `${h.broad_location_locality}, ${h.broad_location_taluka}`,
        severity,
        safetyRisk: cat.sensitive || severity >= 4,
        needsManualReview: policyDecision === "HUMAN_REVIEW",
        status: reportStatus,
        policyDecision,
        policyReason: cat.policy_note,
        confidence: 0.9,
        slaDueAt,
        breachRisk:
          reportStatus === "RESOLVED" || reportStatus === "CLOSED"
            ? "NONE"
            : "LOW",
        identityHidden: cat.identity_hiding,
        clusterId,
        emotionTags: JSON.stringify([]),
        photoUrls: JSON.stringify([]),
        createdAt,
        updatedAt: createdAt,
      },
    });

    await prisma.statusUpdate.create({
      data: {
        reportId: report.id,
        status: reportStatus,
        note: h.resolution_text || "Seeded from historical grievance catalog",
        createdAt,
      },
    });
  }

  console.log(`Seeded ${sampleHistory.length} demo reports from DB categories.`);
}

async function main() {
  console.log("Seeding Civitas Lens database from CSVs...\n");

  const deptCount = await seedDepartments();
  const catCount = await seedCategories();
  const historyCount = await seedHistoricalGrievances();

  await seedDemoReportsFromDb();

  const [totalDepts, totalCats, totalHistory] = await Promise.all([
    prisma.department.count(),
    prisma.category.count(),
    prisma.historicalGrievance.count(),
  ]);

  console.log(
    `\nSeed complete: ${deptCount} departments (DB: ${totalDepts}), ${catCount} categories (DB: ${totalCats}), ${historyCount} historical grievances (DB: ${totalHistory}).`
  );
}

main()
  .catch((e) => {
    console.error("Seed failed:", e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
