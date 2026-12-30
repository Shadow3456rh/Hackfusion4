import "server-only";
import { prisma } from "@/lib/db/prisma";
import {
  createManualReviewReport,
  extractReportWithMeta,
} from "@/lib/ai/extract";
import { getFollowUp } from "@/lib/ai/followup";
import { detectIndianLanguage } from "@/lib/ai/detectLanguage";
import type { ExtractionResult } from "@/lib/ai/schemas";
import { runGrievancePipeline } from "@/lib/agents/pipeline";
import { getCategories } from "@/lib/catalog/categories";
import { reverseGeocode } from "@/lib/geo/geocode";
import {
  flushLangfuse,
  startGrievanceTrace,
} from "@/lib/observability/langfuse";
import { emitOverviewChange } from "@/lib/realtime/overview-bus";
import {
  ImageValidationError,
  uploadEvidenceImage,
} from "@/lib/storage/supabaseS3";
import { checkRateLimitAsync } from "@/lib/utils/rateLimit";
import { transcribeAudioWithGroq } from "@/lib/voice/groqStt";
import {
  escapeTelegramHtml,
  sanitizeErrorText,
  tgAnswerCallbackQuery,
  tgDeleteMessage,
  tgDownloadFile,
  tgEditMessageText,
  tgSendChatAction,
  tgSendMessage,
  type TelegramMessage,
  type TelegramUpdate,
  type TelegramUser,
} from "./api";
import {
  getLoggedInCitizen,
  isValidEmail,
  loginTelegramCitizen,
  logoutTelegramCitizen,
  setLoggedInCitizen,
  signupTelegramCitizen,
  TelegramAuthError,
  type TelegramCitizenIdentity,
} from "./auth";
import {
  AUTH_MENU_KEYBOARD,
  AUTH_RETRY_KEYBOARD,
  buildCategoryPickerKeyboard,
  buildFeedbackRatingKeyboard,
  buildLocationKeyboard,
  buildPhotoUploadKeyboard,
  buildReportDetailKeyboard,
  buildSubmittedKeyboard,
  CONFIRM_KEYBOARD,
  DIVIDER,
  DURATION_PICKER_KEYBOARD,
  EDIT_FIELDS_KEYBOARD,
  FOLLOWUP_KEYBOARD,
  formatAuthWelcomeMessage,
  formatHelpMessage,
  formatMyReportsView,
  formatPhotoUploadSection,
  formatProfileCard,
  formatReportStatusCard,
  formatReviewSummary,
  formatStepHeader,
  formatSubmittedReceipt,
  formatWelcomeMessage,
  MAIN_MENU_KEYBOARD,
  makeForceReply,
  MENU_LABELS,
  PRIORITY_PICKER_KEYBOARD,
  PROFILE_KEYBOARD,
  SIGNUP_PHONE_KEYBOARD,
  type ReportsFilter,
} from "./menus";
import {
  getTelegramSession,
  markUpdateProcessed,
  resetTelegramSession,
  updateTelegramSession,
  withChatLock,
  type TelegramSession,
} from "./session";

const MAX_PHOTOS = 5;
const MAX_FOLLOWUP_QUESTIONS = 3;
const REPORTS_PAGE_SIZE = 5;

export interface HandleTelegramOptions {
  deferPostCommit?: (task: () => Promise<void>) => void;
}

function mergeFollowUpReport(
  prev: (Partial<ExtractionResult> & { needsManualReview?: boolean }) | null,
  partial: Partial<ExtractionResult> | undefined
): Partial<ExtractionResult> & { needsManualReview?: boolean } {
  const merged: Partial<ExtractionResult> & { needsManualReview?: boolean } = prev
    ? { ...prev }
    : {};
  if (!partial) return merged;
  (Object.keys(partial) as Array<keyof ExtractionResult>).forEach((key) => {
    const val = partial[key];
    if (val !== undefined && val !== null && val !== "") {
      // @ts-expect-error dynamic merge across extraction union keys
      merged[key] = val;
    }
  });
  return merged;
}

function isAuthState(state: TelegramSession["state"]): boolean {
  return state.startsWith("AUTH_");
}

async function promptAuthMenu(chatId: number, firstName?: string): Promise<void> {
  resetTelegramSession(chatId, "IDLE");
  await tgSendMessage(chatId, formatAuthWelcomeMessage(firstName), {
    reply_markup: AUTH_MENU_KEYBOARD,
  });
}

async function startLoginFlow(chatId: number): Promise<void> {
  const session = resetTelegramSession(chatId, "AUTH_LOGIN_EMAIL");
  updateTelegramSession(session);
  await tgSendMessage(
    chatId,
    [
      "<b>🔐 CITIZEN LOGIN — STEP 1 OF 2</b>",
      DIVIDER,
      "<b>👉 ENTER YOUR REGISTERED EMAIL ADDRESS BELOW</b>",
      "<i>(Send /cancel anytime to return.)</i>",
    ].join("\n"),
    { reply_markup: makeForceReply("name@example.com") }
  );
}

async function startSignupFlow(chatId: number): Promise<void> {
  const session = resetTelegramSession(chatId, "AUTH_SIGNUP_NAME");
  updateTelegramSession(session);
  await tgSendMessage(
    chatId,
    [
      "<b>🆕 CITIZEN SIGN UP — STEP 1 OF 4</b>",
      DIVIDER,
      "<b>👉 ENTER YOUR FULL NAME BELOW</b>",
      "<i>(Send /cancel anytime to return.)</i>",
    ].join("\n"),
    { reply_markup: makeForceReply("Your full name") }
  );
}

async function promptForLocation(
  chatId: number,
  session: TelegramSession
): Promise<void> {
  session.state = "AWAITING_LOCATION";
  updateTelegramSession(session);
  const detectedLoc = session.draft.reportData?.locationText?.trim();
  const lines = [
    formatStepHeader(4),
    DIVIDER,
    "<b>📍 STEP 4A: SHARE ISSUE LOCATION</b>",
    "",
    detectedLoc
      ? `<blockquote><b>Detected Location:</b> ${escapeTelegramHtml(detectedLoc)}</blockquote>`
      : "Please provide the exact location so officers can reach the spot quickly.",
    "",
    "<b>👉 TAP 📍 SHARE GPS LOCATION BELOW OR TYPE A LANDMARK</b>",
  ];
  await tgSendMessage(chatId, lines.join("\n"), {
    reply_markup: buildLocationKeyboard(Boolean(detectedLoc)),
  });
}

async function promptForUploadSection(
  chatId: number,
  session: TelegramSession
): Promise<void> {
  session.state = "AWAITING_PHOTO";
  updateTelegramSession(session);
  await tgSendMessage(
    chatId,
    formatPhotoUploadSection(session.draft.photos.length, MAX_PHOTOS),
    { reply_markup: buildPhotoUploadKeyboard(session.draft.photos.length) }
  );
}

async function showReview(
  chatId: number,
  session: TelegramSession
): Promise<void> {
  session.state = "AWAITING_CONFIRM";
  updateTelegramSession(session);
  await tgSendMessage(chatId, formatReviewSummary(session.draft), {
    reply_markup: CONFIRM_KEYBOARD,
  });
}

async function showMyReports(
  chatId: number,
  citizen: TelegramCitizenIdentity,
  filter: ReportsFilter = "all",
  page = 0
): Promise<void> {
  await tgSendChatAction(chatId, "typing");
  const safePage = Math.max(0, page);
  const where =
    filter === "resolved"
      ? { userId: citizen.userId, status: { in: ["RESOLVED", "CLOSED"] } }
      : filter === "active"
        ? {
            userId: citizen.userId,
            status: { notIn: ["RESOLVED", "CLOSED", "REJECTED"] },
          }
        : { userId: citizen.userId };

  const [reports, totalCount] = await Promise.all([
    prisma.report.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: safePage * REPORTS_PAGE_SIZE,
      take: REPORTS_PAGE_SIZE,
      select: {
        trackingRef: true,
        category: true,
        status: true,
        createdAt: true,
      },
    }),
    prisma.report.count({ where }),
  ]);

  const view = formatMyReportsView({
    reports,
    filter,
    page: safePage,
    totalCount,
    pageSize: REPORTS_PAGE_SIZE,
  });

  await tgSendMessage(chatId, view.text, {
    reply_markup: view.reply_markup,
  });
}

