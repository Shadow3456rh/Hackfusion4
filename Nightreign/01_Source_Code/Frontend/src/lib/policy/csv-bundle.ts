import { createHash } from "node:crypto";
import type {
  PolicyCsvValidationError,
  PolicyDepartmentSnapshot,
  PolicyLocalRuleInput,
  PolicySchemaFieldInput,
  PolicySnapshotCategoryRule,
} from "./types";

export interface CsvParsedRow {
  rowNumber: number;
  data: Record<string, string>;
}

export interface CsvParsedTable {
  headers: string[];
  rows: CsvParsedRow[];
}

export interface PolicyFieldDefinition {
  fieldId: string;
  prompt: string;
  type: "text" | "integer" | "boolean" | "enum";
  constraint: string;
  min?: number;
  max?: number;
  options?: string[];
}

export interface PolicyCsvBundleInput {
  versionLabel: string;
  departmentDirectoryCsv: string;
  categoryMasterCsv: string;
  localRulesCsv: string;
  fieldsCsv: string;
}

export interface ParsedPolicyCsvBundle {
  versionLabel: string;
  payloadHash: string;
  departments: PolicyDepartmentSnapshot[];
  categories: PolicySnapshotCategoryRule[];
  localRules: PolicyLocalRuleInput[];
  fieldDefinitions: PolicyFieldDefinition[];
  schemaFields: PolicySchemaFieldInput[];
  hasEvidenceModeColumn: boolean;
  hasEscalationHoursColumn: boolean;
}

export interface EffectivePolicyResolution {
  departmentId: string;
  departmentName: string;
  defaultAssignee: string;
  slaDays: number;
  requiresHumanReview: boolean;
  identityHidden: boolean;
  evidenceMode: string;
  escalationHours: string;
  matchedLocalRule: boolean;
}

const VALID_FIELD_TYPES = new Set(["text", "integer", "boolean", "enum"]);
const VALID_EVIDENCE_MODES = new Set(["before_after", "officer_note"]);
const RANGE_RE = /^(-?\d+)\.\.(-?\d+)$/;
const ESCALATION_HOURS_RE = /^(\d+)\|(\d+)$/;

/**
 * RFC-4180 CSV parser preserving exact 1-indexed file row numbers (header = row 1, first data row = row 2).
 * Strips UTF-8 BOM and uses header names strictly.
 */
export function parseCsvWithRows(rawText: string): CsvParsedTable {
  const text = rawText.replace(/^\uFEFF/, "");
  const rawRows: Array<{ rowNumber: number; fields: string[] }> = [];
  let currentRow: string[] = [];
  let currentField = "";
  let inQuotes = false;
  let lineNo = 1;
  let rowStartLine = 1;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];

    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          currentField += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        if (ch === "\n") lineNo++;
        currentField += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      currentRow.push(currentField);
      currentField = "";
    } else if (ch === "\r") {
      if (text[i + 1] === "\n") i++;
      currentRow.push(currentField);
      rawRows.push({ rowNumber: rowStartLine, fields: currentRow });
      currentRow = [];
      currentField = "";
      lineNo++;
      rowStartLine = lineNo;
    } else if (ch === "\n") {
      currentRow.push(currentField);
      rawRows.push({ rowNumber: rowStartLine, fields: currentRow });
      currentRow = [];
      currentField = "";
      lineNo++;
      rowStartLine = lineNo;
    } else {
      currentField += ch;
    }
  }

  if (currentField.length > 0 || currentRow.length > 0) {
    currentRow.push(currentField);
    rawRows.push({ rowNumber: rowStartLine, fields: currentRow });
  }

  if (rawRows.length === 0) return { headers: [], rows: [] };

  const headers = rawRows[0].fields.map((h) => h.trim());
  const rows: CsvParsedRow[] = [];

  for (let r = 1; r < rawRows.length; r++) {
    const entry = rawRows[r];
    if (entry.fields.length === 1 && entry.fields[0].trim() === "") continue;
    const data: Record<string, string> = {};
    for (let c = 0; c < headers.length; c++) {
      const key = headers[c];
      if (!key) continue;
      data[key] = (entry.fields[c] ?? "").trim();
    }
    rows.push({ rowNumber: entry.rowNumber, data });
  }

  return { headers, rows };
}

