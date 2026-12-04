import { prisma } from "@/lib/db/prisma";

export const DEFAULT_CLUSTER_RADIUS_METERS = Number(
  process.env.CLUSTER_RADIUS_METERS ?? 150
);
export const DEFAULT_CLUSTER_TIME_WINDOW_DAYS = Number(
  process.env.CLUSTER_TIME_WINDOW_DAYS ?? 14
);
export const DEFAULT_CLUSTER_SEMANTIC_THRESHOLD = Number(
  process.env.CLUSTER_SEMANTIC_THRESHOLD ?? 0.87
);

export interface ResolvedClusterConfig {
  category_id: string;
  category: string;
  radiusMeters: number;
  timeWindowDays: number;
  minSemanticSimilarity: number;
  isDefaultFallback: boolean;
}

export async function getClusterConfigForCategory(
  categoryId: string | null | undefined,
  categoryName: string
): Promise<ResolvedClusterConfig> {
  if (categoryId) {
    const byId = await prisma.clusterConfig.findUnique({
      where: { category_id: categoryId },
    });
    if (byId) {
      return {
        category_id: byId.category_id,
        category: byId.category,
        radiusMeters: byId.radiusMeters,
        timeWindowDays: byId.timeWindowDays,
        minSemanticSimilarity: byId.minSemanticSimilarity,
        isDefaultFallback: false,
      };
    }
  }

  const byName = await prisma.clusterConfig.findFirst({
    where: { category: categoryName },
    orderBy: { updatedAt: "desc" },
  });
  if (byName) {
    return {
      category_id: byName.category_id,
      category: byName.category,
      radiusMeters: byName.radiusMeters,
      timeWindowDays: byName.timeWindowDays,
      minSemanticSimilarity: byName.minSemanticSimilarity,
      isDefaultFallback: false,
    };
  }

  return {
    category_id: categoryId || categoryName,
    category: categoryName,
    radiusMeters: Number.isFinite(DEFAULT_CLUSTER_RADIUS_METERS)
      ? DEFAULT_CLUSTER_RADIUS_METERS
      : 150,
    timeWindowDays: Number.isFinite(DEFAULT_CLUSTER_TIME_WINDOW_DAYS)
      ? DEFAULT_CLUSTER_TIME_WINDOW_DAYS
      : 14,
    minSemanticSimilarity: Number.isFinite(DEFAULT_CLUSTER_SEMANTIC_THRESHOLD)
      ? DEFAULT_CLUSTER_SEMANTIC_THRESHOLD
      : 0.87,
    isDefaultFallback: true,
  };
}

export async function upsertClusterConfig(input: {
  category_id: string;
  category?: string;
  radiusMeters: number;
  timeWindowDays: number;
  minSemanticSimilarity: number;
}) {
  let categoryName = input.category?.trim();
  if (!categoryName) {
    const cat = await prisma.category.findUnique({
      where: { category_id: input.category_id },
      select: { category: true },
    });
    categoryName = cat?.category ?? input.category_id;
  }

  return prisma.clusterConfig.upsert({
    where: { category_id: input.category_id },
    create: {
      category_id: input.category_id,
      category: categoryName,
      radiusMeters: input.radiusMeters,
      timeWindowDays: input.timeWindowDays,
      minSemanticSimilarity: input.minSemanticSimilarity,
    },
    update: {
      category: categoryName,
      radiusMeters: input.radiusMeters,
      timeWindowDays: input.timeWindowDays,
      minSemanticSimilarity: input.minSemanticSimilarity,
    },
  });
}
