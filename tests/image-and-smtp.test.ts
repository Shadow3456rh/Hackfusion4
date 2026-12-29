import assert from "node:assert/strict";
import { writeFileSync, unlinkSync, mkdirSync } from "node:fs";
import path from "node:path";
import {
  analyzeComplaintImages,
  IMAGE_ANALYSIS_UNVERIFIED_LABEL,
  loadImagePart,
  parseStoredImageAnalysis,
} from "../src/lib/ai/image-analysis";
import {
  buildCitizenStatusEmailContent,
  buildOfficerEmailContent,
  isDeliverableCitizenEmail,
  resolveSmtpConfig,
  sendGmailNotificationEmail,
  settleEmailWithTimeout,
} from "../src/lib/notifications/smtp";
import { serializeReportForOfficer } from "../src/lib/privacy/identity";

const TINY_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";

async function runTests() {
  console.log("Running Image Analysis & Gmail SMTP tests...");

  // 1. Local image loading + path traversal rejection
  const uploadsDir = path.resolve(process.cwd(), "public", "uploads");
  mkdirSync(uploadsDir, { recursive: true });
  const testFile = path.join(uploadsDir, "__img_verify_test__.png");
  writeFileSync(testFile, Buffer.from(TINY_PNG_BASE64, "base64"));

  try {
    const loaded = await loadImagePart("/uploads/__img_verify_test__.png", 0);
    assert.ok(loaded, "Expected local uploaded PNG to load");
    assert.equal(loaded.mimeType, "image/png");

    const escaped = await loadImagePart("/uploads/../../package.json", 0);
    assert.equal(escaped, null, "Path traversal outside public/uploads must be blocked");
  } finally {
    unlinkSync(testFile);
  }

  // 2. Gemini image verification with Zod retry on malformed first output
  let attemptCount = 0;
  const analysis = await analyzeComplaintImages({
    photoUrls: ["https://mock-cdn.supabase.co/storage/v1/object/public/grievance-uploads/test.png"],
    complaintText: "Broken water pipe flooding Ward 4 street",
    category: "Water Supply",
    locationText: "Ward 4",
    loadedPartsOverride: [
      {
        index: 0,
        url: "https://mock-cdn.supabase.co/storage/v1/object/public/grievance-uploads/test.png",
        mimeType: "image/png",
        base64: TINY_PNG_BASE64,
      },
    ],
    visionCallerOverride: async () => {
      attemptCount += 1;
      if (attemptCount === 1) {
        // First response invalid -> triggers 1 retry cleanly
        return { invalidSchema: true };
      }
      return {
        overallMatch: "MATCH",
        confidence: 0.91,
        adminDescription: "Photo shows water pooling around a cracked roadside supply pipe.",
        verificationSummary: "Visual damage aligns with a broken water pipeline complaint.",
        mismatchReasons: [],
        images: [
          {
            index: 0,
            description: "Cracked roadside water pipe with standing puddle.",
            matchesComplaint: true,
            confidence: 0.91,
            visibleObjects: ["pipe", "water puddle", "road"],
            concernNote: null,
          },
        ],
      };
    },
  });

  assert.equal(attemptCount, 2, "Expected 1 retry on initial Zod failure");
  assert.ok(analysis);
  assert.equal(analysis.overallMatch, "MATCH");
  assert.equal(analysis.label, IMAGE_ANALYSIS_UNVERIFIED_LABEL);
  assert.equal(analysis.images.length, 1);
  assert.equal(analysis.images[0].matchesComplaint, true);

  // 3. Parse + identity scrubbing for hidden reports
  const rawStored = JSON.stringify({
    ...analysis,
    adminDescription: "Photo uploaded by Asha Deshmukh (asha@gmail.com) at Ward 4.",
  });
  const scrubbed = serializeReportForOfficer({
    id: "r1",
    trackingRef: "CL-2026-9999",
    originalText: "Complaint",
    structuredDescription: "Complaint",
    identityHidden: true,
    imageAnalysis: rawStored,
    citizenIdentity: {
      name: "Asha Deshmukh",
      email: "asha@gmail.com",
      phone: "9876543210",
    },
  });
  const parsedScrubbed = parseStoredImageAnalysis(scrubbed.imageAnalysis);
  assert.ok(parsedScrubbed);
  assert.ok(!parsedScrubbed.adminDescription.includes("Asha Deshmukh"));
  assert.ok(!parsedScrubbed.adminDescription.includes("asha@gmail.com"));

  // 4. Deliverable email guard blocks synthetic/test domains and accepts real emails
  assert.equal(isDeliverableCitizenEmail("asha.deshmukh@example.com"), false);
  assert.equal(isDeliverableCitizenEmail("ramesh.patil@example.test"), false);
  assert.equal(isDeliverableCitizenEmail("protected-citizen+cl-1@mock.civitas.local"), false);
  assert.equal(isDeliverableCitizenEmail("citizen.user@gmail.com"), true);

  // 5. SMTP config defaults to Gmail & strips spaces from App Password
  const smtpCfg = resolveSmtpConfig({
    SMTP_USER: "notifications@civitas-demo.in",
    SMTP_PASS: "abcd efgh ijkl mnop",
  });
  assert.equal(smtpCfg.enabled, true);
  assert.equal(smtpCfg.host, "smtp.gmail.com");
  assert.equal(smtpCfg.port, 465);
  assert.equal(smtpCfg.secure, true);
  assert.equal(smtpCfg.pass, "abcdefghijklmnop");
  assert.equal(
    smtpCfg.from,
    "Civitas Lens <notifications@civitas-demo.in>"
  );

  // 6. Email rendering & mock SMTP transport dispatch
  const rendered = buildCitizenStatusEmailContent(
    {
      to: "citizen@gmail.com",
      trackingRef: "CL-2026-0042",
      status: "IN_PROGRESS",
      category: "Roads",
      departmentName: "Public Works Department",
      note: "Repair crew dispatched to inspect pothole.",
      identityHidden: false,
    },
    "http://localhost:3000"
  );
  assert.ok(rendered.subject.includes("CL-2026-0042"));
  assert.ok(rendered.html.includes("Public Works Department"));
  assert.ok(rendered.text.includes("http://localhost:3000/my-reports?ref=CL-2026-0042"));

  const sentMails: Array<{ to: string; subject: string; from: string }> = [];
  const smtpRes = await sendGmailNotificationEmail(
    {
      to: "citizen@gmail.com",
      trackingRef: "CL-2026-0042",
      status: "IN_PROGRESS",
      category: "Roads",
      note: "Repair crew dispatched.",
      transporterOverride: {
        sendMail: async (mail) => {
          sentMails.push({ to: mail.to, subject: mail.subject, from: mail.from });
          return { messageId: "<mock-msg-1@gmail.com>" };
        },
      },
    },
    {
      SMTP_USER: "notifications@civitas-demo.in",
      SMTP_PASS: "abcdefghijklmnop",
    }
  );
  assert.equal(smtpRes.sent, true);
  assert.equal(sentMails.length, 1);
  assert.equal(sentMails[0].to, "citizen@gmail.com");
  assert.ok(sentMails[0].from.includes("notifications@civitas-demo.in"));

  // Synthetic email is cleanly skipped without calling sendMail
  const skippedRes = await sendGmailNotificationEmail(
    {
      to: "user@example.test",
      trackingRef: "CL-2026-0043",
      status: "RECEIVED",
      category: "Water Supply",
      transporterOverride: {
        sendMail: async () => {
          throw new Error("Should not send to synthetic domain");
        },
      },
    },
    {
      SMTP_USER: "notifications@civitas-demo.in",
      SMTP_PASS: "abcdefghijklmnop",
    }
  );
  assert.equal(skippedRes.sent, false);
  assert.ok(skippedRes.skippedReason);

  // 7. Officer email rendering & dispatch (links to /officer, omits citizen PII)
  const officerRendered = buildOfficerEmailContent(
    {
      trackingRef: "CL-2026-0099",
      status: "ACKNOWLEDGED",
      category: "Water Supply",
      departmentName: "Public Health Department",
      subjectPrefix: "Policy Reassignment (CL-2026-0099)",
      note: "Policy V3 reassigned this grievance to Public Health Department.",
    },
    "http://localhost:3000"
  );
  assert.equal(officerRendered.subject, "[Civitas Lens] Policy Reassignment (CL-2026-0099)");
  assert.ok(officerRendered.html.includes("Officer Dispatch"));
  assert.ok(officerRendered.text.includes("http://localhost:3000/officer?ref=CL-2026-0099"));
  assert.ok(!officerRendered.text.includes("asha@gmail.com"));
  assert.ok(!officerRendered.text.includes("9876543210"));

  const officerSent: Array<{ to: string; subject: string; text: string }> = [];
  const officerSmtpRes = await sendGmailNotificationEmail(
    {
      to: "officer.real@gmail.com",
      trackingRef: "CL-2026-0099",
      status: "ACKNOWLEDGED",
      category: "Water Supply",
      recipientRole: "officer",
      subjectPrefix: "New Assignment (CL-2026-0099)",
      note: "Assigned for field inspection.",
      transporterOverride: {
        sendMail: async (mail) => {
          officerSent.push({ to: mail.to, subject: mail.subject, text: mail.text });
          return { messageId: "<mock-officer-msg-1@gmail.com>" };
        },
      },
    },
    {
      SMTP_USER: "notifications@civitas-demo.in",
      SMTP_PASS: "abcdefghijklmnop",
    }
  );
  assert.equal(officerSmtpRes.sent, true);
  assert.equal(officerSent.length, 1);
  assert.equal(officerSent[0].to, "officer.real@gmail.com");
  assert.equal(officerSent[0].subject, "[Civitas Lens] New Assignment (CL-2026-0099)");

  const officerSkipped = await sendGmailNotificationEmail(
    {
      to: "demo.officer@civitaslens.local",
      trackingRef: "CL-2026-0099",
      status: "ACKNOWLEDGED",
      category: "Water Supply",
      recipientRole: "officer",
      transporterOverride: {
        sendMail: async () => {
          throw new Error("Should not send to .local officer domain");
        },
      },
    },
    {
      SMTP_USER: "notifications@civitas-demo.in",
      SMTP_PASS: "abcdefghijklmnop",
    }
  );
  assert.equal(officerSkipped.sent, false);
  assert.ok(officerSkipped.skippedReason);

  // 8. settleEmailWithTimeout resolves fast tasks and bounds slow tasks cleanly
  const fastResult = await settleEmailWithTimeout(Promise.resolve("sent-ok"), 200);
  assert.equal(fastResult, "sent-ok");

  const slowResult = await settleEmailWithTimeout(
    new Promise<string>((resolve) => setTimeout(() => resolve("too-late"), 300)),
    40
  );
  assert.equal(slowResult, null);

  console.log("ALL IMAGE ANALYSIS & GMAIL SMTP TESTS PASSED");
}

runTests().catch((err) => {
  console.error("Test failed:", err);
  process.exit(1);
});
