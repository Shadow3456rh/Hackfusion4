import { createHash } from "node:crypto";
import type { Category, Department } from "@prisma/client";
import {
  POLICY_FIELD_TYPES,
  type PolicyDiff,
  type PolicyDiffCategoryChange,
  type PolicyDiffFieldChange,
  type PolicyFieldType,
  type PolicyPublishProposal,
  type PolicySchemaFieldInput,
  type PolicySnapshot,
  type PolicyValidationErrorItem,
  type PolicyValidationRules,
} from "./types";

const VERSION_TAG_RE = /^V([1-9]\d*)$/i;
const FIELD_NAME_RE = /^[a-z][a-z0-9_]{1,48}$/;

export function parseVersionTag(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const trimmed = raw.trim().toUpperCase();
  const m = VERSION_TAG_RE.exec(trimmed);
  if (!m) return null;
  const num = Number(m[1]);
  return Number.isSafeInteger(num) && num >= 1 ? num : null;
}

export function normalizeVersionTag(raw: string): string {
  return raw.trim().toUpperCase();
}

export function computeCanonicalPayloadHash(proposal: {
  targetVersionTag: string;
  categoryRules: PolicyPublishProposal["categoryRules"];
  schemaFields: PolicyPublishProposal["schemaFields"];
}): string {
  const sortedRules = [...proposal.categoryRules]
    .map((r) => ({
      categoryId: r.categoryId.trim(),
      departmentId: r.departmentId.trim(),
      slaDays: r.slaDays,
      defaultAssignee: r.defaultAssignee?.trim() ?? null,
      sensitive: typeof r.sensitive === "boolean" ? r.sensitive : null,
      identityHiding:
        typeof r.identityHiding === "boolean" ? r.identityHiding : null,
      autoResolutionAllowed:
        typeof r.autoResolutionAllowed === "boolean"
          ? r.autoResolutionAllowed
          : null,
      policyNote: r.policyNote?.trim() ?? null,
    }))
    .sort((a, b) => a.categoryId.localeCompare(b.categoryId));

  const sortedFields = [...proposal.schemaFields]
    .map((f) => ({
      categoryId: f.categoryId.trim(),
      fieldName: f.fieldName.trim(),
      fieldLabel: f.fieldLabel.trim(),
      fieldType: f.fieldType,
      required: Boolean(f.required),
      active: f.active !== false,
      displayOrder: f.displayOrder ?? 0,
      helpText: f.helpText?.trim() ?? null,
      validationRules: normalizeValidationRules(f.validationRules),
    }))
    .sort(
      (a, b) =>
        a.categoryId.localeCompare(b.categoryId) ||
        a.fieldName.localeCompare(b.fieldName)
    );

  const canonical = JSON.stringify({
    targetVersionTag: normalizeVersionTag(proposal.targetVersionTag),
    categoryRules: sortedRules,
    schemaFields: sortedFields,
  });

  return createHash("sha256").update(canonical).digest("hex");
}

function normalizeValidationRules(
  rules: PolicyValidationRules | undefined
): PolicyValidationRules {
  if (!rules || typeof rules !== "object") return {};
  const out: PolicyValidationRules = {};
  if (typeof rules.minLength === "number" && Number.isFinite(rules.minLength)) {
    out.minLength = rules.minLength;
  }
  if (typeof rules.maxLength === "number" && Number.isFinite(rules.maxLength)) {
    out.maxLength = rules.maxLength;
  }
  if (typeof rules.min === "number" && Number.isFinite(rules.min)) {
    out.min = rules.min;
  }
  if (typeof rules.max === "number" && Number.isFinite(rules.max)) {
    out.max = rules.max;
  }
  if (Array.isArray(rules.options)) {
    out.options = Array.from(
      new Set(rules.options.map((o) => String(o).trim()).filter(Boolean))
    );
  }
  if (typeof rules.pattern === "string" && rules.pattern.trim()) {
    out.pattern = rules.pattern.trim();
  }
  return out;
}

