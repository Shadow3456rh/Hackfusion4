import assert from "node:assert/strict";
import {
  escapeTelegramHtml,
  sanitizeErrorText,
} from "../src/lib/telegram/api";
import {
  formatAuthWelcomeMessage,
  formatMyReportsView,
  formatPhotoUploadSection,
  formatProfileCard,
  formatReportStatusCard,
  formatReviewSummary,
  formatSubmittedReceipt,
  formatWelcomeMessage,
} from "../src/lib/telegram/menus";
import {
  createEmptyDraft,
  markUpdateProcessed,
  withChatLock,
} from "../src/lib/telegram/session";

async function runTests() {
  // 1. HTML escaping
  assert.equal(
    escapeTelegramHtml('<script>alert("a&b")</script>'),
    '&lt;script&gt;alert("a&amp;b")&lt;/script&gt;'
  );

  // 2. Token redaction
  const prevToken = process.env.TELEGRAM_BOT_TOKEN;
  process.env.TELEGRAM_BOT_TOKEN = "123456:TEST_SECRET_TOKEN_VALUE";
  assert.equal(
    sanitizeErrorText("Failed at https://api.telegram.org/bot123456:TEST_SECRET_TOKEN_VALUE/getMe"),
    "Failed at https://api.telegram.org/bot[REDACTED_BOT_TOKEN]/getMe"
  );
  if (prevToken === undefined) delete process.env.TELEGRAM_BOT_TOKEN;
  else process.env.TELEGRAM_BOT_TOKEN = prevToken;

  // 3. Bold UI/UX sections & action prompts
  const authMsg = formatAuthWelcomeMessage("Yash");
  assert.match(authMsg, /<b>🏛️ CIVITAS LENS — CITIZEN PORTAL<\/b>/);
  assert.match(authMsg, /<b>👉 TAP 🔐 LOGIN OR 🆕 SIGN UP/);

  const mainMsg = formatWelcomeMessage({
    userId: "00000000-0000-0000-0000-000000000001",
    fullName: "Yash",
    email: "yash@example.com",
    phone: "9876543210",
    phoneVerified: true,
    role: "citizen",
  });
  assert.match(mainMsg, /<b>🏠 MAIN MENU — WELCOME, YASH!<\/b>/);

  const uploadEmpty = formatPhotoUploadSection(0, 5);
  assert.match(uploadEmpty, /<b>📷 STEP 4B: UPLOAD EVIDENCE PHOTO \(REQUIRED\)<\/b>/);
  assert.match(uploadEmpty, /<b>👉 TAP THE 📎 PAPERCLIP ICON/);

  const uploadTwo = formatPhotoUploadSection(2, 5);
  assert.match(uploadTwo, /<b>2 \/ 5 UPLOADED<\/b>/);

  const draft = createEmptyDraft();
  draft.photos = ["https://example.com/a.jpg"];
  draft.location = { address: "Main Road" };
  draft.reportData = {
    category: "Roads",
    severity: 4,
    durationText: "3 days",
    structuredDescription: "Deep pothole near bus stop.",
  };
  const review = formatReviewSummary(draft);
  assert.match(review, /<b>📋 STEP 5: REVIEW YOUR REPORT<\/b>/);
  assert.match(review, /<b>1 uploaded<\/b>/);

  const receipt = formatSubmittedReceipt({
    trackingRef: "CL-2026-NGP-00099",
    category: "Roads",
    status: "RECEIVED",
    departmentName: "PWD Roads",
  });
  assert.match(receipt, /<b>🎉 REPORT SUBMITTED SUCCESSFULLY!<\/b>/);
  assert.match(receipt, /CL-2026-NGP-00099/);

  const statusCard = formatReportStatusCard({
    trackingRef: "CL-2026-NGP-00099",
    category: "Roads",
    status: "RESOLVED",
    severity: 4,
    structuredDescription: "Pothole repaired.",
    createdAt: new Date("2026-12-30T00:00:00Z"),
    statusUpdates: [
      {
        status: "RESOLVED",
        actor: "OFFICER",
        note: "Fixed",
        createdAt: new Date("2026-12-30T01:00:00Z"),
      },
    ],
  });
  assert.match(statusCard, /CONFIRM FIXED/);
  assert.match(statusCard, /5-Step Progress Tracker:/);

  const myReports = formatMyReportsView({
    reports: [
      {
        trackingRef: "CL-2026-NGP-00099",
        category: "Roads",
        status: "RESOLVED",
        createdAt: new Date("2026-12-30T00:00:00Z"),
      },
    ],
    filter: "all",
    page: 0,
    totalCount: 1,
    pageSize: 5,
  });
  assert.match(myReports.text, /<b>📋 MY SUBMITTED REPORTS \(ALL\)<\/b>/);

  const profile = formatProfileCard(
    {
      userId: "00000000-0000-0000-0000-000000000001",
      fullName: "Yash",
      email: "yash@example.com",
      phone: "9876543210",
      phoneVerified: true,
      role: "citizen",
    },
    { total: 4, active: 2, resolved: 2 }
  );
  assert.match(profile, /\*{6}3210/);
  assert.ok(!profile.includes("9876543210"), "Full phone number must be masked");

  // 4. Update deduplication
  assert.equal(markUpdateProcessed(999_001), false);
  assert.equal(markUpdateProcessed(999_001), true);

  // 5. Per-chat lock ordering
  const order: number[] = [];
  await Promise.all([
    withChatLock(777, async () => {
      order.push(1);
      await new Promise((r) => setTimeout(r, 40));
      order.push(2);
    }),
    withChatLock(777, async () => {
      order.push(3);
      order.push(4);
    }),
  ]);
  assert.deepEqual(order, [1, 2, 3, 4]);

  // 6. Live webhook endpoint checks (optional when running inside Docker)
  const baseUrl = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  const getRes = await fetch(`${baseUrl}/api/telegram/webhook`);
  assert.equal(getRes.status, 200);
  const getJson = (await getRes.json()) as {
    ok: boolean;
    enabled: boolean;
    webhookSecretConfigured: boolean;
    channel: string;
  };
  assert.equal(getJson.ok, true);
  assert.equal(getJson.webhookSecretConfigured, true);
  assert.equal(getJson.channel, "telegram-citizen");

  const spoofRes = await fetch(`${baseUrl}/api/telegram/webhook`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Telegram-Bot-Api-Secret-Token": "wrong-secret",
    },
    body: JSON.stringify({ update_id: 1 }),
  });
  assert.equal(spoofRes.status, 401);

  console.log("ALL TELEGRAM BOT PRODUCTION TESTS PASSED");
}

runTests().catch((err) => {
  console.error("TEST FAILED:", err);
  process.exit(1);
});