async function showProfile(
  chatId: number,
  citizen: TelegramCitizenIdentity
): Promise<void> {
  await tgSendChatAction(chatId, "typing");
  const [total, resolved, rejected] = await Promise.all([
    prisma.report.count({ where: { userId: citizen.userId } }),
    prisma.report.count({
      where: {
        userId: citizen.userId,
        status: { in: ["RESOLVED", "CLOSED"] },
      },
    }),
    prisma.report.count({
      where: { userId: citizen.userId, status: "REJECTED" },
    }),
  ]);
  const active = Math.max(0, total - resolved - rejected);

  await tgSendMessage(
    chatId,
    formatProfileCard(citizen, { total, active, resolved }),
    { reply_markup: PROFILE_KEYBOARD }
  );
}

async function showTrackedReport(
  chatId: number,
  citizen: TelegramCitizenIdentity,
  rawRef: string
): Promise<void> {
  const ref = rawRef.trim().toUpperCase();
  if (!ref || ref.length < 4) {
    await tgSendMessage(
      chatId,
      "<b>⚠️ INVALID TRACKING ID</b>\n\n<b>👉 ENTER A VALID ID (E.G.</b> <code>CL-2026-NGP-00001</code><b>)</b>",
      { reply_markup: MAIN_MENU_KEYBOARD }
    );
    return;
  }

  await tgSendChatAction(chatId, "typing");
  const report = await prisma.report.findFirst({
    where: {
      trackingRef: ref,
      userId: citizen.userId,
    },
    include: {
      department: { select: { department_name: true } },
      statusUpdates: { orderBy: { createdAt: "desc" }, take: 4 },
    },
  });

  if (!report) {
    await tgSendMessage(
      chatId,
      `<b>🔎 REPORT NOT FOUND</b>\n${DIVIDER}\nNo report found with ID <code>${escapeTelegramHtml(ref)}</code> under your account.\n\n<b>👉 TAP 📋 MY REPORTS BELOW TO VIEW ALL YOUR REPORTS</b>`,
      { reply_markup: MAIN_MENU_KEYBOARD }
    );
    return;
  }

  await tgSendMessage(chatId, formatReportStatusCard(report), {
    reply_markup: buildReportDetailKeyboard(report.trackingRef, report.status),
  });
}

async function startNewReport(chatId: number): Promise<void> {
  resetTelegramSession(chatId, "AWAITING_ISSUE");
  await tgSendMessage(
    chatId,
    [
      formatStepHeader(1),
      DIVIDER,
      "<b>📝 STEP 1: DESCRIBE YOUR ISSUE</b>",
      "",
      "<blockquote><b>Languages Supported:</b> Marathi, Hindi, English &amp; code-mixed\n<b>Example:</b> <i>\"Large pothole near Main Bus Stand causing waterlogging since 3 days\"</i></blockquote>",
      "",
      "<b>👉 TYPE YOUR COMPLAINT OR HOLD 🎙️ TO SEND A VOICE NOTE</b>",
      "<i>(Send /cancel anytime to return to the menu.)</i>",
    ].join("\n"),
    { reply_markup: makeForceReply("Describe the civic issue or send voice…") }
  );
}

async function handleIssueText(
  chatId: number,
  session: TelegramSession,
  rawText: string
): Promise<void> {
  const text = rawText.trim();
  if (!text) return;

  session.draft.originalTexts = [text];
  session.draft.messages = [{ role: "citizen", text }];
  updateTelegramSession(session);

  await tgSendChatAction(chatId, "typing");
  const statusMsg = await tgSendMessage(
    chatId,
    `${formatStepHeader(2)}\n${DIVIDER}\n<b>🤖 ANALYZING YOUR REPORT…</b>\n<i>Detecting category, priority, location &amp; urgency…</i>`
  );

  const trace = startGrievanceTrace("telegram-intake-pending", {
    name: "telegram-intake-pipeline",
    input: { transcriptLength: text.length, channel: "telegram" },
  });

  let extracted: Partial<ExtractionResult> & { needsManualReview?: boolean };
  let modelName: string | null = null;
  try {
    const res = await extractReportWithMeta(text, null, trace);
    extracted = res.data;
    modelName = res.meta.model;
  } catch (err) {
    console.warn(
      "[Telegram] Extraction failed, using manual review fallback:",
      sanitizeErrorText(err)
    );
    extracted = {
      ...createManualReviewReport(text),
      needsManualReview: true,
    };
  } finally {
    void flushLangfuse();
  }

  session.draft.traceId = trace.traceId;
  session.draft.extractionModel = modelName;
  session.draft.reportData = extracted;
  updateTelegramSession(session);

  await tgEditMessageText(
    chatId,
    statusMsg.message_id,
    [
      formatStepHeader(2),
      DIVIDER,
      "<b>✅ STEP 2: AI ANALYSIS COMPLETE</b>",
      `<blockquote><b>Category:</b> ${escapeTelegramHtml(extracted.category || "Uncategorized")}\n<b>Priority:</b> ${extracted.severity ?? 3}/5\n<b>Location:</b> ${extracted.locationText ? escapeTelegramHtml(extracted.locationText) : "<i>Will confirm next</i>"}</blockquote>`,
    ].join("\n")
  );

  const words = text.split(/\s+/).filter(Boolean);
  const hasCategory =
    Boolean(extracted.category) &&
    extracted.category !== "Uncategorized" &&
    (extracted.confidence ?? 0) >= 0.78;
  const hasExplicitLocation = Boolean(extracted.locationText?.trim());
  const hasDetailedContext =
    words.length >= 6 &&
    Boolean(extracted.structuredDescription?.trim()) &&
    Boolean(
      extracted.subcategory ||
        extracted.durationText?.trim() ||
        extracted.urgencyReason?.trim()
    );
  const hasAnyMissingFields = (extracted.missingFields?.length ?? 0) > 0;

  if (
    hasCategory &&
    hasDetailedContext &&
    !hasAnyMissingFields &&
    hasExplicitLocation
  ) {
    await promptForLocation(chatId, session);
    return;
  }

  try {
    const followUp = await getFollowUp(
      extracted,
      [{ role: "citizen", text }],
      0
    );
    const merged = mergeFollowUpReport(extracted, followUp.updatedReport);
    session.draft.reportData = merged;

    if (!followUp.isComplete && followUp.question) {
      session.draft.questionsAsked = 1;
      session.draft.messages.push({
        role: "assistant",
        text: followUp.question,
      });
      session.state = "AWAITING_FOLLOWUP";
      updateTelegramSession(session);
      await tgSendMessage(
        chatId,
        [
          formatStepHeader(3),
          DIVIDER,
          "<b>💬 STEP 3: QUICK DETAIL NEEDED</b>",
          "",
          `<blockquote>${escapeTelegramHtml(followUp.question)}</blockquote>`,
          "",
          "<b>👉 REPLY BY TEXT OR VOICE (OR TAP ⏭️ SKIP BELOW)</b>",
        ].join("\n"),
        { reply_markup: FOLLOWUP_KEYBOARD }
      );
      return;
    }
  } catch {
    // Fall through to deterministic prompt if crucial info missing
  }

  if (
    !hasCategory ||
    !hasExplicitLocation ||
    words.length < 5 ||
    hasAnyMissingFields
  ) {
    const q = !hasExplicitLocation
      ? "Could you describe the exact problem and which street or landmark it is near?"
      : "Could you share a bit more detail about what happened and how urgent or long-standing it is?";
    session.draft.questionsAsked = 1;
    session.draft.messages.push({ role: "assistant", text: q });
    session.state = "AWAITING_FOLLOWUP";
    updateTelegramSession(session);
    await tgSendMessage(
      chatId,
      [
        formatStepHeader(3),
        DIVIDER,
        "<b>💬 STEP 3: QUICK DETAIL NEEDED</b>",
        "",
        `<blockquote>${escapeTelegramHtml(q)}</blockquote>`,
        "",
        "<b>👉 REPLY BY TEXT OR VOICE (OR TAP ⏭️ SKIP BELOW)</b>",
      ].join("\n"),
      { reply_markup: FOLLOWUP_KEYBOARD }
    );
    return;
  }

  await promptForLocation(chatId, session);
}

