import { prisma } from "@/lib/db/prisma";
import type { Category, Department } from "@prisma/client";
import { z } from "zod";

interface CatalogCacheState {
  categories: Category[] | null;
  departments: Department[] | null;
  talukas: string[] | null;
  fetchedAt: number;
}

const CACHE_TTL_MS = Number(process.env.CATALOG_CACHE_TTL_MS ?? 2_000);

const globalForCatalog = globalThis as unknown as {
  __civitasCatalogCache?: CatalogCacheState;
};

function getCacheState(): CatalogCacheState {
  if (!globalForCatalog.__civitasCatalogCache) {
    globalForCatalog.__civitasCatalogCache = {
      categories: null,
      departments: null,
      talukas: null,
      fetchedAt: 0,
    };
  }
  return globalForCatalog.__civitasCatalogCache;
}

export function invalidateCatalogCache(): void {
  globalForCatalog.__civitasCatalogCache = {
    categories: null,
    departments: null,
    talukas: null,
    fetchedAt: 0,
  };
}

function isCacheValid(state: CatalogCacheState): boolean {
  return (
    state.categories !== null &&
    state.departments !== null &&
    Date.now() - state.fetchedAt < CACHE_TTL_MS
  );
}

export async function getCategories(forceRefresh = false): Promise<Category[]> {
  const cache = getCacheState();
  if (!forceRefresh && isCacheValid(cache) && cache.categories) {
    return cache.categories;
  }

  const categories = await prisma.category.findMany({
    orderBy: [{ category_id: "asc" }],
  });
  cache.categories = categories;
  cache.fetchedAt = Date.now();
  return categories;
}

export async function getDepartments(
  forceRefresh = false
): Promise<Department[]> {
  const cache = getCacheState();
  if (!forceRefresh && isCacheValid(cache) && cache.departments) {
    return cache.departments;
  }

  const departments = await prisma.department.findMany({
    orderBy: [{ department_id: "asc" }],
  });
  cache.departments = departments;
  cache.talukas = parseTalukasFromDepartments(departments);
  cache.fetchedAt = Date.now();
  return departments;
}

/**
 * Extracts distinct talukas dynamically from Department.jurisdiction_mapping.
 * Handles formats like "All 16 sample talukas: A; B; C" or "A; B; C".
 */
export function parseTalukasFromDepartments(
  departments: Array<Pick<Department, "jurisdiction_mapping">>
): string[] {
  const talukas = new Set<string>();
  for (const dept of departments) {
    const raw = (dept.jurisdiction_mapping || "").trim();
    if (!raw) continue;
    const afterColon = raw.includes(":") ? raw.split(":").slice(1).join(":") : raw;
    for (const part of afterColon.split(/[;,]/)) {
      const cleaned = part.trim();
      if (cleaned) talukas.add(cleaned);
    }
  }
  return Array.from(talukas);
}

export async function getTalukas(forceRefresh = false): Promise<string[]> {
  const cache = getCacheState();
  if (!forceRefresh && isCacheValid(cache) && cache.talukas) {
    return cache.talukas;
  }
  const departments = await getDepartments(forceRefresh);
  return parseTalukasFromDepartments(departments);
}

export async function getCategoryById(
  categoryId: string
): Promise<Category | null> {
  const categories = await getCategories();
  const normalized = categoryId.trim().toLowerCase();
  return (
    categories.find((c) => c.category_id.toLowerCase() === normalized) ?? null
  );
}

export async function resolveCategory(input: {
  categoryId?: string | null;
  category?: string | null;
  subcategory?: string | null;
}): Promise<Category | null> {
  const categories = await getCategories();
  if (categories.length === 0) return null;

  if (input.categoryId) {
    const byId = categories.find(
      (c) =>
        c.category_id.toLowerCase() === input.categoryId!.trim().toLowerCase()
    );
    if (byId) return byId;
  }

  const catQuery = (input.category || "").trim().toLowerCase();
  const subQuery = (input.subcategory || "").trim().toLowerCase();

  if (catQuery) {
    // Check if caller passed category_id inside category field
    const asId = categories.find(
      (c) => c.category_id.toLowerCase() === catQuery
    );
    if (asId) return asId;
  }

  if (catQuery && subQuery) {
    const exactBoth = categories.find(
      (c) =>
        c.category.toLowerCase() === catQuery &&
        c.subcategory.toLowerCase() === subQuery
    );
    if (exactBoth) return exactBoth;
  }

  if (subQuery) {
    const bySub = categories.find(
      (c) =>
        c.subcategory.toLowerCase() === subQuery ||
        c.subcategory.toLowerCase().includes(subQuery)
    );
    if (bySub) return bySub;
  }

  if (catQuery) {
    const byCat = categories.find(
      (c) =>
        c.category.toLowerCase() === catQuery ||
        c.category.toLowerCase().includes(catQuery)
    );
    if (byCat) return byCat;
  }

  return null;
}

/**
 * Builds the runtime category reference block for LLM prompts directly from DB rows.
 */
export async function buildCategoryPromptBlock(): Promise<string> {
  const categories = await getCategories();
  if (categories.length === 0) {
    return "No categories configured in database. Use best descriptive category name.";
  }

  return categories
    .map(
      (c) =>
        `- ${c.category_id} | Category: "${c.category}" | Subcategory: "${c.subcategory}" | Dept: ${c.responsible_department} (${c.responsible_department_id}) | Priority: ${c.default_priority} | SLA: ${c.sla_days}d${c.sensitive ? " | SENSITIVE" : ""}`
    )
    .join("\n");
}

/**
 * Builds a runtime Zod enum schema over the DB's active category_ids.
 */
export function buildCategoryIdZodSchema(
  categories: Category[]
): z.ZodType<string> {
  const ids = categories.map((c) => c.category_id).filter(Boolean);
  if (ids.length === 0) {
    return z.string().min(1);
  }
  const [first, ...rest] = ids;
  return z.enum([first, ...rest]);
}

/**
 * Builds a runtime Zod enum schema over the DB's distinct category names.
 */
export function buildCategoryNameZodSchema(
  categories: Category[]
): z.ZodType<string> {
  const names = Array.from(
    new Set(categories.map((c) => c.category).filter(Boolean))
  );
  if (names.length === 0) {
    return z.string().min(1);
  }
  const [first, ...rest] = names;
  return z.enum([first, ...rest]);
}
