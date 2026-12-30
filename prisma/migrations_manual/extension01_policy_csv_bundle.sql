-- Extension 01: Official HackFusion 4.0 Policy CSV Bundle Support
-- Strictly additive, idempotent, public schema only.
-- Does NOT touch Supabase auth schema, public.profiles FK, existing rows, or HistoricalGrievance.

ALTER TABLE "Category"
  ADD COLUMN IF NOT EXISTS "required_fields" TEXT,
  ADD COLUMN IF NOT EXISTS "evidence_mode" TEXT NOT NULL DEFAULT 'default',
  ADD COLUMN IF NOT EXISTS "escalation_hours" TEXT NOT NULL DEFAULT '24|12';

CREATE TABLE IF NOT EXISTS "PolicyLocalRule" (
  "id" TEXT NOT NULL,
  "policyVersionId" TEXT NOT NULL,
  "categoryId" TEXT NOT NULL,
  "taluka" TEXT NOT NULL,
  "departmentId" TEXT NOT NULL,
  "slaDays" INTEGER NOT NULL,
  "requireReview" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PolicyLocalRule_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "PolicyLocalRule_policyVersionId_fkey"
    FOREIGN KEY ("policyVersionId") REFERENCES "PolicyVersion"("id")
    ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "PolicyLocalRule_policyVersionId_categoryId_taluka_key"
  ON "PolicyLocalRule"("policyVersionId", "categoryId", "taluka");
CREATE INDEX IF NOT EXISTS "PolicyLocalRule_policyVersionId_categoryId_idx"
  ON "PolicyLocalRule"("policyVersionId", "categoryId");