async function handleFollowUpText(
  chatId: number,
  session: TelegramSession,
  rawText: string
): Promise<void> {
  const answer = rawText.trim();
  if (!answer || !session.draft.reportData) {
    await promptForLocation(chatId, session);
    return;
  }

  session.draft.originalTexts.push(answer);
  session.draft.messages.push({ role: "citizen", text: answer });
  updateTelegramSession(session);

  await tgSendChatAction(chatId, "typing");

  try {
    const followUp = await getFollowUp(
      session.draft.reportData,
      session.draft.messages,
      session.draft.questionsAsked
    );
    session.draft.reportData = mergeFollowUpReport(
      session.draft.reportData,
      followUp.updatedReport
    );
    const nextCount = session.draft.questionsAsked + 1;
    session.draft.questionsAsked = nextCount;

    if (
      !followUp.isComplete &&
      followUp.question &&
      nextCount <= MAX_FOLLOWUP_QUESTIONS
    ) {
      session.draft.messages.push({
        role: "assistant",
        text: followUp.question,
      });
      updateTelegramSession(session);
      await tgSendMessage(
        chatId,
        [
          formatStepHeader(3),
          DIVIDER,
          `<b>💬 STEP 3: FOLLOW-UP (${nextCount}/${MAX_FOLLOWUP_QUESTIONS})</b>`,
          "",
          `<blockquote>${escapeTelegramHtml(followUp.question)}</blockquote>`,
          "",
          "<b>👉 REPLY BY TEXT OR VOICE (OR TAP ⏭️ SKIP BELOW)</b>",
        ].join("\n"),
        { reply_markup: FOLLOWUP_KEYBOARD }
      );
      return;
    }
  } catch {
    // Proceed smoothly to location step on transient AI failure
  }

  await promptForLocation(chatId, session);
}

async function handlePhotoUpload(
  chatId: number,
  citizen: TelegramCitizenIdentity,
  session: TelegramSession,
  fileId: string,
  declaredMime: string
): Promise<void> {
  if (session.draft.photos.length >= MAX_PHOTOS) {
    await tgSendMessage(
      chatId,
      `<b>⚠️ UPLOAD LIMIT REACHED (${MAX_PHOTOS}/${MAX_PHOTOS})</b>\n\n<b>👉 TAP ✅ DONE — REVIEW REPORT BELOW TO CONTINUE</b>`,
      { reply_markup: buildPhotoUploadKeyboard(session.draft.photos.length) }
    );
    return;
  }

  await tgSendChatAction(chatId, "upload_photo");
  const statusMsg = await tgSendMessage(
    chatId,
    "<b>⏳ VERIFYING &amp; UPLOADING PHOTO…</b>\n<i>Stripping EXIF/GPS metadata &amp; checking authenticity…</i>"
  );

  try {
    const downloaded = await tgDownloadFile(fileId);
    const uploaded = await uploadEvidenceImage({
      buffer: downloaded.buffer,
      declaredMimeType: declaredMime || downloaded.mimeType || "image/jpeg",
      userId: citizen.userId,
    });
    session.draft.photos.push(uploaded.url);
    updateTelegramSession(session);

    await tgEditMessageText(
      chatId,
      statusMsg.message_id,
      `<b>✅ PHOTO ${session.draft.photos.length} OF ${MAX_PHOTOS} UPLOADED &amp; VERIFIED!</b>\n<i>Metadata stripped &amp; securely saved.</i>`
    );
    await promptForUploadSection(chatId, session);
  } catch (err) {
    if (err instanceof ImageValidationError) {
      await tgEditMessageText(
        chatId,
        statusMsg.message_id,
        `<b>⚠️ PHOTO REJECTED:</b> ${escapeTelegramHtml(err.message)}\n\n<b>👉 PLEASE SEND A CLEAR, REAL CAMERA PHOTOGRAPH</b>`
      );
      await promptForUploadSection(chatId, session);
      return;
    }
    console.warn("[Telegram] Photo upload failed:", sanitizeErrorText(err));
    await tgEditMessageText(
      chatId,
      statusMsg.message_id,
      "<b>⚠️ UPLOAD FAILED</b>\n\n<b>👉 PLEASE TRY ATTACHING THE PHOTO AGAIN</b>"
    );
    await promptForUploadSection(chatId, session);
  }
}

async function handleConfirmSubmit(
  chatId: number,
  citizen: TelegramCitizenIdentity,
  session: TelegramSession,
  options?: HandleTelegramOptions
): Promise<void> {
  if (session.isSubmitting) {
    await tgSendMessage(chatId, "<b>⏳ YOUR REPORT IS ALREADY BEING SUBMITTED…</b>");
    return;
  }
  if (!session.draft.reportData) {
    await startNewReport(chatId);
    return;
  }
  if (session.draft.photos.length === 0) {
    await tgSendMessage(
      chatId,
      "<b>⚠️ PHOTO EVIDENCE REQUIRED</b>\n\n<b>👉 ATTACH AT LEAST 1 PHOTO BELOW BEFORE SUBMITTING</b>"
    );
    await promptForUploadSection(chatId, session);
    return;
  }

  session.isSubmitting = true;
  updateTelegramSession(session);
  await tgSendChatAction(chatId, "typing");
  const statusMsg = await tgSendMessage(
    chatId,
    `${formatStepHeader(6)}\n${DIVIDER}\n<b>⏳ SUBMITTING YOUR REPORT TO CIVITAS LENS…</b>`
  );

  try {
    const rd = session.draft.reportData;
    const combinedOriginal =
      session.draft.originalTexts.join("\n").trim() ||
      rd.structuredDescription ||
      "Civic issue report";
    const detectedLang =
      rd.language || detectIndianLanguage(combinedOriginal).code || "en";

    const result = await runGrievancePipeline({
      transcript: combinedOriginal,
      originalLanguage: detectedLang,
      gpsCoords:
        session.draft.location?.lat != null &&
        session.draft.location?.lng != null
          ? {
              lat: session.draft.location.lat,
              lng: session.draft.location.lng,
            }
          : null,
      locationText:
        rd.locationText || session.draft.location?.address || null,
      address: session.draft.location?.address ?? null,
      photoUrls: session.draft.photos,
      customFields: {},
      idempotencyKey: session.draft.idempotencyKey,
      traceId: session.draft.traceId,
      citizenIdentity: {
        name: citizen.fullName,
        email: citizen.email,
        phone: citizen.phone,
      },
      userId: citizen.userId,
      deferPostCommit: true,
      preExtracted: {
        language: detectedLang,
        categoryId: rd.categoryId ?? null,
        category: rd.category || "Uncategorized",
        subcategory: rd.subcategory ?? null,
        confidence: rd.confidence,
        model: session.draft.extractionModel,
        translatedText: rd.structuredDescription ?? null,
        summary: rd.citizenVoiceSummary || rd.structuredDescription || null,
        structuredDescription: rd.structuredDescription || combinedOriginal,
        structuredDescriptionHi: rd.structuredDescriptionHi ?? null,
        structuredDescriptionMr: rd.structuredDescriptionMr ?? null,
        citizenVoiceSummary: rd.citizenVoiceSummary || combinedOriginal,
        locationText:
          rd.locationText || session.draft.location?.address || null,
        durationText: rd.durationText ?? null,
        severity: rd.severity ?? 3,
        urgencyReason: rd.urgencyReason ?? null,
        sentiment: rd.sentiment ?? null,
        emotionTags: rd.emotionTags ?? [],
        emotionIntensity: rd.emotionIntensity ?? "medium",
        abusiveLanguage: Boolean(rd.abusiveLanguage),
        escalationFlag: Boolean(rd.escalationFlag),
        toneRewriteNote: rd.toneRewriteNote ?? null,
        safetyRisk: Boolean(rd.safetyRisk),
        needsManualReview: Boolean(rd.needsManualReview),
      },
    });

    emitOverviewChange("REPORT_CREATED", result.id);

    const postCommit = async () => {
      try {
        await result.runPostCommitTasks();
        if (!result.idempotentReplay) {
          emitOverviewChange("REPORT_UPDATED", result.id);
        }
      } catch (err) {
        console.warn("[Telegram] Post-commit task warning:", sanitizeErrorText(err));
      }
    };

    if (options?.deferPostCommit) {
      options.deferPostCommit(postCommit);
    } else {
      void postCommit();
    }

    const receipt = formatSubmittedReceipt({
      trackingRef: result.trackingRef,
      category: result.intake.category,
      status: result.decision.targetStatus,
      departmentName:
        (result.action.report as { department?: { department_name?: string | null } })
          ?.department?.department_name ?? null,
      slaDueAt: result.decision.slaDueAt,
    });

    resetTelegramSession(chatId, "IDLE");

    await tgEditMessageText(chatId, statusMsg.message_id, receipt, {
      reply_markup: buildSubmittedKeyboard(result.trackingRef),
    });
    await tgSendMessage(
      chatId,
      "<b>👉 CHOOSE YOUR NEXT ACTION FROM THE MENU BELOW</b>",
      { reply_markup: MAIN_MENU_KEYBOARD }
    );
  } catch (err) {
    session.isSubmitting = false;
    updateTelegramSession(session);
    console.error("[Telegram] Report submission error:", sanitizeErrorText(err));
    await tgEditMessageText(
      chatId,
      statusMsg.message_id,
      "<b>⚠️ SUBMISSION FAILED</b>\n\nYour details are safely preserved.\n\n<b>👉 TAP ✅ CONFIRM &amp; SUBMIT REPORT TO RETRY</b>",
      { reply_markup: CONFIRM_KEYBOARD }
    );
  }
}