export function validatePolicyProposal(
  proposal: PolicyPublishProposal,
  context: {
    activeVersionNumber: number;
    activeVersionTag: string;
    categories: Category[];
    departments: Department[];
  }
): {
  valid: boolean;
  statusCode: 200 | 400 | 409;
  errors: PolicyValidationErrorItem[];
} {
  const errors: PolicyValidationErrorItem[] = [];
  let hasOrderConflict = false;

  // 1. Version format & strict sequence check (V1 -> V2 -> V3 -> V4)
  const targetNumber = parseVersionTag(proposal.targetVersionTag);
  const expectedNumber = context.activeVersionNumber + 1;
  const expectedTag = `V${expectedNumber}`;

  if (!proposal.targetVersionTag?.trim()) {
    errors.push({
      code: "MISSING_VERSION",
      field: "targetVersionTag",
      message: `Target policy version is required (expected ${expectedTag}).`,
    });
  } else if (targetNumber === null) {
    errors.push({
      code: "INVALID_VERSION_FORMAT",
      field: "targetVersionTag",
      message: `Invalid version tag "${proposal.targetVersionTag}". Use format V2, V3, V4, etc.`,
    });
  } else if (targetNumber !== expectedNumber) {
    hasOrderConflict = true;
    errors.push({
      code: "OUT_OF_ORDER_VERSION",
      field: "targetVersionTag",
      message: `Version sequence mismatch: active version is ${context.activeVersionTag}. Expected ${expectedTag} next, received ${normalizeVersionTag(proposal.targetVersionTag)}.`,
    });
  }

  const categoryById = new Map(context.categories.map((c) => [c.category_id, c]));
  const deptById = new Map(context.departments.map((d) => [d.department_id, d]));

  // 2. Category & Department assignment + SLA rules
  if (!Array.isArray(proposal.categoryRules)) {
    errors.push({
      code: "INVALID_RULES",
      field: "categoryRules",
      message: "categoryRules must be an array.",
    });
  } else {
    const seenCats = new Set<string>();
    for (let i = 0; i < proposal.categoryRules.length; i++) {
      const rule = proposal.categoryRules[i];
      const prefix = `categoryRules[${i}]`;
      if (!rule || typeof rule !== "object") {
        errors.push({
          code: "INVALID_RULE_ENTRY",
          field: prefix,
          message: "Each category rule must be an object.",
        });
        continue;
      }

      if (!rule.categoryId || !categoryById.has(rule.categoryId)) {
        errors.push({
          code: "INVALID_CATEGORY",
          field: `${prefix}.categoryId`,
          message: `Unknown category ID "${rule.categoryId || ""}".`,
        });
      } else if (seenCats.has(rule.categoryId)) {
        errors.push({
          code: "DUPLICATE_CATEGORY_RULE",
          field: `${prefix}.categoryId`,
          message: `Duplicate rule provided for category "${rule.categoryId}".`,
        });
      } else {
        seenCats.add(rule.categoryId);
      }

      if (!rule.departmentId || !deptById.has(rule.departmentId)) {
        errors.push({
          code: "INVALID_DEPARTMENT",
          field: `${prefix}.departmentId`,
          message: `Unknown department ID "${rule.departmentId || ""}".`,
        });
      }

      if (
        typeof rule.slaDays !== "number" ||
        !Number.isInteger(rule.slaDays) ||
        rule.slaDays < 1 ||
        rule.slaDays > 365
      ) {
        errors.push({
          code: "INVALID_SLA_DAYS",
          field: `${prefix}.slaDays`,
          message: `SLA days for "${rule.categoryId}" must be an integer between 1 and 365 (received ${rule.slaDays}).`,
        });
      }
    }
  }

  // 3. Schema fields validation
  if (!Array.isArray(proposal.schemaFields)) {
    errors.push({
      code: "INVALID_SCHEMA_FIELDS",
      field: "schemaFields",
      message: "schemaFields must be an array.",
    });
  } else {
    const seenFields = new Set<string>();
    for (let i = 0; i < proposal.schemaFields.length; i++) {
      const f = proposal.schemaFields[i];
      const prefix = `schemaFields[${i}]`;

      if (!f || typeof f !== "object") {
        errors.push({
          code: "INVALID_FIELD_ENTRY",
          field: prefix,
          message: "Each schema field must be an object.",
        });
        continue;
      }

      const catId = (f.categoryId || "").trim();
      if (catId !== "*" && !categoryById.has(catId)) {
        errors.push({
          code: "INVALID_FIELD_CATEGORY",
          field: `${prefix}.categoryId`,
          message: `Schema field references unknown category "${catId}".`,
        });
      }

      const fieldName = (f.fieldName || "").trim();
      if (!FIELD_NAME_RE.test(fieldName)) {
        errors.push({
          code: "INVALID_FIELD_NAME",
          field: `${prefix}.fieldName`,
          message: `Field name "${fieldName}" must be snake_case (2-49 chars, starting with a lowercase letter).`,
        });
      }

      const dupKey = `${catId}::${fieldName}`;
      if (catId && fieldName) {
        if (seenFields.has(dupKey)) {
          errors.push({
            code: "DUPLICATE_SCHEMA_FIELD",
            field: `${prefix}.fieldName`,
            message: `Duplicate schema field "${fieldName}" for category "${catId}".`,
          });
        } else {
          seenFields.add(dupKey);
        }
      }

      if (!f.fieldLabel || !f.fieldLabel.trim()) {
        errors.push({
          code: "MISSING_FIELD_LABEL",
          field: `${prefix}.fieldLabel`,
          message: `Field "${fieldName || i}" must have a non-empty label.`,
        });
      }

      if (!(POLICY_FIELD_TYPES as readonly string[]).includes(f.fieldType)) {
        errors.push({
          code: "UNSUPPORTED_FIELD_TYPE",
          field: `${prefix}.fieldType`,
          message: `Unsupported field type "${String(f.fieldType)}" for "${fieldName}". Allowed: ${POLICY_FIELD_TYPES.join(", ")}.`,
        });
      }

      const rules = normalizeValidationRules(f.validationRules);
      if (f.fieldType === "dropdown") {
        if (!rules.options || rules.options.length === 0) {
          errors.push({
            code: "MISSING_DROPDOWN_OPTIONS",
            field: `${prefix}.validationRules.options`,
            message: `Dropdown field "${fieldName}" must define at least one option.`,
          });
        }
      }

      if (
        rules.minLength !== undefined &&
        rules.maxLength !== undefined &&
        rules.minLength > rules.maxLength
      ) {
        errors.push({
          code: "INVALID_LENGTH_RANGE",
          field: `${prefix}.validationRules`,
          message: `Field "${fieldName}" has minLength > maxLength.`,
        });
      }

      if (
        rules.min !== undefined &&
        rules.max !== undefined &&
        rules.min > rules.max
      ) {
        errors.push({
          code: "INVALID_NUMERIC_RANGE",
          field: `${prefix}.validationRules`,
          message: `Field "${fieldName}" has min > max.`,
        });
      }
    }
  }

  // Must actually include at least one rule or field definition when updating
  if (
    proposal.categoryRules.length === 0 &&
    proposal.schemaFields.length === 0
  ) {
    errors.push({
      code: "EMPTY_POLICY_UPDATE",
      field: "policy",
      message: "Policy update must include category rules or schema fields.",
    });
  }

  if (errors.length === 0) {
    return { valid: true, statusCode: 200, errors: [] };
  }

  // Prioritize schema/rule 400 errors unless the ONLY conflict is version sequence
  const nonOrderErrors = errors.filter((e) => e.code !== "OUT_OF_ORDER_VERSION");
  return {
    valid: false,
    statusCode: hasOrderConflict && nonOrderErrors.length === 0 ? 409 : 400,
    errors,
  };
}

