import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db/prisma";
import {
  DEFAULT_CLUSTER_RADIUS_METERS,
  DEFAULT_CLUSTER_SEMANTIC_THRESHOLD,
  DEFAULT_CLUSTER_TIME_WINDOW_DAYS,
  upsertClusterConfig,
} from "@/lib/geo/cluster-config";
import { authErrorResponse, requireRole } from "@/lib/auth/session";

const UpdateConfigSchema = z.object({
  category_id: z.string().min(1),
  category: z.string().optional(),
  radiusMeters: z.number().min(1).max(50000),
  timeWindowDays: z.number().int().min(1).max(365),
  minSemanticSimilarity: z.number().min(0).max(1),
});

export async function GET() {
  try {
    await requireRole("admin");
    const [categories, configs] = await Promise.all([
      prisma.category.findMany({
        orderBy: { category_id: "asc" },
        select: { category_id: true, category: true, subcategory: true },
      }),
      prisma.clusterConfig.findMany({
        orderBy: { category_id: "asc" },
      }),
    ]);

    const configById = new Map(configs.map((c) => [c.category_id, c]));

    const resolved = categories.map((cat) => {
      const override = configById.get(cat.category_id);
      return {
        category_id: cat.category_id,
        category: cat.category,
        subcategory: cat.subcategory,
        radiusMeters: override?.radiusMeters ?? DEFAULT_CLUSTER_RADIUS_METERS,
        timeWindowDays: override?.timeWindowDays ?? DEFAULT_CLUSTER_TIME_WINDOW_DAYS,
        minSemanticSimilarity:
          override?.minSemanticSimilarity ?? DEFAULT_CLUSTER_SEMANTIC_THRESHOLD,
        isCustomOverride: Boolean(override),
        updatedAt: override?.updatedAt ?? null,
      };
    });

    return NextResponse.json({
      success: true,
      defaults: {
        radiusMeters: DEFAULT_CLUSTER_RADIUS_METERS,
        timeWindowDays: DEFAULT_CLUSTER_TIME_WINDOW_DAYS,
        minSemanticSimilarity: DEFAULT_CLUSTER_SEMANTIC_THRESHOLD,
      },
      count: resolved.length,
      data: resolved,
    });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    console.error("[Cluster Config GET] Error:", error);
    return NextResponse.json(
      { success: false, error: "Failed to load cluster configs" },
      { status: 500 }
    );
  }
}

export async function PUT(request: NextRequest) {
  try {
    await requireRole("admin");
    const body = await request.json();
    const input = UpdateConfigSchema.parse(body);

    const saved = await upsertClusterConfig(input);
    return NextResponse.json({
      success: true,
      data: saved,
    });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    if (error instanceof z.ZodError) {
      return NextResponse.json(
        { success: false, error: error.errors },
        { status: 400 }
      );
    }
    console.error("[Cluster Config PUT] Error:", error);
    return NextResponse.json(
      { success: false, error: "Failed to update cluster config" },
      { status: 500 }
    );
  }
}
