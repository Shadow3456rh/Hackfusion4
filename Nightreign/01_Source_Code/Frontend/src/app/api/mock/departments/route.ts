import { NextRequest, NextResponse } from "next/server";
import {
  getDepartments,
  parseTalukasFromDepartments,
} from "@/lib/catalog/categories";
import { authErrorResponse, requireUser } from "@/lib/auth/session";

export async function GET(request: NextRequest) {
  try {
    await requireUser();
    const { searchParams } = new URL(request.url);
    const taluka = searchParams.get("taluka")?.trim().toLowerCase();
    const search = searchParams.get("search")?.trim().toLowerCase();
    const refresh = searchParams.get("refresh") === "true";

    let departments = await getDepartments(refresh);

    if (taluka) {
      departments = departments.filter((d) =>
        d.jurisdiction_mapping.toLowerCase().includes(taluka)
      );
    }

    if (search) {
      departments = departments.filter(
        (d) =>
          d.department_id.toLowerCase().includes(search) ||
          d.department_name.toLowerCase().includes(search) ||
          d.service_scope.toLowerCase().includes(search)
      );
    }

    const talukas = parseTalukasFromDepartments(departments);

    return NextResponse.json({
      success: true,
      count: departments.length,
      talukas,
      data: departments,
    });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    console.error("[Mock Departments API] Error:", error);
    return NextResponse.json(
      { success: false, error: "Failed to fetch departments" },
      { status: 500 }
    );
  }
}
