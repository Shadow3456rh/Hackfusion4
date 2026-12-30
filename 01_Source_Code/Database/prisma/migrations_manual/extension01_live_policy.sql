-- Extension 01: Live Policy & Schema Management (strictly additive, idempotent, public schema only)
-- Does NOT touch Supabase auth schema, public.profiles FK, or HistoricalGrievance pgvector columns.

ALTER TABLE "Report"
  ADD COLUMN IF NOT EXISTS "appliedPolicyVersionTag" TEXT,
  ADD COLUMN IF NOT EXISTS "appliedPolicyVersionId" TEXT,
  ADD COLUMN IF NOT EXISTS "customFieldsJson" JSONB NOT NULL DEFAULT '{}'::jsonb;

CREATE TABLE IF NOT EXISTS "PolicyVersion" (
  "id" TEXT NOT NULL,
  "versionNumber" INTEGER NOT NULL,
  "versionTag" TEXT NOT NULL,
  "previousVersionId" TEXT,
  "status" TEXT NOT NULL DEFAULT 'ACTIVE',
  "idempotencyKey" TEXT,
  "payloadHash" TEXT,
  "summary" TEXT NOT NULL,
  "changeReason" TEXT,
  "snapshotJson" JSONB NOT NULL,
  "diffJson" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "validationSummary" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "migrationStatsJson" JSONB,
  "publishedByUserId" UUID,
  "publishedByEmail" TEXT,
  "publishedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "activatedAt" TIMESTAMP(3),
  CONSTRAINT "PolicyVersion_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "PolicyVersion_versionNumber_key" ON "PolicyVersion"("versionNumber");
CREATE UNIQUE INDEX IF NOT EXISTS "PolicyVersion_versionTag_key" ON "PolicyVersion"("versionTag");
CREATE UNIQUE INDEX IF NOT EXISTS "PolicyVersion_idempotencyKey_key" ON "PolicyVersion"("idempotencyKey");
CREATE INDEX IF NOT EXISTS "PolicyVersion_status_idx" ON "PolicyVersion"("status");
CREATE INDEX IF NOT EXISTS "PolicyVersion_publishedAt_idx" ON "PolicyVersion"("publishedAt");

CREATE TABLE IF NOT EXISTS "PolicySchemaField" (
  "id" TEXT NOT NULL,
  "policyVersionId" TEXT NOT NULL,
  "categoryId" TEXT NOT NULL,
  "fieldName" TEXT NOT NULL,
  "fieldLabel" TEXT NOT NULL,
  "fieldType" TEXT NOT NULL,
  "required" BOOLEAN NOT NULL DEFAULT false,
  "validationRules" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "helpText" TEXT,
  "displayOrder" INTEGER NOT NULL DEFAULT 0,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PolicySchemaField_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "PolicySchemaField_policyVersionId_fkey"
    FOREIGN KEY ("policyVersionId") REFERENCES "PolicyVersion"("id")
    ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "PolicySchemaField_policyVersionId_categoryId_fieldName_key"
  ON "PolicySchemaField"("policyVersionId", "categoryId", "fieldName");
CREATE INDEX IF NOT EXISTS "PolicySchemaField_policyVersionId_categoryId_idx"
  ON "PolicySchemaField"("policyVersionId", "categoryId");

CREATE TABLE IF NOT EXISTS "GrievancePolicyApplication" (
  "id" TEXT NOT NULL,
  "reportId" TEXT NOT NULL,
  "policyVersionId" TEXT NOT NULL,
  "versionTag" TEXT NOT NULL,
  "previousDepartmentId" TEXT,
  "newDepartmentId" TEXT,
  "previousSlaDueAt" TIMESTAMP(3),
  "newSlaDueAt" TIMESTAMP(3),
  "previousSlaDays" INTEGER,
  "newSlaDays" INTEGER,
  "missingFieldsJson" JSONB NOT NULL DEFAULT '[]'::jsonb,
  "changesSummary" TEXT NOT NULL,
  "appliedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "GrievancePolicyApplication_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "GrievancePolicyApplication_reportId_fkey"
    FOREIGN KEY ("reportId") REFERENCES "Report"("id")
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "GrievancePolicyApplication_policyVersionId_fkey"
    FOREIGN KEY ("policyVersionId") REFERENCES "PolicyVersion"("id")
    ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "GrievancePolicyApplication_reportId_policyVersionId_key"
  ON "GrievancePolicyApplication"("reportId", "policyVersionId");
CREATE INDEX IF NOT EXISTS "GrievancePolicyApplication_policyVersionId_idx"
  ON "GrievancePolicyApplication"("policyVersionId");
CREATE INDEX IF NOT EXISTS "GrievancePolicyApplication_reportId_idx"
  ON "GrievancePolicyApplication"("reportId");

CREATE TABLE IF NOT EXISTS "MissingInfoRequest" (
  "id" TEXT NOT NULL,
  "reportId" TEXT NOT NULL,
  "policyVersionId" TEXT NOT NULL,
  "fieldName" TEXT NOT NULL,
  "fieldLabel" TEXT NOT NULL,
  "fieldType" TEXT NOT NULL,
  "validationRules" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "helpText" TEXT,
  "promptMessage" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'PENDING',
  "responseValue" TEXT,
  "respondedAt" TIMESTAMP(3),
  "respondedByUserId" UUID,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "MissingInfoRequest_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "MissingInfoRequest_reportId_fkey"
    FOREIGN KEY ("reportId") REFERENCES "Report"("id")
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "MissingInfoRequest_policyVersionId_fkey"
    FOREIGN KEY ("policyVersionId") REFERENCES "PolicyVersion"("id")
    ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "MissingInfoRequest_reportId_policyVersionId_fieldName_key"
  ON "MissingInfoRequest"("reportId", "policyVersionId", "fieldName");
CREATE INDEX IF NOT EXISTS "MissingInfoRequest_reportId_status_idx"
  ON "MissingInfoRequest"("reportId", "status");

CREATE TABLE IF NOT EXISTS "PolicyAuditLog" (
  "id" TEXT NOT NULL,
  "policyVersionId" TEXT,
  "versionTag" TEXT,
  "action" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'SUCCESS',
  "actorUserId" UUID,
  "actorEmail" TEXT,
  "actorRole" TEXT NOT NULL,
  "reason" TEXT,
  "previousValueJson" JSONB,
  "newValueJson" JSONB,
  "validationErrorsJson" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PolicyAuditLog_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "PolicyAuditLog_policyVersionId_fkey"
    FOREIGN KEY ("policyVersionId") REFERENCES "PolicyVersion"("id")
    ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "PolicyAuditLog_createdAt_idx" ON "PolicyAuditLog"("createdAt");
CREATE INDEX IF NOT EXISTS "PolicyAuditLog_action_idx" ON "PolicyAuditLog"("action");
