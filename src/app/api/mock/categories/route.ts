import { NextRequest, NextResponse } from "next/server";
import { getCategories } from "@/lib/catalog/categories";
import { authErrorResponse, requireUser } from "@/lib/auth/session";

export async function GET(request: NextRequest) {
  try {
    await requireUser();
    const { searchParams } = new URL(request.url);
    const departmentId = searchParams.get("department_id")?.trim();
    const sensitiveParam = searchParams.get("sensitive")?.trim().toLowerCase();
    const search = searchParams.get("search")?.trim().toLowerCase();
    const refresh = searchParams.get("refresh") === "true";

    let categories = await getCategories(refresh);

    if (departmentId) {
      categories = categories.filter(
        (c) =>
          c.responsible_department_id.toLowerCase() ===
          departmentId.toLowerCase()
      );
    }

    if (sensitiveParam === "true" || sensitiveParam === "false") {
      const wantSensitive = sensitiveParam === "true";
      categories = categories.filter((c) => c.sensitive === wantSensitive);
    }

    if (search) {
      categories = categories.filter(
        (c) =>
          c.category_id.toLowerCase().includes(search) ||
          c.category.toLowerCase().includes(search) ||
          c.subcategory.toLowerCase().includes(search) ||
          c.responsible_department.toLowerCase().includes(search)
      );
    }

    return NextResponse.json({
      success: true,
      count: categories.length,
      data: categories,
    });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    console.error("[Mock Categories API] Error:", error);
    return NextResponse.json(
      { success: false, error: "Failed to fetch categories" },
      { status: 500 }
    );
  }
}