async function handleVoiceNote(
  chatId: number,
  session: TelegramSession,
  fileId: string,
  mimeType?: string
): Promise<void> {
  if (
    session.state !== "AWAITING_ISSUE" &&
    session.state !== "AWAITING_FOLLOWUP"
  ) {
    await tgSendMessage(
      chatId,
      "<b>👉 TAP 📝 SUBMIT REPORT FIRST TO DESCRIBE AN ISSUE BY VOICE</b>",
      { reply_markup: MAIN_MENU_KEYBOARD }
    );
    return;
  }

  await tgSendChatAction(chatId, "typing");
  const statusMsg = await tgSendMessage(
    chatId,
    "<b>🎙️ TRANSCRIBING YOUR VOICE NOTE…</b>"
  );

  try {
    const downloaded = await tgDownloadFile(fileId);
    const audioMime = mimeType || downloaded.mimeType || "audio/ogg";
    const ext = downloaded.filePath.split(".").pop() || "ogg";
    const blob = new Blob([new Uint8Array(downloaded.buffer)], {
      type: audioMime,
    });
    const stt = await transcribeAudioWithGroq({
      audio: blob,
      filename: `telegram_voice.${ext}`,
    });
    const text = stt.text?.trim();
    if (!text) {
      await tgEditMessageText(
        chatId,
        statusMsg.message_id,
        "<b>⚠️ NO CLEAR SPEECH DETECTED</b>\n\n<b>👉 PLEASE SEND ANOTHER VOICE NOTE OR TYPE YOUR MESSAGE</b>"
      );
      return;
    }

    await tgEditMessageText(
      chatId,
      statusMsg.message_id,
      `<b>🎙️ TRANSCRIPT HEARD:</b>\n<blockquote>${escapeTelegramHtml(text)}</blockquote>`
    );

    if (session.state === "AWAITING_ISSUE") {
      await handleIssueText(chatId, session, text);
    } else {
      await handleFollowUpText(chatId, session, text);
    }
  } catch (err) {
    console.warn("[Telegram] Voice transcription failed:", sanitizeErrorText(err));
    await tgEditMessageText(
      chatId,
      statusMsg.message_id,
      "<b>⚠️ VOICE TRANSCRIPTION UNAVAILABLE</b>\n\n<b>👉 PLEASE TYPE YOUR MESSAGE INSTEAD</b>"
    );
  }
}