export function computePolicyDiff(
  prev: PolicySnapshot,
  next: PolicySnapshot
): PolicyDiff {
  const categoryChanges: PolicyDiffCategoryChange[] = [];
  const prevCatMap = new Map(prev.categoryRules.map((r) => [r.categoryId, r]));

  for (const nr of next.categoryRules) {
    const pr = prevCatMap.get(nr.categoryId);
    if (!pr) continue;

    const change: PolicyDiffCategoryChange = {
      categoryId: nr.categoryId,
      category: nr.category,
      subcategory: nr.subcategory,
    };
    let dirty = false;

    if (pr.departmentId !== nr.departmentId) {
      change.departmentChanged = {
        from: pr.departmentId,
        to: nr.departmentId,
        fromName: pr.departmentName,
        toName: nr.departmentName,
      };
      dirty = true;
    }
    if (pr.slaDays !== nr.slaDays) {
      change.slaDaysChanged = { from: pr.slaDays, to: nr.slaDays };
      dirty = true;
    }
    if (pr.defaultAssignee !== nr.defaultAssignee) {
      change.defaultAssigneeChanged = {
        from: pr.defaultAssignee,
        to: nr.defaultAssignee,
      };
      dirty = true;
    }
    if (pr.sensitive !== nr.sensitive) {
      change.sensitiveChanged = { from: pr.sensitive, to: nr.sensitive };
      dirty = true;
    }
    if (pr.identityHiding !== nr.identityHiding) {
      change.identityHidingChanged = {
        from: pr.identityHiding,
        to: nr.identityHiding,
      };
      dirty = true;
    }
    if (pr.autoResolutionAllowed !== nr.autoResolutionAllowed) {
      change.autoResolutionChanged = {
        from: pr.autoResolutionAllowed,
        to: nr.autoResolutionAllowed,
      };
      dirty = true;
    }
    if ((pr.policyNote ?? null) !== (nr.policyNote ?? null)) {
      change.policyNoteChanged = {
        from: pr.policyNote ?? null,
        to: nr.policyNote ?? null,
      };
      dirty = true;
    }

    if (dirty) categoryChanges.push(change);
  }

  const fieldChanges: PolicyDiffFieldChange[] = [];
  const fieldKey = (f: PolicySchemaFieldInput) => `${f.categoryId}::${f.fieldName}`;
  const prevFieldMap = new Map(prev.schemaFields.map((f) => [fieldKey(f), f]));
  const nextFieldMap = new Map(next.schemaFields.map((f) => [fieldKey(f), f]));

  for (const [key, nf] of nextFieldMap.entries()) {
    const pf = prevFieldMap.get(key);
    if (!pf) {
      fieldChanges.push({
        categoryId: nf.categoryId,
        fieldName: nf.fieldName,
        fieldLabel: nf.fieldLabel,
        fieldType: nf.fieldType,
        changeType: "ADDED",
        next: nf,
      });
    } else if (
      pf.fieldLabel !== nf.fieldLabel ||
      pf.fieldType !== nf.fieldType ||
      Boolean(pf.required) !== Boolean(nf.required) ||
      (pf.active !== false) !== (nf.active !== false) ||
      (pf.helpText ?? null) !== (nf.helpText ?? null) ||
      JSON.stringify(normalizeValidationRules(pf.validationRules)) !==
        JSON.stringify(normalizeValidationRules(nf.validationRules))
    ) {
      fieldChanges.push({
        categoryId: nf.categoryId,
        fieldName: nf.fieldName,
        fieldLabel: nf.fieldLabel,
        fieldType: nf.fieldType,
        changeType: "UPDATED",
        previous: pf,
        next: nf,
      });
    }
  }

  for (const [key, pf] of prevFieldMap.entries()) {
    if (!nextFieldMap.has(key)) {
      fieldChanges.push({
        categoryId: pf.categoryId,
        fieldName: pf.fieldName,
        fieldLabel: pf.fieldLabel,
        fieldType: pf.fieldType,
        changeType: "REMOVED",
        previous: pf,
      });
    }
  }

  return {
    categoryChanges,
    fieldChanges,
    totalChanges: categoryChanges.length + fieldChanges.length,
  };
}

