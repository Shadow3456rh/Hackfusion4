import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db/prisma";
import type { Prisma } from "@prisma/client";
import { authErrorResponse, requireRole } from "@/lib/auth/session";

export async function GET(request: NextRequest) {
  try {
    await requireRole("admin");
    const { searchParams } = new URL(request.url);
    const category = searchParams.get("category")?.trim();
    const taluka = searchParams.get("taluka")?.trim();
    const text = (searchParams.get("text") || searchParams.get("q"))?.trim();
    const limitParam = parseInt(searchParams.get("limit") || "20", 10);
    const offsetParam = parseInt(searchParams.get("offset") || "0", 10);

    const limit = Number.isFinite(limitParam)
      ? Math.min(Math.max(limitParam, 1), 100)
      : 20;
    const offset = Number.isFinite(offsetParam) ? Math.max(offsetParam, 0) : 0;

    const where: Prisma.HistoricalGrievanceWhereInput = {};

    if (category) {
      where.OR = [
        { category_id: { equals: category, mode: "insensitive" } },
        { category: { contains: category, mode: "insensitive" } },
        { subcategory: { contains: category, mode: "insensitive" } },
      ];
    }

    if (taluka) {
      where.broad_location_taluka = {
        contains: taluka,
        mode: "insensitive",
      };
    }

    if (text) {
      const textConditions: Prisma.HistoricalGrievanceWhereInput[] = [
        { complaint_text: { contains: text, mode: "insensitive" } },
        { subcategory: { contains: text, mode: "insensitive" } },
        { broad_location_locality: { contains: text, mode: "insensitive" } },
        { resolution_text: { contains: text, mode: "insensitive" } },
      ];
      if (where.OR) {
        where.AND = [{ OR: where.OR }, { OR: textConditions }];
        delete where.OR;
      } else {
        where.OR = textConditions;
      }
    }

    const [total, rows] = await Promise.all([
      prisma.historicalGrievance.count({ where }),
      prisma.historicalGrievance.findMany({
        where,
        orderBy: { submission_date: "desc" },
        take: limit,
        skip: offset,
      }),
    ]);

    return NextResponse.json({
      success: true,
      total,
      limit,
      offset,
      count: rows.length,
      data: rows,
    });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    console.error("[Mock History Search API] Error:", error);
    return NextResponse.json(
      { success: false, error: "Failed to search grievance history" },
      { status: 500 }
    );
  }
}