async function handleAuthMessage(
  msg: TelegramMessage,
  from: TelegramUser,
  session: TelegramSession,
  text: string
): Promise<void> {
  const chatId = msg.chat.id;

  if (text.startsWith("/start") || text === "/cancel" || text === MENU_LABELS.CANCEL) {
    await promptAuthMenu(chatId, from.first_name);
    return;
  }

  if (text === "/help" || text === MENU_LABELS.HELP) {
    await tgSendMessage(chatId, formatHelpMessage(false), {
      reply_markup: AUTH_MENU_KEYBOARD,
    });
    return;
  }

  if (text === "/login" || text === MENU_LABELS.LOGIN) {
    await startLoginFlow(chatId);
    return;
  }

  if (text === "/signup" || text === MENU_LABELS.SIGNUP) {
    await startSignupFlow(chatId);
    return;
  }

  switch (session.state) {
    case "AUTH_LOGIN_EMAIL": {
      if (!isValidEmail(text)) {
        await tgSendMessage(
          chatId,
          "<b>⚠️ INVALID EMAIL FORMAT</b>\n\n<b>👉 ENTER A VALID EMAIL ADDRESS</b>",
          { reply_markup: makeForceReply("name@example.com") }
        );
        return;
      }
      session.authDraft.email = text.toLowerCase();
      session.state = "AUTH_LOGIN_PASSWORD";
      updateTelegramSession(session);
      await tgSendMessage(
        chatId,
        [
          "<b>🔐 CITIZEN LOGIN — STEP 2 OF 2</b>",
          DIVIDER,
          `<b>Email:</b> ${escapeTelegramHtml(text.toLowerCase())}`,
          "",
          "<b>👉 ENTER YOUR PASSWORD BELOW</b>",
          "<i>(Auto-deleted immediately for your privacy.)</i>",
        ].join("\n"),
        { reply_markup: makeForceReply("Enter your password…") }
      );
      return;
    }

    case "AUTH_LOGIN_PASSWORD": {
      void tgDeleteMessage(chatId, msg.message_id);
      const email = session.authDraft.email || "";
      session.authDraft = {};
      await tgSendChatAction(chatId, "typing");
      const statusMsg = await tgSendMessage(
        chatId,
        "<b>⏳ VERIFYING YOUR CREDENTIALS…</b>"
      );
      try {
        const citizen = await loginTelegramCitizen(email, text);
        setLoggedInCitizen(chatId, citizen);
        resetTelegramSession(chatId, "IDLE");
        await tgEditMessageText(
          chatId,
          statusMsg.message_id,
          "<b>✅ SIGNED IN SUCCESSFULLY!</b>"
        );
        await tgSendMessage(chatId, formatWelcomeMessage(citizen), {
          reply_markup: MAIN_MENU_KEYBOARD,
        });
      } catch (err) {
        resetTelegramSession(chatId, "IDLE");
        const message =
          err instanceof TelegramAuthError
            ? err.message
            : "Login failed. Please try again.";
        await tgEditMessageText(
          chatId,
          statusMsg.message_id,
          `<b>⚠️ LOGIN FAILED</b>\n${escapeTelegramHtml(message)}\n\n<b>👉 TAP BELOW TO TRY AGAIN</b>`,
          { reply_markup: AUTH_RETRY_KEYBOARD }
        );
      }
      return;
    }

    case "AUTH_SIGNUP_NAME": {
      if (text.length < 2) {
        await tgSendMessage(
          chatId,
          "<b>⚠️ NAME TOO SHORT</b>\n\n<b>👉 ENTER YOUR FULL NAME (AT LEAST 2 CHARACTERS)</b>",
          { reply_markup: makeForceReply("Your full name") }
        );
        return;
      }
      session.authDraft.fullName = text.slice(0, 120);
      session.state = "AUTH_SIGNUP_EMAIL";
      updateTelegramSession(session);
      await tgSendMessage(
        chatId,
        `<b>🆕 CITIZEN SIGN UP — STEP 2 OF 4</b>\n${DIVIDER}\n<b>👉 ENTER YOUR EMAIL ADDRESS BELOW</b>`,
        { reply_markup: makeForceReply("name@example.com") }
      );
      return;
    }

    case "AUTH_SIGNUP_EMAIL": {
      if (!isValidEmail(text)) {
        await tgSendMessage(
          chatId,
          "<b>⚠️ INVALID EMAIL FORMAT</b>\n\n<b>👉 ENTER A VALID EMAIL ADDRESS</b>",
          { reply_markup: makeForceReply("name@example.com") }
        );
        return;
      }
      session.authDraft.email = text.toLowerCase();
      session.state = "AUTH_SIGNUP_PASSWORD";
      updateTelegramSession(session);
      await tgSendMessage(
        chatId,
        [
          "<b>🆕 CITIZEN SIGN UP — STEP 3 OF 4</b>",
          DIVIDER,
          "<b>👉 CREATE A PASSWORD (MINIMUM 8 CHARACTERS)</b>",
          "<i>(Auto-deleted immediately for your privacy.)</i>",
        ].join("\n"),
        { reply_markup: makeForceReply("Minimum 8 characters…") }
      );
      return;
    }

    case "AUTH_SIGNUP_PASSWORD": {
      void tgDeleteMessage(chatId, msg.message_id);
      if (text.length < 8) {
        await tgSendMessage(
          chatId,
          "<b>⚠️ PASSWORD TOO SHORT</b>\n\n<b>👉 ENTER AT LEAST 8 CHARACTERS</b>",
          { reply_markup: makeForceReply("Minimum 8 characters…") }
        );
        return;
      }
      session.authDraft.password = text;
      session.state = "AUTH_SIGNUP_PHONE";
      updateTelegramSession(session);
      await tgSendMessage(
        chatId,
        [
          "<b>🆕 CITIZEN SIGN UP — STEP 4 OF 4 (OPTIONAL)</b>",
          DIVIDER,
          "<b>👉 TAP 📱 SHARE PHONE NUMBER, TYPE IT, OR TAP ⏭️ SKIP PHONE</b>",
        ].join("\n"),
        { reply_markup: SIGNUP_PHONE_KEYBOARD }
      );
      return;
    }

    case "AUTH_SIGNUP_PHONE": {
      let phone: string | null = null;
      if (msg.contact?.phone_number) {
        phone = msg.contact.phone_number;
      } else if (text !== MENU_LABELS.SKIP_PHONE && text.length >= 7) {
        phone = text.slice(0, 20);
      }

      const { fullName = "", email = "", password = "" } = session.authDraft;
      session.authDraft = {};
      await tgSendChatAction(chatId, "typing");
      const statusMsg = await tgSendMessage(
        chatId,
        "<b>⏳ CREATING YOUR CITIZEN ACCOUNT…</b>"
      );

      try {
        const citizen = await signupTelegramCitizen({
          fullName,
          email,
          password,
          phone,
          telegramUserId: from.id,
          chatId,
        });
        setLoggedInCitizen(chatId, citizen);
        resetTelegramSession(chatId, "IDLE");
        await tgEditMessageText(
          chatId,
          statusMsg.message_id,
          "<b>🎉 ACCOUNT CREATED SUCCESSFULLY!</b>"
        );
        await tgSendMessage(chatId, formatWelcomeMessage(citizen), {
          reply_markup: MAIN_MENU_KEYBOARD,
        });
      } catch (err) {
        resetTelegramSession(chatId, "IDLE");
        const message =
          err instanceof TelegramAuthError
            ? err.message
            : "Could not create account. Please try again.";
        await tgEditMessageText(
          chatId,
          statusMsg.message_id,
          `<b>⚠️ SIGN UP FAILED</b>\n${escapeTelegramHtml(message)}\n\n<b>👉 TAP BELOW TO TRY AGAIN</b>`,
          { reply_markup: AUTH_RETRY_KEYBOARD }
        );
      }
      return;
    }

    default: {
      await promptAuthMenu(chatId, from.first_name);
    }
  }
}

