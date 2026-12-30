-- Additive, idempotent migration for 4-Role RBAC, Admin Account Management, Officer Portal & Extensions 02-07.
-- Strictly touches public schema only (never auth schema). Never drops or deletes existing data.

-- 1. Profile extensions
ALTER TABLE "public"."profiles"
  ADD COLUMN IF NOT EXISTS "role" TEXT NOT NULL DEFAULT 'citizen',
  ADD COLUMN IF NOT EXISTS "is_active" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS "department_id" TEXT,
  ADD COLUMN IF NOT EXISTS "jurisdiction" TEXT,
  ADD COLUMN IF NOT EXISTS "escalation_rank" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS "last_login_at" TIMESTAMP(3);

-- 2. Report extensions
ALTER TABLE "public"."Report"
  ADD COLUMN IF NOT EXISTS "assignedOfficerId" UUID,
  ADD COLUMN IF NOT EXISTS "assignmentDeadline" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "assignmentRemarks" TEXT,
  ADD COLUMN IF NOT EXISTS "rejectedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "rejectedByUserId" UUID,
  ADD COLUMN IF NOT EXISTS "rejectionReason" TEXT,
  ADD COLUMN IF NOT EXISTS "idempotencyKey" TEXT,
  ADD COLUMN IF NOT EXISTS "escalationLevel" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS "humanInterventionRequired" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "awaitingCitizenSince" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "isDemoFixture" BOOLEAN NOT NULL DEFAULT false;

CREATE UNIQUE INDEX IF NOT EXISTS "Report_idempotencyKey_key" ON "public"."Report"("idempotencyKey");
CREATE INDEX IF NOT EXISTS "Report_assignedOfficerId_idx" ON "public"."Report"("assignedOfficerId");
CREATE INDEX IF NOT EXISTS "Report_rejectedAt_idx" ON "public"."Report"("rejectedAt");
CREATE INDEX IF NOT EXISTS "Report_escalationLevel_idx" ON "public"."Report"("escalationLevel");