export function isFieldValuePresent(value: unknown): boolean {
  if (value === null || value === undefined) return false;
  if (typeof value === "boolean") return true;
  if (typeof value === "number") return Number.isFinite(value);
  if (typeof value === "string") return value.trim().length > 0;
  if (typeof value === "object") return Object.keys(value as object).length > 0;
  return false;
}

export function validateDynamicFieldValue(
  field: {
    fieldName: string;
    fieldLabel: string;
    fieldType: PolicyFieldType | string;
    required: boolean;
    validationRules?: PolicyValidationRules | null;
  },
  rawValue: unknown
): { valid: boolean; normalized: string | number | boolean | null; error?: string } {
  const present = isFieldValuePresent(rawValue);
  if (!present) {
    if (field.required) {
      return {
        valid: false,
        normalized: null,
        error: `"${field.fieldLabel}" is required.`,
      };
    }
    return { valid: true, normalized: null };
  }

  const rules = field.validationRules ?? {};

  if (field.fieldType === "boolean") {
    if (typeof rawValue === "boolean") {
      return { valid: true, normalized: rawValue };
    }
    const lower = String(rawValue).trim().toLowerCase();
    if (lower === "true" || lower === "yes" || lower === "1") {
      return { valid: true, normalized: true };
    }
    if (lower === "false" || lower === "no" || lower === "0") {
      return { valid: true, normalized: false };
    }
    return {
      valid: false,
      normalized: null,
      error: `"${field.fieldLabel}" must be a yes/no value.`,
    };
  }

  if (field.fieldType === "number") {
    if (rules.integerOnly) {
      if (typeof rawValue === "boolean") {
        return {
          valid: false,
          normalized: null,
          error: `"${field.fieldLabel}" must be a whole integer number.`,
        };
      }
      if (typeof rawValue === "string") {
        const trimmed = rawValue.trim();
        if (!/^-?\d+$/.test(trimmed)) {
          return {
            valid: false,
            normalized: null,
            error: `"${field.fieldLabel}" must be a whole integer number.`,
          };
        }
      } else if (typeof rawValue !== "number" || !Number.isInteger(rawValue)) {
        return {
          valid: false,
          normalized: null,
          error: `"${field.fieldLabel}" must be a whole integer number.`,
        };
      }
    }
    const num = typeof rawValue === "number" ? rawValue : Number(String(rawValue).trim());
    if (!Number.isFinite(num)) {
      return {
        valid: false,
        normalized: null,
        error: `"${field.fieldLabel}" must be a valid number.`,
      };
    }
    if (rules.integerOnly && !Number.isInteger(num)) {
      return {
        valid: false,
        normalized: null,
        error: `"${field.fieldLabel}" must be a whole integer number.`,
      };
    }
    if (typeof rules.min === "number" && num < rules.min) {
      return {
        valid: false,
        normalized: null,
        error: `"${field.fieldLabel}" must be at least ${rules.min}.`,
      };
    }
    if (typeof rules.max === "number" && num > rules.max) {
      return {
        valid: false,
        normalized: null,
        error: `"${field.fieldLabel}" must be at most ${rules.max}.`,
      };
    }
    return { valid: true, normalized: num };
  }

  const str = String(rawValue).trim();

  if (field.fieldType === "date") {
    const parsed = Date.parse(str);
    if (!Number.isFinite(parsed)) {
      return {
        valid: false,
        normalized: null,
        error: `"${field.fieldLabel}" must be a valid date.`,
      };
    }
    return { valid: true, normalized: str };
  }

  if (field.fieldType === "dropdown") {
    const options = Array.isArray(rules.options)
      ? rules.options.map((o) => String(o).trim()).filter(Boolean)
      : [];
    if (options.length > 0 && !options.includes(str)) {
      return {
        valid: false,
        normalized: null,
        error: `"${field.fieldLabel}" must be one of: ${options.join(", ")}.`,
      };
    }
    return { valid: true, normalized: str };
  }

  // text / location
  if (typeof rules.minLength === "number" && str.length < rules.minLength) {
    return {
      valid: false,
      normalized: null,
      error: `"${field.fieldLabel}" must be at least ${rules.minLength} characters.`,
    };
  }
  if (typeof rules.maxLength === "number" && str.length > rules.maxLength) {
    return {
      valid: false,
      normalized: null,
      error: `"${field.fieldLabel}" must be at most ${rules.maxLength} characters.`,
    };
  }
  return { valid: true, normalized: str };
}
