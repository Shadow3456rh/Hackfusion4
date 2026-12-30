import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { authErrorResponse, requireRole } from "@/lib/auth/session";
import { importPolicyCsvBundle } from "@/lib/policy/engine";

const MAX_CSV_TOTAL_BYTES = 5 * 1024 * 1024;

const ImportCsvBodySchema = z.object({
  versionLabel: z
    .string()
    .trim()
    .regex(/^V[1-9]\d*$/i, "Version label must look like V2, V3, or V4."),
  dryRun: z.boolean().optional().default(true),
  idempotencyKey: z.string().trim().max(200).optional(),
  files: z.object({
    departmentDirectoryCsv: z.string().min(1, "department_directory.csv is required."),
    categoryMasterCsv: z.string().min(1, "grievance_category_master.csv is required."),
    localRulesCsv: z.string().min(1, "local_rules.csv is required."),
    fieldsCsv: z.string().min(1, "fields.csv is required."),
  }),
});

export async function POST(request: NextRequest) {
  try {
    const user = await requireRole("super_admin");
    const contentLength = Number(request.headers.get("content-length") || 0);
    if (Number.isFinite(contentLength) && contentLength > MAX_CSV_TOTAL_BYTES + 256_000) {
      return NextResponse.json(
        { success: false, error: "Payload too large (max 5 MB total CSV data)." },
        { status: 413 }
      );
    }

    const raw = await request.json().catch(() => null);
    const parsed = ImportCsvBodySchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        {
          success: false,
          error: parsed.error.errors.map((e) => e.message).join("; "),
        },
        { status: 400 }
      );
    }

    const { files, versionLabel, dryRun, idempotencyKey } = parsed.data;
    const totalBytes =
      Buffer.byteLength(files.departmentDirectoryCsv, "utf8") +
      Buffer.byteLength(files.categoryMasterCsv, "utf8") +
      Buffer.byteLength(files.localRulesCsv, "utf8") +
      Buffer.byteLength(files.fieldsCsv, "utf8");

    if (totalBytes > MAX_CSV_TOTAL_BYTES) {
      return NextResponse.json(
        { success: false, error: "Combined CSV files exceed 5 MB limit." },
        { status: 413 }
      );
    }

    const result = await importPolicyCsvBundle(
      {
        versionLabel,
        departmentDirectoryCsv: files.departmentDirectoryCsv,
        categoryMasterCsv: files.categoryMasterCsv,
        localRulesCsv: files.localRulesCsv,
        fieldsCsv: files.fieldsCsv,
      },
      {
        userId: user.id,
        email: user.email,
        role: user.role,
      },
      { dryRun, idempotencyKey }
    );

    if (!result.ok) {
      return NextResponse.json(
        {
          success: false,
          error: `Validation failed (${result.errors.length} error(s)). Active policy ${result.activeVersionTag} remains unchanged.`,
          activeVersionTag: result.activeVersionTag,
          validationErrors: result.errors,
        },
        { status: result.statusCode }
      );
    }

    return NextResponse.json(
      {
        success: true,
        data: result,
      },
      { status: result.statusCode }
    );
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    console.error("[Policy Import CSV API] Error:", error);
    return NextResponse.json(
      { success: false, error: "Failed to process policy CSV bundle" },
      { status: 500 }
    );
  }
}
