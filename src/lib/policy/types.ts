export const POLICY_FIELD_TYPES = [
  "text",
  "number",
  "date",
  "dropdown",
  "location",
  "boolean",
] as const;

export type PolicyFieldType = (typeof POLICY_FIELD_TYPES)[number];

export interface PolicyValidationRules {
  minLength?: number;
  maxLength?: number;
  min?: number;
  max?: number;
  integerOnly?: boolean;
  options?: string[];
  pattern?: string;
}

export interface PolicySchemaFieldInput {
  categoryId: string;
  fieldName: string;
  fieldLabel: string;
  fieldType: PolicyFieldType;
  required: boolean;
  validationRules?: PolicyValidationRules;
  helpText?: string | null;
  displayOrder?: number;
  active?: boolean;
}

export interface PolicyCategoryRuleInput {
  categoryId: string;
  departmentId: string;
  slaDays: number;
  defaultAssignee?: string;
  sensitive?: boolean;
  identityHiding?: boolean;
  autoResolutionAllowed?: boolean;
  policyNote?: string | null;
}

export interface PolicySnapshotCategoryRule {
  categoryId: string;
  category: string;
  subcategory: string;
  departmentId: string;
  departmentName: string;
  defaultAssignee: string;
  slaDays: number;
  sensitive: boolean;
  identityHiding: boolean;
  autoResolutionAllowed: boolean;
  policyNote: string | null;
  defaultPriority?: string;
  requiredFields?: string[];
  evidenceMode?: string;
  escalationHours?: string;
}

export interface PolicyLocalRuleInput {
  categoryId: string;
  taluka: string;
  departmentId: string;
  slaDays: number;
  requireReview: boolean;
}

export interface PolicyDepartmentSnapshot {
  departmentId: string;
  departmentName: string;
  serviceScope: string;
  jurisdictionType: string;
  jurisdictionMapping: string;
  contactEmailDemo: string;
  contactChannel: string;
  mockWebhookId: string;
  isRealContact: boolean;
  notes: string | null;
}

export interface PolicyCsvValidationError {
  code: string;
  file: string;
  row: number;
  field: string;
  message: string;
}

export interface PolicySnapshot {
  categoryRules: PolicySnapshotCategoryRule[];
  schemaFields: PolicySchemaFieldInput[];
  localRules?: PolicyLocalRuleInput[];
  departments?: PolicyDepartmentSnapshot[];
  sourceBundleVersion?: string;
}

export interface PolicyPublishProposal {
  targetVersionTag: string;
  idempotencyKey?: string;
  summary?: string;
  changeReason?: string;
  categoryRules: PolicyCategoryRuleInput[];
  schemaFields: PolicySchemaFieldInput[];
}

export interface PolicyValidationErrorItem {
  code: string;
  field: string;
  message: string;
}

export interface PolicyDiffCategoryChange {
  categoryId: string;
  category: string;
  subcategory: string;
  departmentChanged?: { from: string; to: string; fromName: string; toName: string };
  slaDaysChanged?: { from: number; to: number };
  defaultAssigneeChanged?: { from: string; to: string };
  sensitiveChanged?: { from: boolean; to: boolean };
  identityHidingChanged?: { from: boolean; to: boolean };
  autoResolutionChanged?: { from: boolean; to: boolean };
  policyNoteChanged?: { from: string | null; to: string | null };
}

export interface PolicyDiffFieldChange {
  categoryId: string;
  fieldName: string;
  fieldLabel: string;
  fieldType: PolicyFieldType;
  changeType: "ADDED" | "REMOVED" | "UPDATED";
  previous?: PolicySchemaFieldInput;
  next?: PolicySchemaFieldInput;
}

export interface PolicyDiff {
  categoryChanges: PolicyDiffCategoryChange[];
  fieldChanges: PolicyDiffFieldChange[];
  totalChanges: number;
}

export interface PolicyMigrationStats {
  openEvaluated: number;
  reassignedCount: number;
  slaRecalculatedCount: number;
  newlyOverdueCount: number;
  missingInfoRequestsCreated: number;
  workOrdersReassigned: number;
  impactedGrievancesCount: number;
}

export interface PolicyActorContext {
  userId: string | null;
  email: string | null;
  role: string;
}