async function handleAuthenticatedMessage(
  msg: TelegramMessage,
  citizen: TelegramCitizenIdentity,
  options?: HandleTelegramOptions
): Promise<void> {
  const chatId = msg.chat.id;
  const session = getTelegramSession(chatId);
  const text = (msg.text || msg.caption || "").trim();

  if (text.startsWith("/start")) {
    resetTelegramSession(chatId, "IDLE");
    await tgSendMessage(chatId, formatWelcomeMessage(citizen), {
      reply_markup: MAIN_MENU_KEYBOARD,
    });
    return;
  }

  if (text === "/logout" || text === MENU_LABELS.LOGOUT) {
    logoutTelegramCitizen(chatId);
    resetTelegramSession(chatId, "IDLE");
    await tgSendMessage(
      chatId,
      `<b>🚪 LOGGED OUT SUCCESSFULLY</b>\n${DIVIDER}\n<b>👉 TAP 🔐 LOGIN OR 🆕 SIGN UP ANYTIME TO CONTINUE</b>`,
      { reply_markup: AUTH_MENU_KEYBOARD }
    );
    return;
  }

  if (text === "/cancel" || text === MENU_LABELS.CANCEL) {
    resetTelegramSession(chatId, "IDLE");
    await tgSendMessage(
      chatId,
      "<b>❌ CANCELLED</b>\n\n<b>👉 RETURNING TO THE MAIN MENU</b>",
      { reply_markup: MAIN_MENU_KEYBOARD }
    );
    return;
  }

  if (text === "/help" || text === MENU_LABELS.HELP) {
    await tgSendMessage(chatId, formatHelpMessage(true), {
      reply_markup: MAIN_MENU_KEYBOARD,
    });
    return;
  }

  if (text === "/report" || text === MENU_LABELS.SUBMIT) {
    await startNewReport(chatId);
    return;
  }

  if (
    text === "/recent" ||
    text === "/myreports" ||
    text === MENU_LABELS.MY_REPORTS
  ) {
    await showMyReports(chatId, citizen, "all", 0);
    return;
  }

  if (text === "/profile" || text === MENU_LABELS.PROFILE) {
    await showProfile(chatId, citizen);
    return;
  }

  if (text.startsWith("/track") || text === MENU_LABELS.TRACK) {
    const arg = text.startsWith("/track")
      ? text.replace(/^\/track\s*/i, "").trim()
      : "";
    if (arg) {
      resetTelegramSession(chatId, "IDLE");
      await showTrackedReport(chatId, citizen, arg);
      return;
    }
    session.state = "AWAITING_TRACK_REF";
    updateTelegramSession(session);
    await tgSendMessage(
      chatId,
      `<b>🔍 TRACK A REPORT</b>\n${DIVIDER}\n<b>👉 ENTER YOUR TRACKING ID (E.G.</b> <code>CL-2026-NGP-00001</code><b>)</b>`,
      { reply_markup: makeForceReply("CL-2026-NGP-00001") }
    );
    return;
  }

  if (msg.voice) {
    await handleVoiceNote(chatId, session, msg.voice.file_id, msg.voice.mime_type);
    return;
  }
  if (msg.audio) {
    await handleVoiceNote(chatId, session, msg.audio.file_id, msg.audio.mime_type);
    return;
  }

  switch (session.state) {
    case "AWAITING_TRACK_REF": {
      session.state = "IDLE";
      updateTelegramSession(session);
      await showTrackedReport(chatId, citizen, text);
      return;
    }

    case "AWAITING_ISSUE": {
      if (!text) {
        await tgSendMessage(
          chatId,
          "<b>👉 PLEASE TYPE YOUR COMPLAINT OR SEND A VOICE NOTE FIRST</b>"
        );
        return;
      }
      await handleIssueText(chatId, session, text);
      return;
    }

    case "AWAITING_FOLLOWUP": {
      if (!text) {
        await tgSendMessage(
          chatId,
          "<b>👉 REPLY BY TEXT/VOICE OR TAP ⏭️ SKIP TO LOCATION &amp; UPLOAD</b>",
          { reply_markup: FOLLOWUP_KEYBOARD }
        );
        return;
      }
      await handleFollowUpText(chatId, session, text);
      return;
    }

    case "AWAITING_LOCATION": {
      if (msg.location) {
        await tgSendChatAction(chatId, "typing");
        const { latitude: lat, longitude: lng } = msg.location;
        const address =
          (await reverseGeocode(lat, lng).catch(() => null)) ||
          `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
        session.draft.location = { lat, lng, address };
        if (session.draft.reportData) {
          session.draft.reportData.locationText = address;
        }
        await tgSendMessage(
          chatId,
          `<b>✅ LOCATION SAVED:</b> ${escapeTelegramHtml(address)}`,
          { reply_markup: MAIN_MENU_KEYBOARD }
        );
        if (session.draft.photos.length > 0) {
          await showReview(chatId, session);
        } else {
          await promptForUploadSection(chatId, session);
        }
        return;
      }
      if (text === MENU_LABELS.USE_DETECTED_LOCATION) {
        const detected = session.draft.reportData?.locationText?.trim();
        if (detected) {
          session.draft.location = {
            ...(session.draft.location || {}),
            address: detected,
          };
          if (session.draft.photos.length > 0) {
            await showReview(chatId, session);
          } else {
            await promptForUploadSection(chatId, session);
          }
          return;
        }
      }
      if (text) {
        session.draft.location = {
          ...(session.draft.location || {}),
          address: text,
        };
        if (session.draft.reportData) {
          session.draft.reportData.locationText = text;
        }
        await tgSendMessage(
          chatId,
          `<b>✅ LOCATION SAVED:</b> ${escapeTelegramHtml(text)}`,
          { reply_markup: MAIN_MENU_KEYBOARD }
        );
        if (session.draft.photos.length > 0) {
          await showReview(chatId, session);
        } else {
          await promptForUploadSection(chatId, session);
        }
        return;
      }
      await promptForLocation(chatId, session);
      return;
    }

    case "AWAITING_PHOTO": {
      if (msg.photo && msg.photo.length > 0) {
        const largest = msg.photo[msg.photo.length - 1];
        await handlePhotoUpload(
          chatId,
          citizen,
          session,
          largest.file_id,
          "image/jpeg"
        );
        return;
      }
      if (
        msg.document &&
        msg.document.mime_type &&
        msg.document.mime_type.startsWith("image/")
      ) {
        await handlePhotoUpload(
          chatId,
          citizen,
          session,
          msg.document.file_id,
          msg.document.mime_type
        );
        return;
      }
      await tgSendMessage(
        chatId,
        "<b>📷 IMAGE REQUIRED</b>\n\n<b>👉 TAP THE 📎 PAPERCLIP ICON BELOW TO UPLOAD A PHOTO OR IMAGE FILE</b>",
        { reply_markup: buildPhotoUploadKeyboard(session.draft.photos.length) }
      );
      return;
    }

    case "AWAITING_EDIT_DESCRIPTION": {
      if (!text || !session.draft.reportData) {
        await tgSendMessage(
          chatId,
          "<b>✏️ EDIT DESCRIPTION</b>\n\n<b>👉 TYPE YOUR UPDATED ISSUE SUMMARY BELOW</b>",
          { reply_markup: makeForceReply("Updated issue description…") }
        );
        return;
      }
      session.draft.reportData.structuredDescription = text;
      session.draft.originalTexts.push(text);
      await tgSendMessage(chatId, "<b>✅ DESCRIPTION UPDATED!</b>", {
        reply_markup: MAIN_MENU_KEYBOARD,
      });
      await showReview(chatId, session);
      return;
    }

    case "AWAITING_EDIT_DURATION": {
      if (!text || !session.draft.reportData) {
        await tgSendMessage(
          chatId,
          "<b>⏱️ EDIT DURATION</b>\n\n<b>👉 TAP A PRESET BUTTON OR TYPE A CUSTOM DURATION</b>",
          { reply_markup: DURATION_PICKER_KEYBOARD }
        );
        return;
      }
      session.draft.reportData.durationText = text.slice(0, 80);
      await tgSendMessage(
        chatId,
        `<b>✅ DURATION UPDATED:</b> ${escapeTelegramHtml(text)}`,
        { reply_markup: MAIN_MENU_KEYBOARD }
      );
      await showReview(chatId, session);
      return;
    }

    case "AWAITING_FEEDBACK_NOTE": {
      const target = session.feedbackTarget;
      session.feedbackTarget = undefined;
      session.state = "IDLE";
      updateTelegramSession(session);

      if (!target || !text) {
        await tgSendMessage(chatId, "<b>Feedback skipped.</b>", {
          reply_markup: MAIN_MENU_KEYBOARD,
        });
        return;
      }

      const report = await prisma.report.findFirst({
        where: { trackingRef: target.trackingRef, userId: citizen.userId },
      });
      if (!report) {
        await tgSendMessage(
          chatId,
          "<b>⚠️ REPORT NOT FOUND UNDER YOUR ACCOUNT</b>",
          { reply_markup: MAIN_MENU_KEYBOARD }
        );
        return;
      }

      if (target.mode === "reopen") {
        await prisma.report.update({
          where: { id: report.id },
          data: { status: "REOPENED" },
        });
        await prisma.statusUpdate.create({
          data: {
            reportId: report.id,
            status: "REOPENED",
            actor: "CITIZEN",
            note: `Reopened via Telegram: ${text.slice(0, 400)}`,
          },
        });
        emitOverviewChange("REPORT_UPDATED", report.id);
        await tgSendMessage(
          chatId,
          `<b>🔁 REPORT REOPENED:</b> <code>${escapeTelegramHtml(target.trackingRef)}</code>`,
          { reply_markup: MAIN_MENU_KEYBOARD }
        );
      } else {
        await prisma.statusUpdate.create({
          data: {
            reportId: report.id,
            status: report.status,
            actor: "CITIZEN",
            note: target.rating
              ? `Citizen Feedback (${target.rating}/5 ⭐): ${text.slice(0, 400)}`
              : `Citizen Feedback: ${text.slice(0, 400)}`,
          },
        });
        emitOverviewChange("REPORT_UPDATED", report.id);
        await tgSendMessage(
          chatId,
          `<b>✅ THANK YOU! FEEDBACK SAVED FOR <code>${escapeTelegramHtml(target.trackingRef)}</code></b>`,
          { reply_markup: MAIN_MENU_KEYBOARD }
        );
      }
      await showTrackedReport(chatId, citizen, target.trackingRef);
      return;
    }

    case "AWAITING_CONFIRM": {
      await showReview(chatId, session);
      return;
    }

    case "IDLE":
    default: {
      if (/^CL-\d{4}-[A-Z0-9]+-\d+/i.test(text)) {
        await showTrackedReport(chatId, citizen, text);
        return;
      }
      await tgSendMessage(
        chatId,
        "<b>👉 CHOOSE AN OPTION FROM THE MENU BELOW</b>",
        { reply_markup: MAIN_MENU_KEYBOARD }
      );
    }
  }
}

async function handleCallback(
  update: TelegramUpdate,
  from: TelegramUser,
  citizen: TelegramCitizenIdentity | null,
  options?: HandleTelegramOptions
): Promise<void> {
  const cb = update.callback_query;
  if (!cb?.message) return;
  const chatId = cb.message.chat.id;
  const data = cb.data || "";
  const session = getTelegramSession(chatId);

  if (data === "cb:login") {
    await tgAnswerCallbackQuery(cb.id, "Opening login…");
    await startLoginFlow(chatId);
    return;
  }
  if (data === "cb:signup") {
    await tgAnswerCallbackQuery(cb.id, "Opening sign up…");
    await startSignupFlow(chatId);
    return;
  }
  if (data === "cb:cancel") {
    await tgAnswerCallbackQuery(cb.id, "Cancelled");
    if (!citizen) {
      await promptAuthMenu(chatId, from.first_name);
    } else {
      resetTelegramSession(chatId, "IDLE");
      await tgSendMessage(
        chatId,
        "<b>❌ CANCELLED</b>\n\n<b>👉 RETURNING TO THE MAIN MENU</b>",
        { reply_markup: MAIN_MENU_KEYBOARD }
      );
    }
    return;
  }

  if (!citizen) {
    await tgAnswerCallbackQuery(cb.id, "Please log in first");
    await promptAuthMenu(chatId, from.first_name);
    return;
  }

  if (data === "cb:logout") {
    await tgAnswerCallbackQuery(cb.id, "Logged out");
    logoutTelegramCitizen(chatId);
    resetTelegramSession(chatId, "IDLE");
    await tgSendMessage(
      chatId,
      `<b>🚪 LOGGED OUT SUCCESSFULLY</b>\n${DIVIDER}\n<b>👉 TAP 🔐 LOGIN OR 🆕 SIGN UP ANYTIME TO CONTINUE</b>`,
      { reply_markup: AUTH_MENU_KEYBOARD }
    );
    return;
  }

  if (data === "cb:new_report") {
    await tgAnswerCallbackQuery(cb.id, "Starting new report…");
    await startNewReport(chatId);
    return;
  }

  if (data === "cb:recent") {
    await tgAnswerCallbackQuery(cb.id, "Loading reports…");
    await showMyReports(chatId, citizen, "all", 0);
    return;
  }

  if (data.startsWith("cb:myreports:")) {
    const parts = data.split(":");
    const rawFilter = parts[2];
    const filter: ReportsFilter =
      rawFilter === "active" || rawFilter === "resolved" ? rawFilter : "all";
    const page = Number.parseInt(parts[3] || "0", 10) || 0;
    await tgAnswerCallbackQuery(cb.id, `Showing ${filter} reports`);
    await showMyReports(chatId, citizen, filter, page);
    return;
  }

  if (data.startsWith("cb:track:")) {
    const ref = data.slice("cb:track:".length);
    await tgAnswerCallbackQuery(cb.id, "Loading latest status…");
    await showTrackedReport(chatId, citizen, ref);
    return;
  }

  if (data.startsWith("cb:fb_start:")) {
    const ref = data.slice("cb:fb_start:".length);
    await tgAnswerCallbackQuery(cb.id, "Rate or add feedback");
    await tgSendMessage(
      chatId,
      `<b>💬 SHARE YOUR FEEDBACK — <code>${escapeTelegramHtml(ref)}</code></b>\n${DIVIDER}\n<b>👉 TAP A STAR RATING OR WRITE A NOTE BELOW</b>`,
      { reply_markup: buildFeedbackRatingKeyboard(ref) }
    );
    return;
  }

  if (data.startsWith("cb:fb_rate:")) {
    const [, , ref, rating] = data.split(":");
    const report = await prisma.report.findFirst({
      where: { trackingRef: ref, userId: citizen.userId },
    });
    if (!report) {
      await tgAnswerCallbackQuery(cb.id, "Report not found");
      return;
    }
    await prisma.statusUpdate.create({
      data: {
        reportId: report.id,
        status: report.status,
        actor: "CITIZEN",
        note: `Citizen Feedback (${rating}/5 ⭐)`,
      },
    });
    emitOverviewChange("REPORT_UPDATED", report.id);
    await tgAnswerCallbackQuery(cb.id, `Rated ${rating}/5 — thank you!`);
    session.feedbackTarget = { trackingRef: ref, mode: "feedback", rating };
    session.state = "AWAITING_FEEDBACK_NOTE";
    updateTelegramSession(session);
    await tgSendMessage(
      chatId,
      `<b>🙏 THANK YOU FOR RATING ${rating}/5 ⭐!</b>\n\n<b>👉 TYPE AN OPTIONAL COMMENT BELOW (OR SEND /cancel TO SKIP)</b>`,
      { reply_markup: makeForceReply("Optional comment for the officer…") }
    );
    return;
  }

  if (data.startsWith("cb:fb_note:")) {
    const ref = data.slice("cb:fb_note:".length);
    await tgAnswerCallbackQuery(cb.id, "Type your feedback");
    session.feedbackTarget = { trackingRef: ref, mode: "feedback" };
    session.state = "AWAITING_FEEDBACK_NOTE";
    updateTelegramSession(session);
    await tgSendMessage(
      chatId,
      `<b>✍️ FEEDBACK NOTE — <code>${escapeTelegramHtml(ref)}</code></b>\n${DIVIDER}\n<b>👉 TYPE YOUR COMMENT BELOW (OR /cancel TO SKIP)</b>`,
      { reply_markup: makeForceReply("Write your feedback…") }
    );
    return;
  }

  if (data.startsWith("cb:confirm_fix:")) {
    const ref = data.slice("cb:confirm_fix:".length);
    const report = await prisma.report.findFirst({
      where: { trackingRef: ref, userId: citizen.userId },
    });
    if (!report) {
      await tgAnswerCallbackQuery(cb.id, "Report not found");
      return;
    }
    if (report.status !== "RESOLVED") {
      await tgAnswerCallbackQuery(cb.id, "Report is not in Resolved state");
      return;
    }
    await prisma.report.update({
      where: { id: report.id },
      data: { status: "CLOSED" },
    });
    await prisma.statusUpdate.create({
      data: {
        reportId: report.id,
        status: "CLOSED",
        actor: "CITIZEN",
        note: "Citizen confirmed issue is fixed via Telegram.",
      },
    });
    emitOverviewChange("REPORT_UPDATED", report.id);
    await tgAnswerCallbackQuery(cb.id, "Confirmed fixed! Thank you.");
    await showTrackedReport(chatId, citizen, ref);
    return;
  }

  if (data.startsWith("cb:reopen_start:")) {
    const ref = data.slice("cb:reopen_start:".length);
    await tgAnswerCallbackQuery(cb.id, "Please share why");
    session.feedbackTarget = { trackingRef: ref, mode: "reopen" };
    session.state = "AWAITING_FEEDBACK_NOTE";
    updateTelegramSession(session);
    await tgSendMessage(
      chatId,
      `<b>🔁 REOPEN ISSUE — <code>${escapeTelegramHtml(ref)}</code></b>\n${DIVIDER}\n<b>👉 DESCRIBE WHAT IS STILL UNRESOLVED (OR /cancel TO ABORT)</b>`,
      { reply_markup: makeForceReply("Describe why the issue isn't fixed…") }
    );
    return;
  }

  if (data === "cb:skip_followup" || data === "cb:edit_location") {
    await tgAnswerCallbackQuery(cb.id, "Opening location step");
    if (!session.draft.reportData) {
      await startNewReport(chatId);
      return;
    }
    await promptForLocation(chatId, session);
    return;
  }

  if (data === "cb:edit_menu") {
    await tgAnswerCallbackQuery(cb.id, "Select a field to edit");
    if (!session.draft.reportData) {
      await startNewReport(chatId);
      return;
    }
    await tgSendMessage(
      chatId,
      `<b>✏️ EDIT REPORT FIELDS &amp; UPLOAD</b>\n${DIVIDER}\n<b>👉 CHOOSE A SECTION TO UPDATE BELOW</b>`,
      { reply_markup: EDIT_FIELDS_KEYBOARD }
    );
    return;
  }

  if (data === "cb:back_review") {
    await tgAnswerCallbackQuery(cb.id, "Back to review");
    if (!session.draft.reportData) {
      await startNewReport(chatId);
      return;
    }
    await showReview(chatId, session);
    return;
  }

  if (data === "cb:edit_category") {
    await tgAnswerCallbackQuery(cb.id, "Loading categories…");
    if (!session.draft.reportData) {
      await startNewReport(chatId);
      return;
    }
    const cats = await getCategories().catch(() => []);
    const distinct = Array.from(
      new Set(cats.map((c) => c.category).filter(Boolean))
    ).slice(0, 16);
    session.draft.categoryChoices = distinct;
    updateTelegramSession(session);
    await tgSendMessage(
      chatId,
      `<b>📂 SELECT CATEGORY</b>\n${DIVIDER}\n<b>👉 TAP A CATEGORY BELOW</b>`,
      { reply_markup: buildCategoryPickerKeyboard(distinct) }
    );
    return;
  }

  if (data.startsWith("cb:set_cat:")) {
    const idx = Number.parseInt(data.slice("cb:set_cat:".length), 10);
    const chosen = session.draft.categoryChoices?.[idx];
    if (chosen && session.draft.reportData) {
      session.draft.reportData.category = chosen;
      session.draft.reportData.subcategory = null;
      await tgAnswerCallbackQuery(cb.id, `Category: ${chosen}`);
      await showReview(chatId, session);
    } else {
      await tgAnswerCallbackQuery(cb.id, "Please open Categories again");
    }
    return;
  }

  if (data === "cb:edit_priority") {
    await tgAnswerCallbackQuery(cb.id, "Choose priority");
    await tgSendMessage(
      chatId,
      `<b>🚨 SELECT PRIORITY LEVEL</b>\n${DIVIDER}\n<b>👉 TAP A PRIORITY BELOW</b>`,
      { reply_markup: PRIORITY_PICKER_KEYBOARD }
    );
    return;
  }

  if (data.startsWith("cb:set_prio:")) {
    const sev = Number.parseInt(data.slice("cb:set_prio:".length), 10);
    if (session.draft.reportData && sev >= 2 && sev <= 5) {
      session.draft.reportData.severity = sev;
      await tgAnswerCallbackQuery(cb.id, `Priority set to ${sev}/5`);
      await showReview(chatId, session);
    }
    return;
  }

  if (data === "cb:edit_duration") {
    await tgAnswerCallbackQuery(cb.id, "Choose or type duration");
    session.state = "AWAITING_EDIT_DURATION";
    updateTelegramSession(session);
    await tgSendMessage(
      chatId,
      `<b>⏱️ ISSUE DURATION</b>\n${DIVIDER}\n<b>👉 TAP A PRESET BELOW OR TYPE A CUSTOM DURATION</b>`,
      { reply_markup: DURATION_PICKER_KEYBOARD }
    );
    return;
  }

  if (data.startsWith("cb:set_dur:")) {
    const dur = data.slice("cb:set_dur:".length);
    if (session.draft.reportData && dur) {
      session.draft.reportData.durationText = dur;
      await tgAnswerCallbackQuery(cb.id, `Duration: ${dur}`);
      await showReview(chatId, session);
    }
    return;
  }

  if (data === "cb:edit_desc") {
    await tgAnswerCallbackQuery(cb.id, "Type new description");
    if (!session.draft.reportData) {
      await startNewReport(chatId);
      return;
    }
    session.state = "AWAITING_EDIT_DESCRIPTION";
    updateTelegramSession(session);
    await tgSendMessage(
      chatId,
      `<b>✏️ EDIT DESCRIPTION</b>\n${DIVIDER}\n<b>👉 TYPE THE UPDATED SUMMARY BELOW (OR /cancel)</b>`,
      { reply_markup: makeForceReply("Updated description…") }
    );
    return;
  }

  if (data === "cb:add_photos") {
    await tgAnswerCallbackQuery(cb.id, "Opening Upload Section");
    if (!session.draft.reportData) {
      await startNewReport(chatId);
      return;
    }
    await promptForUploadSection(chatId, session);
    return;
  }

  if (data === "cb:remove_last_photo") {
    if (session.draft.photos.length > 0) {
      session.draft.photos.pop();
      updateTelegramSession(session);
      await tgAnswerCallbackQuery(cb.id, "🗑️ Removed last photo");
    } else {
      await tgAnswerCallbackQuery(cb.id, "No photos to remove");
    }
    await promptForUploadSection(chatId, session);
    return;
  }

  if (data === "cb:photos_done") {
    if (!session.draft.reportData) {
      await tgAnswerCallbackQuery(cb.id, "Start a new report first");
      await startNewReport(chatId);
      return;
    }
    if (session.draft.photos.length === 0) {
      await tgAnswerCallbackQuery(cb.id, "Upload at least 1 photo first");
      await promptForUploadSection(chatId, session);
      return;
    }
    await tgAnswerCallbackQuery(cb.id, "Opening Review");
    await showReview(chatId, session);
    return;
  }

  if (data === "cb:confirm_submit") {
    await tgAnswerCallbackQuery(cb.id, "Submitting report…");
    await handleConfirmSubmit(chatId, citizen, session, options);
  }
}

export async function handleTelegramUpdate(
  update: TelegramUpdate,
  options?: HandleTelegramOptions
): Promise<void> {
  if (markUpdateProcessed(update.update_id)) {
    return;
  }

  const msg = update.message;
  const cb = update.callback_query;
  const from = msg?.from || cb?.from;
  const chat = msg?.chat || cb?.message?.chat;

  if (!from || !chat || from.is_bot) return;
  if (chat.type !== "private") return;

  await withChatLock(chat.id, async () => {
    const citizen = getLoggedInCitizen(chat.id);
    try {
      const rl = await checkRateLimitAsync(`tg:${from.id}`, 40, 60_000);
      if (!rl.allowed) {
        await tgSendMessage(
          chat.id,
          "<b>⏳ SLOW DOWN</b>\n\nPlease wait a few seconds before sending another message."
        ).catch(() => {});
        return;
      }

      if (cb) {
        await handleCallback(update, from, citizen, options);
        return;
      }

      if (msg) {
        const session = getTelegramSession(chat.id);
        const text = (msg.text || msg.caption || "").trim();

        if (!citizen) {
          if (
            isAuthState(session.state) ||
            text.startsWith("/start") ||
            text === "/login" ||
            text === MENU_LABELS.LOGIN ||
            text === "/signup" ||
            text === MENU_LABELS.SIGNUP ||
            text === "/help" ||
            text === MENU_LABELS.HELP ||
            text === "/cancel" ||
            text === MENU_LABELS.CANCEL
          ) {
            await handleAuthMessage(msg, from, session, text);
          } else {
            await promptAuthMenu(chat.id, from.first_name);
          }
          return;
        }

        await handleAuthenticatedMessage(msg, citizen, options);
      }
    } catch (err) {
      console.error("[Telegram] Update error:", sanitizeErrorText(err));
      await tgSendMessage(
        chat.id,
        "<b>⚠️ TEMPORARY ERROR</b>\n\nSomething went wrong while processing your request.\n\n<b>👉 PLEASE TRY AGAIN OR TAP A MENU BUTTON BELOW</b>",
        {
          reply_markup: citizen ? MAIN_MENU_KEYBOARD : AUTH_MENU_KEYBOARD,
        }
      ).catch(() => {});
    }
  });
}
