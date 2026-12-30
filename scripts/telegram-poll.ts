import fs from "node:fs";
import path from "node:path";

function loadDotEnv(filePath: string) {
  if (!fs.existsSync(filePath)) return;
  const raw = fs.readFileSync(filePath, "utf-8");
  for (const line of raw.split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!m) continue;
    const key = m[1];
    if (process.env[key]) continue;
    let val = m[2].trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    } else {
      val = val.split(/\s+#/)[0].trim();
    }
    if (val) process.env[key] = val;
  }
}

loadDotEnv(path.resolve(process.cwd(), ".env"));
loadDotEnv(path.resolve(process.cwd(), ".env.local"));

import {
  isTelegramEnabled,
  sanitizeErrorText,
  tgDeleteWebhook,
  tgGetMe,
  tgGetUpdates,
  tgSetMyCommands,
  tgSetMyDescription,
  tgSetMyName,
  tgSetMyShortDescription,
} from "../src/lib/telegram/api";
import { handleTelegramUpdate } from "../src/lib/telegram/handler";

let running = true;

process.on("SIGINT", () => {
  console.log("\n[telegram-poll] Shutting down gracefully…");
  running = false;
});
process.on("SIGTERM", () => {
  console.log("\n[telegram-poll] Shutting down gracefully…");
  running = false;
});

async function bootstrapBot() {
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const me = await tgGetMe();
      await tgDeleteWebhook(false);
      await tgSetMyCommands([
        { command: "start", description: "Welcome / Main menu" },
        { command: "login", description: "Login with your citizen account" },
        { command: "signup", description: "Create a new citizen account" },
        { command: "report", description: "Submit a new civic grievance" },
        { command: "track", description: "Track a report by Tracking ID" },
        { command: "myreports", description: "View & filter all your reports" },
        { command: "profile", description: "View your profile & report stats" },
        { command: "logout", description: "Sign out securely" },
        { command: "cancel", description: "Cancel current flow" },
        { command: "help", description: "How to use this bot" },
      ]);
      // Best-effort branding updates (Telegram rate-limits frequent name changes)
      await tgSetMyName("Civitas Lens").catch((e) =>
        console.warn("[telegram-poll] setMyName skipped:", sanitizeErrorText(e))
      );
      await tgSetMyShortDescription(
        "Civitas Lens — Official Citizen Grievance Portal"
      ).catch(() => {});
      await tgSetMyDescription(
        "Civitas Lens Citizen Portal. Report civic issues with text, voice, GPS, and photos, track live 5-step progress, and share feedback."
      ).catch(() => {});
      return me;
    } catch (err) {
      if (attempt === 3) throw err;
      console.warn(
        `[telegram-poll] Startup attempt ${attempt}/3 failed, retrying in 3s:`,
        sanitizeErrorText(err)
      );
      await new Promise((resolve) => setTimeout(resolve, 3_000));
    }
  }
  throw new Error("Unable to bootstrap Telegram bot.");
}

async function main() {
  if (!isTelegramEnabled()) {
    console.error(
      "[telegram-poll] Telegram bot is disabled or TELEGRAM_BOT_TOKEN is missing."
    );
    process.exit(1);
  }

  const me = await bootstrapBot();
  console.log(
    `[telegram-poll] Connected to @${me.username || me.first_name} (citizen-only mode). Polling for updates…`
  );

  let offset = 0;
  let consecutiveErrors = 0;
  const backoffSteps = [2_000, 4_000, 8_000, 15_000];

  while (running) {
    try {
      const updates = await tgGetUpdates(offset, 25);
      consecutiveErrors = 0;
      for (const update of updates) {
        offset = Math.max(offset, update.update_id + 1);
        void handleTelegramUpdate(update).catch((err) => {
          console.error(
            "[telegram-poll] Update handler error:",
            sanitizeErrorText(err)
          );
        });
      }
    } catch (err) {
      if (!running) break;
      const safeMsg = sanitizeErrorText(err);
      const delayMs =
        backoffSteps[Math.min(consecutiveErrors, backoffSteps.length - 1)];
      consecutiveErrors += 1;

      if (safeMsg.includes("Conflict")) {
        console.warn(
          "[telegram-poll] 409 Conflict: another polling instance or webhook is active. Stop duplicate instances."
        );
      } else {
        console.warn(
          `[telegram-poll] Polling error (#${consecutiveErrors}), retrying in ${delayMs / 1000}s:`,
          safeMsg
        );
      }
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
}

main().catch((err) => {
  console.error("[telegram-poll] Fatal error:", sanitizeErrorText(err));
  process.exit(1);
});
