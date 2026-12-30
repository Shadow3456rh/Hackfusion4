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
  getTelegramWebhookSecret,
  isTelegramEnabled,
  tgDeleteWebhook,
  tgSetMyCommands,
  tgSetMyDescription,
  tgSetMyName,
  tgSetMyShortDescription,
  tgSetWebhook,
} from "../src/lib/telegram/api";

async function main() {
  if (!isTelegramEnabled()) {
    console.error("Telegram bot is disabled or TELEGRAM_BOT_TOKEN is missing.");
    process.exit(1);
  }

  const arg = process.argv[2]?.trim();
  if (arg === "--delete") {
    await tgDeleteWebhook(false);
    console.log("Telegram webhook deleted.");
    return;
  }

  const baseUrl = (arg || process.env.NEXT_PUBLIC_APP_URL || "")
    .trim()
    .replace(/\/+$/, "");
  if (!baseUrl.startsWith("https://")) {
    console.error(
      "Usage: npx tsx scripts/telegram-set-webhook.ts https://your-domain.com (or --delete)"
    );
    process.exit(1);
  }

  const secret = getTelegramWebhookSecret();
  if (!secret) {
    console.error("TELEGRAM_WEBHOOK_SECRET is missing in environment.");
    process.exit(1);
  }

  const webhookUrl = `${baseUrl}/api/telegram/webhook`;
  await tgSetWebhook(webhookUrl, secret);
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
  await tgSetMyName("Civitas Lens").catch(() => {});
  await tgSetMyShortDescription(
    "Civitas Lens — Official Citizen Grievance Portal"
  ).catch(() => {});
  await tgSetMyDescription(
    "Civitas Lens Citizen Portal. Report civic issues with text, voice, GPS, and photos, track live 5-step progress, and share feedback."
  ).catch(() => {});

  console.log(`Telegram webhook registered at ${webhookUrl}`);
}

main().catch((err) => {
  console.error(
    "Failed to configure Telegram webhook:",
    err instanceof Error ? err.message : String(err)
  );
  process.exit(1);
});