/**
 * Strict CSV boolean parser accepting only True / False (case-insensitive).
 */
export function parseStrictCsvBoolean(raw: string | undefined): boolean | null {
  if (raw === undefined || raw === null) return null;
  const normalized = raw.trim().toLowerCase();
  if (normalized === "true") return true;
  if (normalized === "false") return false;
  return null;
}

/**
 * Parses `supervisor|senior` escalation windows in positive whole hours (default: 24|12).
 */
export function parseEscalationHours(raw?: string | null): {
  supervisorHours: number;
  seniorHours: number;
  normalized: string;
  valid: boolean;
} {
  const trimmed = (raw ?? "").trim();
  if (!trimmed) {
    return { supervisorHours: 24, seniorHours: 12, normalized: "24|12", valid: true };
  }
  const match = ESCALATION_HOURS_RE.exec(trimmed);
  if (!match) {
    return { supervisorHours: 24, seniorHours: 12, normalized: trimmed, valid: false };
  }
  const supervisorHours = Number(match[1]);
  const seniorHours = Number(match[2]);
  if (
    !Number.isSafeInteger(supervisorHours) ||
    !Number.isSafeInteger(seniorHours) ||
    supervisorHours <= 0 ||
    seniorHours <= 0
  ) {
    return { supervisorHours: 24, seniorHours: 12, normalized: trimmed, valid: false };
  }
  return {
    supervisorHours,
    seniorHours,
    normalized: `${supervisorHours}|${seniorHours}`,
    valid: true,
  };
}

function parsePositiveInt(raw: string | undefined): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const n = Number(trimmed);
  return Number.isSafeInteger(n) && n >= 1 ? n : null;
}

function checkRequiredHeaders(
  file: string,
  headers: string[],
  required: string[],
  errors: PolicyCsvValidationError[]
): boolean {
  const headerSet = new Set(headers);
  let ok = true;
  for (const col of required) {
    if (!headerSet.has(col)) {
      ok = false;
      errors.push({
        code: "MISSING_HEADER",
        file,
        row: 1,
        field: col,
        message: `${file} is missing required column "${col}".`,
      });
    }
  }
  return ok;
}

export function computeBundlePayloadHash(bundle: {
  departments: PolicyDepartmentSnapshot[];
  categories: PolicySnapshotCategoryRule[];
  localRules: PolicyLocalRuleInput[];
  fieldDefinitions: PolicyFieldDefinition[];
}): string {
  const canonical = JSON.stringify({
    departments: [...bundle.departments]
      .sort((a, b) => a.departmentId.localeCompare(b.departmentId)),
    categories: [...bundle.categories]
      .sort((a, b) => a.categoryId.localeCompare(b.categoryId)),
    localRules: [...bundle.localRules]
      .sort(
        (a, b) =>
          a.categoryId.localeCompare(b.categoryId) ||
          a.taluka.localeCompare(b.taluka)
      ),
    fieldDefinitions: [...bundle.fieldDefinitions]
      .sort((a, b) => a.fieldId.localeCompare(b.fieldId)),
  });
  return createHash("sha256").update(canonical).digest("hex");
}

