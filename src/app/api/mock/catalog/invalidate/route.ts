import { NextResponse } from "next/server";
import { invalidateCatalogCache } from "@/lib/catalog/categories";

export async function POST() {
  invalidateCatalogCache();
  return NextResponse.json({
    success: true,
    message: "Catalog cache invalidated",
  });
}
