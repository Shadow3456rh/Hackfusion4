import { timingSafeEqual } from "node:crypto";
import { after, NextRequest, NextResponse } from "next/server";
import {
  getTelegramWebhookSecret,
  isTelegramEnabled,
  sanitizeErrorText,
  type TelegramUpdate,
} from "@/lib/telegram/api";
import { handleTelegramUpdate } from "@/lib/telegram/handler";

export const maxDuration = 60;
const MAX_WEBHOOK_BYTES = 2 * 1024 * 1024; // 2 MB

function verifyWebhookSecret(provided: string | null, expected: string): boolean {
  if (!provided) return false;
  const a = Buffer.from(provided, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export async function GET() {
  return NextResponse.json({
    ok: true,
    enabled: isTelegramEnabled(),
    webhookSecretConfigured: Boolean(getTelegramWebhookSecret()),
    channel: "telegram-citizen",
  });
}

export async function POST(request: NextRequest) {
  if (!isTelegramEnabled()) {
    return NextResponse.json(
      { ok: false, error: "Telegram bot is disabled." },
      { status: 503 }
    );
  }

  const expectedSecret = getTelegramWebhookSecret();
  if (!expectedSecret) {
    return NextResponse.json(
      { ok: false, error: "TELEGRAM_WEBHOOK_SECRET is not configured." },
      { status: 503 }
    );
  }

  const providedSecret = request.headers.get("x-telegram-bot-api-secret-token");
  if (!verifyWebhookSecret(providedSecret, expectedSecret)) {
    return NextResponse.json(
      { ok: false, error: "Unauthorized webhook request." },
      { status: 401 }
    );
  }

  const contentLength = Number(request.headers.get("content-length") || 0);
  if (contentLength > MAX_WEBHOOK_BYTES) {
    return NextResponse.json(
      { ok: false, error: "Payload too large." },
      { status: 413 }
    );
  }

  let update: TelegramUpdate;
  try {
    update = (await request.json()) as TelegramUpdate;
  } catch {
    return NextResponse.json(
      { ok: false, error: "Invalid JSON payload." },
      { status: 400 }
    );
  }

  if (!update || typeof update.update_id !== "number") {
    return NextResponse.json(
      { ok: false, error: "Invalid Telegram update payload." },
      { status: 400 }
    );
  }

  try {
    await handleTelegramUpdate(update, {
      deferPostCommit: (task) => {
        after(task);
      },
    });
  } catch (err) {
    console.error("[Telegram Webhook] Handler error:", sanitizeErrorText(err));
  }

  // Always return 200 to Telegram for verified updates to prevent retry storms
  return NextResponse.json({ ok: true });
}
