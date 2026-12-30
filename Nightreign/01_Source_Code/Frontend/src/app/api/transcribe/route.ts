import { NextRequest, NextResponse } from "next/server";
import { checkRateLimitAsync } from "@/lib/utils/rateLimit";
import { authErrorResponse, requireUser } from "@/lib/auth/session";
import {
  flushLangfuse,
  startGrievanceTrace,
  withSpan,
} from "@/lib/observability/langfuse";
import {
  GroqConfigError,
  MAX_AUDIO_BYTES,
  transcribeAudioWithGroq,
} from "@/lib/voice/groqStt";

export async function POST(request: NextRequest) {
  try {
    const currentUser = await requireUser();
    const ip = request.headers.get("x-forwarded-for") || "local";
    const rl = await checkRateLimitAsync(`transcribe:${currentUser.id}:${ip}`, 40, 60_000);
    if (!rl.allowed) {
      return NextResponse.json(
        { success: false, error: "Too many transcription requests. Please wait a moment." },
        { status: 429 }
      );
    }
    const formData = await request.formData();
    const audioEntry = formData.get("file");
    const languageEntry = formData.get("language");

    if (!(audioEntry instanceof Blob) || audioEntry.size === 0) {
      return NextResponse.json(
        { success: false, error: "No audio recording received." },
        { status: 400 }
      );
    }

    if (audioEntry.size > MAX_AUDIO_BYTES) {
      return NextResponse.json(
        { success: false, error: "Audio recording exceeds the 25 MB limit." },
        { status: 413 }
      );
    }

    const languageHint =
      typeof languageEntry === "string" ? languageEntry : undefined;
    const filename =
      "name" in audioEntry && typeof audioEntry.name === "string"
        ? audioEntry.name
        : undefined;

    const trace = startGrievanceTrace("voice-intake", {
      name: "voice-transcription",
      input: {
        audioBytes: audioEntry.size,
        mimeType: audioEntry.type || "unknown",
        languageHint: languageHint || "auto",
      },
    });

    try {
      const result = await withSpan(
        trace,
        "groq-whisper",
        () =>
          transcribeAudioWithGroq({
            audio: audioEntry,
            filename,
            languageHint,
            trace,
          }),
        { audioBytes: audioEntry.size, languageHint: languageHint || "auto" }
      );

      await flushLangfuse();

      return NextResponse.json({
        success: true,
        data: result,
        meta: {
          traceId: trace.traceId,
          langfuseEnabled: trace.enabled,
        },
      });
    } catch (error) {
      await flushLangfuse();

      if (error instanceof GroqConfigError) {
        return NextResponse.json(
          {
            success: false,
            error: error.message,
            fallbackToBrowserSpeech: true,
          },
          { status: 503 }
        );
      }

      console.error("[Transcribe API] Groq Whisper failed:", error);
      return NextResponse.json(
        {
          success: false,
          error: "Could not transcribe audio. Please try speaking again or type your complaint.",
        },
        { status: 502 }
      );
    }
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    console.error("[Transcribe API] Invalid request:", error);
    return NextResponse.json(
      { success: false, error: "Invalid audio upload request." },
      { status: 400 }
    );
  }
}
