import { NextRequest, NextResponse } from "next/server";
import { authErrorResponse, requireUser } from "@/lib/auth/session";
import { checkRateLimitAsync } from "@/lib/utils/rateLimit";
import {
  ImageValidationError,
  MAX_IMAGE_UPLOAD_BYTES,
  SupabaseS3ConfigError,
  SupabaseS3UploadError,
  uploadEvidenceImage,
} from "@/lib/storage/supabaseS3";

export async function POST(request: NextRequest) {
  try {
    const user = await requireUser();
    const ip = request.headers.get("x-forwarded-for") || "local";
    const rl = await checkRateLimitAsync(`upload:${user.id}:${ip}`, 60, 60_000);
    if (!rl.allowed) {
      return NextResponse.json(
        { success: false, error: "Too many upload requests. Please wait a moment." },
        { status: 429 }
      );
    }
    const formData = await request.formData();
    const file = formData.get("file");

    if (!(file instanceof Blob)) {
      return NextResponse.json(
        { success: false, error: "No file provided" },
        { status: 400 }
      );
    }

    if (file.size === 0) {
      return NextResponse.json(
        { success: false, error: "Uploaded file is empty." },
        { status: 400 }
      );
    }

    if (file.size > MAX_IMAGE_UPLOAD_BYTES) {
      return NextResponse.json(
        { success: false, error: "File too large. Maximum size is 10MB." },
        { status: 400 }
      );
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    const result = await uploadEvidenceImage({
      buffer,
      declaredMimeType: file.type || undefined,
      userId: user.id,
    });

    return NextResponse.json({
      success: true,
      data: result,
    });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;

    if (error instanceof ImageValidationError) {
      return NextResponse.json(
        { success: false, error: error.message },
        { status: error.statusCode }
      );
    }

    if (error instanceof SupabaseS3ConfigError) {
      console.error("[Upload API] Configuration error:", error.message);
      return NextResponse.json(
        { success: false, error: error.message },
        { status: 503 }
      );
    }

    if (error instanceof SupabaseS3UploadError) {
      console.error("[Upload API] Supabase S3 error:", error.message);
      return NextResponse.json(
        { success: false, error: "Could not upload image to storage." },
        { status: 502 }
      );
    }

    console.error("[Upload API] Error:", error);
    return NextResponse.json(
      { success: false, error: "Upload failed" },
      { status: 500 }
    );
  }
}
