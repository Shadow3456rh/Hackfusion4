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
import { extractOfficerInfoRequest } from "../src/components/ui/OfficerInfoRequestCard";
import {
  detectAiGeneratedImageMetadata,
  verifyImageAuthenticity,
} from "../src/lib/storage/aiImageDetector";
import { ImageValidationError, uploadEvidenceImage } from "../src/lib/storage/supabaseS3";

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
  assert.ok(rendered.html.includes("Live Case Progress"));
  assert.ok(rendered.html.includes("What happens next?"));
  assert.ok(rendered.html.includes("&#10003;"));
  assert.ok(rendered.html.includes("<!DOCTYPE html>"));
  assert.ok(rendered.html.includes('name="viewport"'));
  assert.ok(rendered.html.includes("@media only screen and (max-width: 520px)"));
  assert.ok(rendered.html.includes("Step 4 of 5"));
  assert.ok(rendered.html.includes('class="cl-cta"'));
  assert.ok(rendered.text.includes("[✓] Submitted"));
  assert.ok(rendered.text.includes("[●] In Progress (Current)"));
  assert.ok(rendered.text.includes("[ ] Resolved"));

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

  // 9. extractOfficerInfoRequest excludes progress/completion updates & [Evidence: ...] links
  const completionOnly = extractOfficerInfoRequest({
    id: "rep-1",
    status: "UNDER_REVIEW",
    statusUpdates: [
      {
        id: "u1",
        status: "UNDER_REVIEW",
        actor: "HUMAN_OFFICER",
        note: "Pothole repaired and leveled. [Evidence: https://cdn.example.com/after.jpg]",
        createdAt: "2026-12-30T05:00:00.000Z",
      },
    ],
    auditLogs: [
      {
        id: "a1",
        actor: "HUMAN_OFFICER",
        action: "OFFICER_COMPLETION_SUBMITTED",
        reasoning: "Completed repair",
        timestamp: "2026-12-30T05:00:00.000Z",
      },
    ],
  });
  assert.equal(completionOnly, null, "Completion updates with photos must not render as info requests");

  const genuineRequest = extractOfficerInfoRequest({
    id: "rep-2",
    status: "UNDER_REVIEW",
    statusUpdates: [
      {
        id: "u2",
        status: "UNDER_REVIEW",
        actor: "HUMAN_OFFICER",
        note: "Additional info requested by officer: Please share exact house number. [Evidence: https://cdn.example.com/leak.jpg]",
        createdAt: "2026-12-30T05:05:00.000Z",
      },
    ],
    auditLogs: [],
  });
  assert.ok(genuineRequest, "Genuine officer info request should still be extracted");
  assert.equal(genuineRequest.question, "Please share exact house number.");
  assert.ok(!genuineRequest.question.includes("[Evidence:"), "Evidence tags must be stripped from info request text");

  // 10. AI-generated image metadata detection & upload rejection
  const realPng = Buffer.from(TINY_PNG_BASE64, "base64");
  assert.equal(detectAiGeneratedImageMetadata(realPng).isAiGenerated, false);

  // Build valid PNG with a Stable Diffusion tEXt `parameters` chunk inserted before IEND
  const buildPngWithTextChunk = (keyword: string, text: string): Buffer => {
    const iendOffset = realPng.length - 12; // 4 len + 4 "IEND" + 4 CRC
    const data = Buffer.from(`${keyword}\0${text}`, "latin1");
    const typeBuf = Buffer.from("tEXt", "ascii");
    const lenBuf = Buffer.alloc(4);
    lenBuf.writeUInt32BE(data.length, 0);
    const crcBuf = Buffer.alloc(4, 0);
    return Buffer.concat([realPng.subarray(0, iendOffset), lenBuf, typeBuf, data, crcBuf, realPng.subarray(iendOffset)]);
  };

  const sdPng = buildPngWithTextChunk(
    "parameters",
    "a broken road pothole\nNegative prompt: blurry\nSteps: 28, Sampler: Euler a, CFG scale: 7, Seed: 12345"
  );
  const sdCheck = detectAiGeneratedImageMetadata(sdPng);
  assert.equal(sdCheck.isAiGenerated, true);
  assert.equal(sdCheck.detectedSource, "Stable Diffusion");

  let rejectedAiUpload = false;
  try {
    await uploadEvidenceImage({
      buffer: sdPng,
      declaredMimeType: "image/png",
      userId: "ai-test",
      env: { RUST_CORE_ENABLED: "false" },
    });
  } catch (err) {
    assert.ok(err instanceof ImageValidationError);
    assert.ok(err.message.includes("AI-generated image detected"));
    assert.ok(err.message.includes("re-upload"));
    rejectedAiUpload = true;
  }
  assert.equal(rejectedAiUpload, true, "AI-generated PNG must be rejected on upload");

  const buildJpegWithApp1 = (text: string): Buffer => {
    const payload = Buffer.from(text, "utf8");
    const len = Buffer.alloc(2);
    len.writeUInt16BE(payload.length + 2, 0);
    return Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe1]), len, payload, Buffer.from([0xff, 0xd9])]);
  };

  assert.equal(
    detectAiGeneratedImageMetadata(buildJpegWithApp1("Exif\0\0Apple iPhone 15 Pro")).isAiGenerated,
    false
  );
  for (const marker of [
    "http://cv.iptc.org/newscodes/digitalsourcetype/trainedAlgorithmicMedia",
    "Adobe Firefly Image 3",
    "Made with Google AI",
    "Midjourney v6",
    "c2pa.ai_generative_training",
    "Vecteezy",
    "Shutterstock",
  ]) {
    const res = detectAiGeneratedImageMetadata(buildJpegWithApp1(marker));
    assert.equal(res.isAiGenerated, true, `Expected AI/stock marker to be detected: ${marker}`);
  }

  // 11. 3-Layer Vision Authenticity Gate catches stripped-metadata AI & stock/watermarked photos
  const strippedAiRes = await verifyImageAuthenticity({
    buffer: realPng,
    mimeType: "image/png",
    visionCallerOverride: async () => ({
      verdict: "AI_GENERATED",
      isAuthenticRealPhoto: false,
      aiProbability: 0.92,
      stockOrWatermarkDetected: false,
      detectedArtifacts: ["overly smooth synthetic asphalt texture"],
      userReason: "Image shows synthetic AI rendering artifacts.",
    }),
  });
  assert.equal(strippedAiRes.allowed, false);
  assert.equal(strippedAiRes.layer, "VISION");
  assert.ok(strippedAiRes.userMessage.includes("AI-generated"));

  const strippedStockRes = await verifyImageAuthenticity({
    buffer: realPng,
    mimeType: "image/png",
    visionCallerOverride: async () => ({
      verdict: "STOCK_OR_WATERMARKED",
      isAuthenticRealPhoto: false,
      aiProbability: 0.15,
      stockOrWatermarkDetected: true,
      detectedArtifacts: ["repeating Vecteezy watermark overlay"],
      userReason: "Stock agency watermark detected across image.",
    }),
  });
  assert.equal(strippedStockRes.allowed, false);
  assert.equal(strippedStockRes.category, "STOCK_OR_WATERMARKED");
  assert.ok(strippedStockRes.userMessage.includes("Stock or watermarked"));

  const realPhotoRes = await verifyImageAuthenticity({
    buffer: realPng,
    mimeType: "image/png",
    visionCallerOverride: async () => ({
      verdict: "REAL_PHOTO",
      isAuthenticRealPhoto: true,
      aiProbability: 0.05,
      stockOrWatermarkDetected: false,
      detectedArtifacts: [],
      userReason: "Natural mobile camera photograph.",
    }),
  });
  assert.equal(realPhotoRes.allowed, true);

  let rejectedByVisionUpload = false;
  try {
    await uploadEvidenceImage({
      buffer: realPng,
      declaredMimeType: "image/png",
      userId: "vision-test",
      env: { RUST_CORE_ENABLED: "false" },
      visionAuthOverride: async () => ({
        verdict: "STOCK_OR_WATERMARKED",
        isAuthenticRealPhoto: false,
        aiProbability: 0.3,
        stockOrWatermarkDetected: true,
        syntheticLightingOrTexture: false,
        detectedArtifacts: ["Vecteezy watermark"],
        userReason: "Watermarked stock photo.",
      }),
    });
  } catch (err) {
    assert.ok(err instanceof ImageValidationError);
    assert.ok(err.message.includes("re-upload"));
    rejectedByVisionUpload = true;
  }
  assert.equal(rejectedByVisionUpload, true, "uploadEvidenceImage must reject Vision-flagged fake/stock photos");

  // Strict threshold: syntheticLightingOrTexture + no camera EXIF + aiProbability >= 0.35 rejects
  const syntheticRes = await verifyImageAuthenticity({
    buffer: realPng,
    mimeType: "image/png",
    visionCallerOverride: async () => ({
      verdict: "REAL_PHOTO",
      isAuthenticRealPhoto: true,
      aiProbability: 0.38,
      stockOrWatermarkDetected: false,
      syntheticLightingOrTexture: true,
      detectedArtifacts: ["hyper-smooth asphalt texture"],
      userReason: "Texture appears overly smooth.",
    }),
  });
  assert.equal(syntheticRes.allowed, false);
  assert.ok(syntheticRes.userMessage.includes("re-upload"));

  // Fail-closed in strict mode when vision check errors/throws
  const failClosedRes = await verifyImageAuthenticity({
    buffer: realPng,
    mimeType: "image/png",
    env: { GEMINI_API_KEY: "dummy-test-key", AI_IMAGE_STRICT_MODE: "true" },
    visionCallerOverride: async () => {
      throw new Error("Simulated JSON parse failure");
    },
  });
  assert.equal(failClosedRes.allowed, false);
  assert.equal(failClosedRes.layer, "VISION_ERROR");
  assert.ok(failClosedRes.userMessage.includes("re-upload"));

  console.log("ALL IMAGE ANALYSIS & GMAIL SMTP TESTS PASSED");
}

runTests().catch((err) => {
  console.error("Test failed:", err);
  process.exit(1);
});