-- 3. ReportAssignment
CREATE TABLE IF NOT EXISTS "public"."ReportAssignment" (
  "id" TEXT NOT NULL,
  "reportId" TEXT NOT NULL,
  "departmentId" TEXT,
  "officerUserId" UUID NOT NULL,
  "officerEmail" TEXT,
  "officerName" TEXT,
  "assignedByUserId" UUID,
  "assignedByEmail" TEXT,
  "deadlineAt" TIMESTAMP(3),
  "remarks" TEXT,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "revokedAt" TIMESTAMP(3),
  "revokedReason" TEXT,
  "assignedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ReportAssignment_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ReportAssignment_reportId_fkey" FOREIGN KEY ("reportId") REFERENCES "public"."Report"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "ReportAssignment_reportId_active_idx" ON "public"."ReportAssignment"("reportId", "active");
CREATE INDEX IF NOT EXISTS "ReportAssignment_officerUserId_active_idx" ON "public"."ReportAssignment"("officerUserId", "active");
CREATE INDEX IF NOT EXISTS "ReportAssignment_assignedAt_idx" ON "public"."ReportAssignment"("assignedAt");

-- 4. SecurityEvent (Extension 02 + Admin Account Audit)
CREATE TABLE IF NOT EXISTS "public"."SecurityEvent" (
  "id" TEXT NOT NULL,
  "reportId" TEXT,
  "actorUserId" UUID,
  "actorRole" TEXT,
  "eventType" TEXT NOT NULL,
  "severity" TEXT NOT NULL DEFAULT 'MEDIUM',
  "blockedAction" TEXT,
  "sanitizedNote" TEXT NOT NULL,
  "metadataJson" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SecurityEvent_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SecurityEvent_reportId_fkey" FOREIGN KEY ("reportId") REFERENCES "public"."Report"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "SecurityEvent_eventType_idx" ON "public"."SecurityEvent"("eventType");
CREATE INDEX IF NOT EXISTS "SecurityEvent_severity_idx" ON "public"."SecurityEvent"("severity");
CREATE INDEX IF NOT EXISTS "SecurityEvent_createdAt_idx" ON "public"."SecurityEvent"("createdAt");
CREATE INDEX IF NOT EXISTS "SecurityEvent_reportId_idx" ON "public"."SecurityEvent"("reportId");

-- 5. WorkOrder, WorkOrderDependency & DepartmentTransfer (Extension 03)
CREATE TABLE IF NOT EXISTS "public"."WorkOrder" (
  "id" TEXT NOT NULL,
  "reportId" TEXT NOT NULL,
  "departmentId" TEXT NOT NULL,
  "assignedOfficerId" UUID,
  "title" TEXT NOT NULL,
  "description" TEXT NOT NULL,
  "required" BOOLEAN NOT NULL DEFAULT true,
  "status" TEXT NOT NULL DEFAULT 'PENDING',
  "deadlineAt" TIMESTAMP(3),
  "progressNote" TEXT,
  "evidenceUrls" JSONB NOT NULL DEFAULT '[]'::jsonb,
  "transferCount" INTEGER NOT NULL DEFAULT 0,
  "meaningfulProgress" BOOLEAN NOT NULL DEFAULT false,
  "loopDetected" BOOLEAN NOT NULL DEFAULT false,
  "completedAt" TIMESTAMP(3),
  "isDemoFixture" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "WorkOrder_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "WorkOrder_reportId_fkey" FOREIGN KEY ("reportId") REFERENCES "public"."Report"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "WorkOrder_reportId_idx" ON "public"."WorkOrder"("reportId");
CREATE INDEX IF NOT EXISTS "WorkOrder_departmentId_idx" ON "public"."WorkOrder"("departmentId");
CREATE INDEX IF NOT EXISTS "WorkOrder_assignedOfficerId_idx" ON "public"."WorkOrder"("assignedOfficerId");
CREATE INDEX IF NOT EXISTS "WorkOrder_status_idx" ON "public"."WorkOrder"("status");

CREATE TABLE IF NOT EXISTS "public"."WorkOrderDependency" (
  "id" TEXT NOT NULL,
  "workOrderId" TEXT NOT NULL,
  "dependsOnWorkOrderId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "WorkOrderDependency_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "WorkOrderDependency_workOrderId_fkey" FOREIGN KEY ("workOrderId") REFERENCES "public"."WorkOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "WorkOrderDependency_dependsOnWorkOrderId_fkey" FOREIGN KEY ("dependsOnWorkOrderId") REFERENCES "public"."WorkOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "WorkOrderDependency_workOrderId_dependsOnWorkOrderId_key"
  ON "public"."WorkOrderDependency"("workOrderId", "dependsOnWorkOrderId");
CREATE INDEX IF NOT EXISTS "WorkOrderDependency_dependsOnWorkOrderId_idx"
  ON "public"."WorkOrderDependency"("dependsOnWorkOrderId");

CREATE TABLE IF NOT EXISTS "public"."DepartmentTransfer" (
  "id" TEXT NOT NULL,
  "reportId" TEXT NOT NULL,
  "workOrderId" TEXT,
  "fromDepartmentId" TEXT,
  "toDepartmentId" TEXT NOT NULL,
  "reason" TEXT NOT NULL,
  "hadMeaningfulWork" BOOLEAN NOT NULL DEFAULT false,
  "loopFlagged" BOOLEAN NOT NULL DEFAULT false,
  "transferredById" UUID,
  "transferredByEmail" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "DepartmentTransfer_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "DepartmentTransfer_reportId_fkey" FOREIGN KEY ("reportId") REFERENCES "public"."Report"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "DepartmentTransfer_workOrderId_fkey" FOREIGN KEY ("workOrderId") REFERENCES "public"."WorkOrder"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "DepartmentTransfer_reportId_idx" ON "public"."DepartmentTransfer"("reportId");
CREATE INDEX IF NOT EXISTS "DepartmentTransfer_workOrderId_idx" ON "public"."DepartmentTransfer"("workOrderId");
CREATE INDEX IF NOT EXISTS "DepartmentTransfer_createdAt_idx" ON "public"."DepartmentTransfer"("createdAt");

-- 6. RepairVerification (Extension 04)
CREATE TABLE IF NOT EXISTS "public"."RepairVerification" (
  "id" TEXT NOT NULL,
  "reportId" TEXT NOT NULL,
  "workOrderId" TEXT,
  "submittedByUserId" UUID NOT NULL,
  "beforePhotoUrl" TEXT,
  "afterPhotoUrl" TEXT NOT NULL,
  "afterPhotoSha256" TEXT,
  "afterPhotoPhash" TEXT,
  "repairRemarks" TEXT NOT NULL,
  "captureLat" DOUBLE PRECISION,
  "captureLng" DOUBLE PRECISION,
  "capturedAt" TIMESTAMP(3),
  "exifPresent" BOOLEAN NOT NULL DEFAULT false,
  "status" TEXT NOT NULL DEFAULT 'HUMAN_REVIEW_REQUIRED',
  "findingsJson" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "reviewerDecision" TEXT,
  "reviewerUserId" UUID,
  "reviewerNotes" TEXT,
  "reviewedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "RepairVerification_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "RepairVerification_reportId_fkey" FOREIGN KEY ("reportId") REFERENCES "public"."Report"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "RepairVerification_workOrderId_fkey" FOREIGN KEY ("workOrderId") REFERENCES "public"."WorkOrder"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "RepairVerification_reportId_idx" ON "public"."RepairVerification"("reportId");
CREATE INDEX IF NOT EXISTS "RepairVerification_workOrderId_idx" ON "public"."RepairVerification"("workOrderId");
CREATE INDEX IF NOT EXISTS "RepairVerification_status_idx" ON "public"."RepairVerification"("status");
CREATE INDEX IF NOT EXISTS "RepairVerification_afterPhotoSha256_idx" ON "public"."RepairVerification"("afterPhotoSha256");

-- 7. CitizenReminder (Extension 05)
CREATE TABLE IF NOT EXISTS "public"."CitizenReminder" (
  "id" TEXT NOT NULL,
  "reportId" TEXT NOT NULL,
  "reminderNumber" INTEGER NOT NULL DEFAULT 1,
  "scheduledFor" TIMESTAMP(3) NOT NULL,
  "sentAt" TIMESTAMP(3),
  "cancelledAt" TIMESTAMP(3),
  "status" TEXT NOT NULL DEFAULT 'SCHEDULED',
  "channel" TEXT NOT NULL DEFAULT 'IN_APP',
  "message" TEXT NOT NULL,
  "idempotencyKey" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "CitizenReminder_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "CitizenReminder_reportId_fkey" FOREIGN KEY ("reportId") REFERENCES "public"."Report"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "CitizenReminder_idempotencyKey_key" ON "public"."CitizenReminder"("idempotencyKey");
CREATE INDEX IF NOT EXISTS "CitizenReminder_reportId_status_idx" ON "public"."CitizenReminder"("reportId", "status");
CREATE INDEX IF NOT EXISTS "CitizenReminder_scheduledFor_status_idx" ON "public"."CitizenReminder"("scheduledFor", "status");

-- 8. RecurrencePattern & PreventiveInspection (Extension 06)
CREATE TABLE IF NOT EXISTS "public"."RecurrencePattern" (
  "id" TEXT NOT NULL,
  "patternKey" TEXT NOT NULL,
  "primaryCategory" TEXT NOT NULL,
  "relatedCategories" JSONB NOT NULL DEFAULT '[]'::jsonb,
  "locality" TEXT NOT NULL,
  "centroidLat" DOUBLE PRECISION NOT NULL,
  "centroidLng" DOUBLE PRECISION NOT NULL,
  "distinctIncidentCnt" INTEGER NOT NULL DEFAULT 0,
  "reopenCount" INTEGER NOT NULL DEFAULT 0,
  "possibleRootCause" TEXT NOT NULL,
  "uncertaintyNote" TEXT NOT NULL,
  "supportingReportIds" JSONB NOT NULL DEFAULT '[]'::jsonb,
  "supportingIncidentIds" JSONB NOT NULL DEFAULT '[]'::jsonb,
  "recommendedAction" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'OPEN',
  "dismissReason" TEXT,
  "detectedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "RecurrencePattern_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "RecurrencePattern_patternKey_key" ON "public"."RecurrencePattern"("patternKey");
CREATE INDEX IF NOT EXISTS "RecurrencePattern_status_idx" ON "public"."RecurrencePattern"("status");
CREATE INDEX IF NOT EXISTS "RecurrencePattern_primaryCategory_idx" ON "public"."RecurrencePattern"("primaryCategory");

CREATE TABLE IF NOT EXISTS "public"."PreventiveInspection" (
  "id" TEXT NOT NULL,
  "patternId" TEXT NOT NULL,
  "workOrderId" TEXT,
  "departmentId" TEXT NOT NULL,
  "assignedOfficerId" UUID,
  "title" TEXT NOT NULL,
  "notes" TEXT,
  "status" TEXT NOT NULL DEFAULT 'APPROVED',
  "approvedByUserId" UUID,
  "approvedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "completedAt" TIMESTAMP(3),
  CONSTRAINT "PreventiveInspection_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "PreventiveInspection_patternId_fkey" FOREIGN KEY ("patternId") REFERENCES "public"."RecurrencePattern"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "PreventiveInspection_workOrderId_fkey" FOREIGN KEY ("workOrderId") REFERENCES "public"."WorkOrder"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "PreventiveInspection_patternId_idx" ON "public"."PreventiveInspection"("patternId");
CREATE INDEX IF NOT EXISTS "PreventiveInspection_departmentId_idx" ON "public"."PreventiveInspection"("departmentId");

-- 9. EscalationEvent & ClockState (Extension 07)
CREATE TABLE IF NOT EXISTS "public"."EscalationEvent" (
  "id" TEXT NOT NULL,
  "reportId" TEXT NOT NULL,
  "triggerKey" TEXT NOT NULL,
  "triggerType" TEXT NOT NULL,
  "fromLevel" INTEGER NOT NULL,
  "toLevel" INTEGER NOT NULL,
  "fromOfficerId" UUID,
  "toOfficerId" UUID,
  "previousDeadline" TIMESTAMP(3),
  "newDeadline" TIMESTAMP(3),
  "reason" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "EscalationEvent_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "EscalationEvent_reportId_fkey" FOREIGN KEY ("reportId") REFERENCES "public"."Report"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "EscalationEvent_triggerKey_key" ON "public"."EscalationEvent"("triggerKey");
CREATE INDEX IF NOT EXISTS "EscalationEvent_reportId_idx" ON "public"."EscalationEvent"("reportId");
CREATE INDEX IF NOT EXISTS "EscalationEvent_toLevel_idx" ON "public"."EscalationEvent"("toLevel");
CREATE INDEX IF NOT EXISTS "EscalationEvent_createdAt_idx" ON "public"."EscalationEvent"("createdAt");

CREATE TABLE IF NOT EXISTS "public"."ClockState" (
  "id" TEXT NOT NULL DEFAULT 'default',
  "offsetMs" BIGINT NOT NULL DEFAULT 0,
  "updatedById" UUID,
  "updatedBy" TEXT,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ClockState_pkey" PRIMARY KEY ("id")
);

INSERT INTO "public"."ClockState" ("id", "offsetMs", "updatedAt")
VALUES ('default', 0, CURRENT_TIMESTAMP)
ON CONFLICT ("id") DO NOTHING;
