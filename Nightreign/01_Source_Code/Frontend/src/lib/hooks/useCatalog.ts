"use client";

import { useEffect, useMemo, useState } from "react";

export interface CatalogCategory {
  category_id: string;
  category: string;
  subcategory: string;
  responsible_department_id: string;
  responsible_department: string;
  default_assignee: string;
  sla_days: number;
  sensitive: boolean;
  identity_hiding: boolean;
  default_priority: string;
  auto_resolution_allowed: boolean;
  policy_note: string | null;
}

export interface CatalogDepartment {
  department_id: string;
  department_name: string;
  service_scope: string;
  jurisdiction_type: string;
  jurisdiction_mapping: string;
  contact_email_demo: string;
  contact_channel: string;
  mock_webhook_id: string;
  is_real_contact: boolean;
  notes: string | null;
}

export function useCatalog() {
  const [categories, setCategories] = useState<CatalogCategory[]>([]);
  const [departments, setDepartments] = useState<CatalogDepartment[]>([]);
  const [talukas, setTalukas] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;

    async function loadCatalog() {
      try {
        const [catRes, deptRes] = await Promise.all([
          fetch("/api/mock/categories"),
          fetch("/api/mock/departments"),
        ]);

        if (!active) return;

        if (catRes.ok) {
          const catJson = await catRes.json();
          if (catJson.success && Array.isArray(catJson.data)) {
            setCategories(catJson.data);
          }
        }

        if (deptRes.ok) {
          const deptJson = await deptRes.json();
          if (deptJson.success && Array.isArray(deptJson.data)) {
            setDepartments(deptJson.data);
          }
          if (deptJson.success && Array.isArray(deptJson.talukas)) {
            setTalukas(deptJson.talukas);
          }
        }
      } catch {
        // Non-blocking fallback when offline
      } finally {
        if (active) setLoading(false);
      }
    }

    loadCatalog();
    return () => {
      active = false;
    };
  }, []);

  const distinctCategoryNames = useMemo(() => {
    return Array.from(new Set(categories.map((c) => c.category))).sort();
  }, [categories]);

  const categoryLabels = useMemo(() => {
    const map: Record<string, string> = {};
    for (const c of categories) {
      map[c.category_id] = c.category;
      map[c.category] = c.category;
    }
    return map;
  }, [categories]);

  const categoryDepartments = useMemo(() => {
    const map: Record<string, string> = {};
    for (const c of categories) {
      map[c.category_id] = c.responsible_department;
      if (!map[c.category]) {
        map[c.category] = c.responsible_department;
      }
    }
    return map;
  }, [categories]);

  const departmentNames = useMemo(() => {
    return Array.from(
      new Set([
        ...departments.map((d) => d.department_name),
        ...categories.map((c) => c.responsible_department),
      ])
    ).sort();
  }, [departments, categories]);

  const getCategoryLabel = (value?: string | null): string => {
    if (!value) return "Civic Issue";
    return categoryLabels[value] || value;
  };

  const getDepartmentForCategory = (
    categoryValue?: string | null,
    departmentId?: string | null
  ): string => {
    if (departmentId) {
      const dept = departments.find((d) => d.department_id === departmentId);
      if (dept) return dept.department_name;
    }
    if (categoryValue && categoryDepartments[categoryValue]) {
      return categoryDepartments[categoryValue];
    }
    return "Assigned Department";
  };

  return {
    categories,
    departments,
    talukas,
    distinctCategoryNames,
    categoryLabels,
    categoryDepartments,
    departmentNames,
    getCategoryLabel,
    getDepartmentForCategory,
    loading,
  };
}