export function parseAndValidatePolicyCsvBundle(
  input: PolicyCsvBundleInput
):
  | { ok: true; bundle: ParsedPolicyCsvBundle }
  | { ok: false; errors: PolicyCsvValidationError[] } {
  const errors: PolicyCsvValidationError[] = [];
  const versionLabel = input.versionLabel.trim().toUpperCase() || "V2";

  const deptFile = "department_directory.csv";
  const catFile = "grievance_category_master.csv";
  const localFile = "local_rules.csv";
  const fieldsFile = "fields.csv";

  const deptTable = parseCsvWithRows(input.departmentDirectoryCsv);
  const catTable = parseCsvWithRows(input.categoryMasterCsv);
  const localTable = parseCsvWithRows(input.localRulesCsv);
  const fieldsTable = parseCsvWithRows(input.fieldsCsv);

  checkRequiredHeaders(
    deptFile,
    deptTable.headers,
    ["department_id", "department_name"],
    errors
  );
  checkRequiredHeaders(
    fieldsFile,
    fieldsTable.headers,
    ["field_id", "prompt", "type", "constraint"],
    errors
  );
  checkRequiredHeaders(
    catFile,
    catTable.headers,
    [
      "category_id",
      "category",
      "subcategory",
      "responsible_department_id",
      "responsible_department",
      "default_assignee",
      "sla_days",
      "sensitive",
      "identity_hiding",
      "default_priority",
      "auto_resolution_allowed",
    ],
    errors
  );
  checkRequiredHeaders(
    localFile,
    localTable.headers,
    ["category_id", "taluka", "department_id", "sla_days", "require_review"],
    errors
  );

  // 1. department_directory.csv
  const departments: PolicyDepartmentSnapshot[] = [];
  const deptById = new Map<string, PolicyDepartmentSnapshot>();
  for (const { rowNumber, data } of deptTable.rows) {
    const departmentId = (data.department_id ?? "").trim();
    const departmentName = (data.department_name ?? "").trim();
    if (!departmentId) {
      errors.push({
        code: "EMPTY_DEPARTMENT_ID",
        file: deptFile,
        row: rowNumber,
        field: "department_id",
        message: "department_id must not be empty.",
      });
      continue;
    }
    if (deptById.has(departmentId)) {
      errors.push({
        code: "DUPLICATE_DEPARTMENT_ID",
        file: deptFile,
        row: rowNumber,
        field: "department_id",
        message: `Duplicate department_id "${departmentId}".`,
      });
      continue;
    }
    if (!departmentName) {
      errors.push({
        code: "EMPTY_DEPARTMENT_NAME",
        file: deptFile,
        row: rowNumber,
        field: "department_name",
        message: `department_name must not be empty for "${departmentId}".`,
      });
      continue;
    }
    let isRealContact = false;
    if (data.is_real_contact !== undefined && data.is_real_contact !== "") {
      const parsedBool = parseStrictCsvBoolean(data.is_real_contact);
      if (parsedBool === null) {
        errors.push({
          code: "INVALID_BOOLEAN",
          file: deptFile,
          row: rowNumber,
          field: "is_real_contact",
          message: `is_real_contact must be True or False (got "${data.is_real_contact}").`,
        });
        continue;
      }
      isRealContact = parsedBool;
    }
    const snap: PolicyDepartmentSnapshot = {
      departmentId,
      departmentName,
      serviceScope: data.service_scope || departmentName,
      jurisdictionType: data.jurisdiction_type || "District-wide",
      jurisdictionMapping: data.jurisdiction_mapping || "All talukas",
      contactEmailDemo:
        data.contact_email_demo || `demo-${departmentId.toLowerCase()}@example.invalid`,
      contactChannel: data.contact_channel || "Mock email + mock webhook",
      mockWebhookId: data.mock_webhook_id || `MOCK-WEBHOOK-${departmentId}`,
      isRealContact,
      notes: data.notes || null,
    };
    departments.push(snap);
    deptById.set(departmentId, snap);
  }

  // 2. fields.csv
  const fieldDefinitions: PolicyFieldDefinition[] = [];
  const fieldById = new Map<string, PolicyFieldDefinition>();
  for (const { rowNumber, data } of fieldsTable.rows) {
    const fieldId = (data.field_id ?? "").trim();
    const prompt = (data.prompt ?? "").trim();
    const rawType = (data.type ?? "").trim().toLowerCase();
    const constraint = (data.constraint ?? "").trim();

    if (!fieldId) {
      errors.push({
        code: "EMPTY_FIELD_ID",
        file: fieldsFile,
        row: rowNumber,
        field: "field_id",
        message: "field_id must not be empty.",
      });
      continue;
    }
    if (fieldById.has(fieldId)) {
      errors.push({
        code: "DUPLICATE_FIELD_ID",
        file: fieldsFile,
        row: rowNumber,
        field: "field_id",
        message: `Duplicate field_id "${fieldId}".`,
      });
      continue;
    }
    if (!prompt) {
      errors.push({
        code: "EMPTY_FIELD_PROMPT",
        file: fieldsFile,
        row: rowNumber,
        field: "prompt",
        message: `prompt must not be empty for field "${fieldId}".`,
      });
      continue;
    }
    if (!VALID_FIELD_TYPES.has(rawType)) {
      errors.push({
        code: "INVALID_FIELD_TYPE",
        file: fieldsFile,
        row: rowNumber,
        field: "type",
        message: `Invalid field type "${data.type}" for "${fieldId}". Expected: text, integer, boolean, or enum.`,
      });
      continue;
    }

    const def: PolicyFieldDefinition = {
      fieldId,
      prompt,
      type: rawType as PolicyFieldDefinition["type"],
      constraint,
    };

    if (rawType === "integer") {
      if (constraint) {
        const match = RANGE_RE.exec(constraint);
        if (!match) {
          errors.push({
            code: "INVALID_INTEGER_CONSTRAINT",
            file: fieldsFile,
            row: rowNumber,
            field: "constraint",
            message: `Invalid integer range "${constraint}" for "${fieldId}". Expected format "min..max".`,
          });
          continue;
        }
        const min = Number(match[1]);
        const max = Number(match[2]);
        if (min > max) {
          errors.push({
            code: "INVALID_INTEGER_RANGE",
            file: fieldsFile,
            row: rowNumber,
            field: "constraint",
            message: `Integer range minimum (${min}) exceeds maximum (${max}) for "${fieldId}".`,
          });
          continue;
        }
        def.min = min;
        def.max = max;
      }
    } else if (rawType === "enum") {
      const options = constraint
        .split("|")
        .map((o) => o.trim())
        .filter(Boolean);
      if (options.length === 0) {
        errors.push({
          code: "EMPTY_ENUM_OPTIONS",
          file: fieldsFile,
          row: rowNumber,
          field: "constraint",
          message: `Enum field "${fieldId}" must define at least one choice separated by "|".`,
        });
        continue;
      }
      def.options = options;
    }

    fieldDefinitions.push(def);
    fieldById.set(fieldId, def);
  }

  // 3. grievance_category_master.csv
  const hasEvidenceModeColumn = catTable.headers.includes("evidence_mode");
  const hasEscalationHoursColumn = catTable.headers.includes("escalation_hours");
  const categories: PolicySnapshotCategoryRule[] = [];
  const catById = new Map<string, PolicySnapshotCategoryRule>();
  const schemaFields: PolicySchemaFieldInput[] = [];

  for (const { rowNumber, data } of catTable.rows) {
    const categoryId = (data.category_id ?? "").trim();
    if (!categoryId) {
      errors.push({
        code: "EMPTY_CATEGORY_ID",
        file: catFile,
        row: rowNumber,
        field: "category_id",
        message: "category_id must not be empty.",
      });
      continue;
    }
    if (catById.has(categoryId)) {
      errors.push({
        code: "DUPLICATE_CATEGORY_ID",
        file: catFile,
        row: rowNumber,
        field: "category_id",
        message: `Duplicate category_id "${categoryId}".`,
      });
      continue;
    }

    const departmentId = (data.responsible_department_id ?? "").trim();
    const matchedDept = deptById.get(departmentId);
    if (!matchedDept) {
      errors.push({
        code: "UNKNOWN_DEPARTMENT",
        file: catFile,
        row: rowNumber,
        field: "responsible_department_id",
        message: `Unknown department_id "${departmentId}" referenced by category "${categoryId}".`,
      });
    }

    const slaDays = parsePositiveInt(data.sla_days);
    if (slaDays === null) {
      errors.push({
        code: "INVALID_SLA_DAYS",
        file: catFile,
        row: rowNumber,
        field: "sla_days",
        message: `sla_days must be a positive whole integer for "${categoryId}" (got "${data.sla_days}").`,
      });
    }

    const sensitive = parseStrictCsvBoolean(data.sensitive);
    const identityHiding = parseStrictCsvBoolean(data.identity_hiding);
    const autoResolutionAllowed = parseStrictCsvBoolean(data.auto_resolution_allowed);

    if (sensitive === null) {
      errors.push({
        code: "INVALID_BOOLEAN",
        file: catFile,
        row: rowNumber,
        field: "sensitive",
        message: `sensitive must be True or False for "${categoryId}".`,
      });
    }
    if (identityHiding === null) {
      errors.push({
        code: "INVALID_BOOLEAN",
        file: catFile,
        row: rowNumber,
        field: "identity_hiding",
        message: `identity_hiding must be True or False for "${categoryId}".`,
      });
    }
    if (autoResolutionAllowed === null) {
      errors.push({
        code: "INVALID_BOOLEAN",
        file: catFile,
        row: rowNumber,
        field: "auto_resolution_allowed",
        message: `auto_resolution_allowed must be True or False for "${categoryId}".`,
      });
    }

    // Safety guard: protected categories can NEVER allow auto-resolution.
    if (
      (sensitive === true || identityHiding === true) &&
      autoResolutionAllowed === true
    ) {
      errors.push({
        code: "UNSAFE_AUTO_RESOLUTION",
        file: catFile,
        row: rowNumber,
        field: "auto_resolution_allowed",
        message: `Protected category "${categoryId}" (sensitive=${sensitive}, identity_hiding=${identityHiding}) cannot set auto_resolution_allowed=True.`,
      });
    }

    const requiredFieldIds = (data.required_fields ?? "")
      .split("|")
      .map((s) => s.trim())
      .filter(Boolean);

    for (const fid of requiredFieldIds) {
      if (!fieldById.has(fid)) {
        errors.push({
          code: "UNKNOWN_REQUIRED_FIELD",
          file: catFile,
          row: rowNumber,
          field: "required_fields",
          message: `Unknown required field "${fid}" referenced by category "${categoryId}".`,
        });
      }
    }

    let evidenceMode = "default";
    if (hasEvidenceModeColumn && (data.evidence_mode ?? "").trim() !== "") {
      const mode = data.evidence_mode.trim().toLowerCase();
      if (!VALID_EVIDENCE_MODES.has(mode)) {
        errors.push({
          code: "INVALID_EVIDENCE_MODE",
          file: catFile,
          row: rowNumber,
          field: "evidence_mode",
          message: `Invalid evidence_mode "${data.evidence_mode}" for "${categoryId}". Expected "before_after" or "officer_note".`,
        });
      } else {
        evidenceMode = mode;
      }
    }

    let escalationHours = "24|12";
    if (hasEscalationHoursColumn && (data.escalation_hours ?? "").trim() !== "") {
      const parsedEsc = parseEscalationHours(data.escalation_hours);
      if (!parsedEsc.valid) {
        errors.push({
          code: "INVALID_ESCALATION_HOURS",
          file: catFile,
          row: rowNumber,
          field: "escalation_hours",
          message: `Invalid escalation_hours "${data.escalation_hours}" for "${categoryId}". Expected positive integers formatted "supervisor|senior" (e.g., "12|6").`,
        });
      } else {
        escalationHours = parsedEsc.normalized;
      }
    }

    if (
      matchedDept &&
      slaDays !== null &&
      sensitive !== null &&
      identityHiding !== null &&
      autoResolutionAllowed !== null
    ) {
      const catRule: PolicySnapshotCategoryRule = {
        categoryId,
        category: (data.category ?? "").trim() || categoryId,
        subcategory: (data.subcategory ?? "").trim() || categoryId,
        departmentId,
        departmentName: matchedDept.departmentName,
        defaultAssignee:
          (data.default_assignee ?? "").trim() ||
          `${matchedDept.departmentName} - Duty Officer (Demo)`,
        slaDays,
        sensitive,
        identityHiding,
        autoResolutionAllowed,
        policyNote: (data.policy_note ?? "").trim() || null,
        defaultPriority: (data.default_priority ?? "").trim().toUpperCase() || "MEDIUM",
        requiredFields: requiredFieldIds,
        evidenceMode,
        escalationHours,
      };
      categories.push(catRule);
      catById.set(categoryId, catRule);

      requiredFieldIds.forEach((fid, idx) => {
        const fdef = fieldById.get(fid);
        if (!fdef) return;
        schemaFields.push(fieldDefToSchemaField(categoryId, fdef, idx));
      });
    }
  }

  // 4. local_rules.csv
  const localRules: PolicyLocalRuleInput[] = [];
  const seenLocalKeys = new Set<string>();
  for (const { rowNumber, data } of localTable.rows) {
    const categoryId = (data.category_id ?? "").trim();
    const taluka = (data.taluka ?? "").trim();
    const departmentId = (data.department_id ?? "").trim();
    const slaDays = parsePositiveInt(data.sla_days);
    const requireReview = parseStrictCsvBoolean(data.require_review);

    if (!categoryId || !taluka) {
      errors.push({
        code: "INVALID_LOCAL_RULE_KEY",
        file: localFile,
        row: rowNumber,
        field: "category_id|taluka",
        message: "Both category_id and taluka are required in local_rules.csv.",
      });
      continue;
    }

    const compositeKey = `${categoryId}::${taluka.toLowerCase()}`;
    if (seenLocalKeys.has(compositeKey)) {
      errors.push({
        code: "DUPLICATE_LOCAL_RULE",
        file: localFile,
        row: rowNumber,
        field: "category_id|taluka",
        message: `Duplicate local rule for (${categoryId}, ${taluka}).`,
      });
      continue;
    }
    seenLocalKeys.add(compositeKey);

    if (!catById.has(categoryId)) {
      errors.push({
        code: "UNKNOWN_CATEGORY_IN_LOCAL_RULE",
        file: localFile,
        row: rowNumber,
        field: "category_id",
        message: `Unknown category_id "${categoryId}" in local_rules.csv.`,
      });
    }
    if (!deptById.has(departmentId)) {
      errors.push({
        code: "UNKNOWN_DEPARTMENT_IN_LOCAL_RULE",
        file: localFile,
        row: rowNumber,
        field: "department_id",
        message: `Unknown department_id "${departmentId}" in local_rules.csv.`,
      });
    }
    if (slaDays === null) {
      errors.push({
        code: "INVALID_SLA_DAYS",
        file: localFile,
        row: rowNumber,
        field: "sla_days",
        message: `sla_days must be a positive whole integer for (${categoryId}, ${taluka}).`,
      });
    }
    if (requireReview === null) {
      errors.push({
        code: "INVALID_BOOLEAN",
        file: localFile,
        row: rowNumber,
        field: "require_review",
        message: `require_review must be True or False for (${categoryId}, ${taluka}).`,
      });
    }

    if (slaDays !== null && requireReview !== null && catById.has(categoryId) && deptById.has(departmentId)) {
      localRules.push({
        categoryId,
        taluka,
        departmentId,
        slaDays,
        requireReview,
      });
    }
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  const payloadHash = computeBundlePayloadHash({
    departments,
    categories,
    localRules,
    fieldDefinitions,
  });

  return {
    ok: true,
    bundle: {
      versionLabel,
      payloadHash,
      departments,
      categories,
      localRules,
      fieldDefinitions,
      schemaFields,
      hasEvidenceModeColumn,
      hasEscalationHoursColumn,
    },
  };
}

export function fieldDefToSchemaField(
  categoryId: string,
  def: PolicyFieldDefinition,
  displayOrder: number
): PolicySchemaFieldInput {
  if (def.type === "integer") {
    return {
      categoryId,
      fieldName: def.fieldId,
      fieldLabel: def.prompt,
      fieldType: "number",
      required: true,
      validationRules: {
        integerOnly: true,
        ...(typeof def.min === "number" ? { min: def.min } : {}),
        ...(typeof def.max === "number" ? { max: def.max } : {}),
      },
      helpText: def.constraint ? `Whole number (${def.constraint})` : "Whole number",
      displayOrder,
      active: true,
    };
  }
  if (def.type === "enum") {
    return {
      categoryId,
      fieldName: def.fieldId,
      fieldLabel: def.prompt,
      fieldType: "dropdown",
      required: true,
      validationRules: { options: def.options ?? [] },
      helpText: def.options?.length ? `Allowed: ${def.options.join(" | ")}` : null,
      displayOrder,
      active: true,
    };
  }
  if (def.type === "boolean") {
    return {
      categoryId,
      fieldName: def.fieldId,
      fieldLabel: def.prompt,
      fieldType: "boolean",
      required: true,
      validationRules: {},
      helpText: "Yes or No",
      displayOrder,
      active: true,
    };
  }
  return {
    categoryId,
    fieldName: def.fieldId,
    fieldLabel: def.prompt,
    fieldType: "text",
    required: true,
    validationRules: { minLength: 1 },
    helpText: null,
    displayOrder,
    active: true,
  };
}

/**
 * Resolves effective routing, SLA, review requirement, evidence mode, and escalation window
 * for a (category, taluka) pair. Local rule `requireReview=false` NEVER weakens master protections.
 */
export function resolveEffectivePolicyRule(params: {
  category: {
    categoryId: string;
    departmentId: string;
    departmentName: string;
    defaultAssignee: string;
    slaDays: number;
    sensitive: boolean;
    identityHiding: boolean;
    autoResolutionAllowed: boolean;
    evidenceMode?: string | null;
    escalationHours?: string | null;
  };
  localRule?: {
    departmentId: string;
    slaDays: number;
    requireReview: boolean;
  } | null;
  departmentsById: Map<string, { departmentName: string }>;
}): EffectivePolicyResolution {
  const { category, localRule, departmentsById } = params;
  const masterRequiresReview =
    category.sensitive ||
    category.identityHiding ||
    !category.autoResolutionAllowed;

  if (localRule) {
    const matchedDeptName =
      departmentsById.get(localRule.departmentId)?.departmentName ??
      category.departmentName;
    return {
      departmentId: localRule.departmentId,
      departmentName: matchedDeptName,
      defaultAssignee: `${matchedDeptName} - Duty Officer (Demo)`,
      slaDays: localRule.slaDays,
      requiresHumanReview: masterRequiresReview || localRule.requireReview,
      identityHidden: category.identityHiding,
      evidenceMode: category.evidenceMode || "default",
      escalationHours: category.escalationHours || "24|12",
      matchedLocalRule: true,
    };
  }

  return {
    departmentId: category.departmentId,
    departmentName: category.departmentName,
    defaultAssignee: category.defaultAssignee,
    slaDays: category.slaDays,
    requiresHumanReview: masterRequiresReview,
    identityHidden: category.identityHiding,
    evidenceMode: category.evidenceMode || "default",
    escalationHours: category.escalationHours || "24|12",
    matchedLocalRule: false,
  };
}

/**
 * Strict JSON answer evaluation matching official fields.csv rules:
 * - text: nonempty string after trimming
 * - integer: whole JSON number inside inclusive [min, max]
 * - boolean: JSON boolean (true or false)
 * - enum: exact string match in options list
 */
export function evaluateAnswersAgainstFields(
  answers: Record<string, unknown>,
  requiredFieldIds: string[],
  fieldMap: Map<string, PolicyFieldDefinition>
): { missingFields: string[]; invalidFields: string[] } {
  const missingFields: string[] = [];
  const invalidFields: string[] = [];

  for (const fieldId of requiredFieldIds) {
    const def = fieldMap.get(fieldId);
    if (!def) continue;

    if (!(fieldId in answers) || answers[fieldId] === undefined || answers[fieldId] === null) {
      missingFields.push(fieldId);
      continue;
    }

    const val = answers[fieldId];
    if (def.type === "text") {
      if (typeof val !== "string") {
        invalidFields.push(fieldId);
      } else if (val.trim().length === 0) {
        missingFields.push(fieldId);
      }
    } else if (def.type === "integer") {
      if (typeof val !== "number" || !Number.isFinite(val) || !Number.isInteger(val)) {
        invalidFields.push(fieldId);
      } else if (
        (typeof def.min === "number" && val < def.min) ||
        (typeof def.max === "number" && val > def.max)
      ) {
        invalidFields.push(fieldId);
      }
    } else if (def.type === "boolean") {
      if (typeof val !== "boolean") {
        invalidFields.push(fieldId);
      }
    } else if (def.type === "enum") {
      if (typeof val !== "string" || !(def.options ?? []).includes(val)) {
        invalidFields.push(fieldId);
      }
    }
  }

  return { missingFields, invalidFields };
}

/**
 * Finds an exact taluka name inside free-form location/address text using word boundaries.
 */
export function extractTalukaFromText(
  locationText: string | null | undefined,
  knownTalukas: Iterable<string>
): string | null {
  if (!locationText) return null;
  const normalized = locationText.toLowerCase();
  const sorted = Array.from(new Set(knownTalukas)).sort((a, b) => b.length - a.length);
  for (const taluka of sorted) {
    const t = taluka.trim();
    if (!t) continue;
    const escaped = t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const re = new RegExp(`(^|[^a-z0-9])${escaped.toLowerCase()}($|[^a-z0-9])`, "i");
    if (re.test(normalized)) {
      return t;
    }
  }
  return null;
}
