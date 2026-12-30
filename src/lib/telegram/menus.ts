import "server-only";
import {
  escapeTelegramHtml,
  type ForceReplyMarkup,
  type InlineKeyboardMarkup,
  type ReplyKeyboardMarkup,
} from "./api";
import type { TelegramCitizenIdentity } from "./auth";
import type { TelegramDraft } from "./session";

export const DIVIDER = "━━━━━━━━━━━━━━━━━━━━";

export const MENU_LABELS = {
  LOGIN: "🔐 Login",
  SIGNUP: "🆕 Sign Up",
  SUBMIT: "📝 Submit Report",
  TRACK: "🔍 Track Report",
  MY_REPORTS: "📋 My Reports",
  PROFILE: "👤 My Profile",
  HELP: "❓ Help",
  LOGOUT: "🚪 Logout",
  CANCEL: "❌ Cancel",
  SKIP_PHONE: "⏭️ Skip Phone",
  USE_DETECTED_LOCATION: "⏭️ Use Detected Location",
} as const;

export const AUTH_MENU_KEYBOARD: ReplyKeyboardMarkup = {
  keyboard: [
    [{ text: MENU_LABELS.LOGIN }, { text: MENU_LABELS.SIGNUP }],
    [{ text: MENU_LABELS.HELP }],
  ],
  resize_keyboard: true,
  is_persistent: true,
  input_field_placeholder: "Tap 🔐 Login or 🆕 Sign Up below…",
};

export const MAIN_MENU_KEYBOARD: ReplyKeyboardMarkup = {
  keyboard: [
    [{ text: MENU_LABELS.SUBMIT }, { text: MENU_LABELS.TRACK }],
    [{ text: MENU_LABELS.MY_REPORTS }, { text: MENU_LABELS.PROFILE }],
    [{ text: MENU_LABELS.HELP }, { text: MENU_LABELS.LOGOUT }],
  ],
  resize_keyboard: true,
  is_persistent: true,
  input_field_placeholder: "Tap a menu button or paste Tracking ID…",
};

export const SIGNUP_PHONE_KEYBOARD: ReplyKeyboardMarkup = {
  keyboard: [
    [{ text: "📱 Share Phone Number", request_contact: true }],
    [{ text: MENU_LABELS.SKIP_PHONE }, { text: MENU_LABELS.CANCEL }],
  ],
  resize_keyboard: true,
  one_time_keyboard: false,
  input_field_placeholder: "Tap Share Phone, type number, or Skip…",
};

export function makeForceReply(placeholder: string): ForceReplyMarkup {
  return {
    force_reply: true,
    input_field_placeholder: placeholder.slice(0, 64),
    selective: true,
  };
}

export function formatStepHeader(step: 1 | 2 | 3 | 4 | 5 | 6): string {
  const labels = ["Speak", "Analyze", "Details", "Location & Upload", "Review", "Done"];
  const bar = labels
    .map((lbl, idx) => {
      const n = idx + 1;
      if (n < step) return "✅";
      if (n === step) return `<b>[${n}. ${lbl}]</b>`;
      return `${n}`;
    })
    .join(" · ");
  return `<b>STEP ${step} OF 6</b>  |  ${bar}`;
}

export function buildLocationKeyboard(
  hasDetectedLocation: boolean
): ReplyKeyboardMarkup {
  const rows: ReplyKeyboardMarkup["keyboard"] = [
    [{ text: "📍 Share GPS Location", request_location: true }],
  ];
  if (hasDetectedLocation) {
    rows.push([
      { text: MENU_LABELS.USE_DETECTED_LOCATION },
      { text: MENU_LABELS.CANCEL },
    ]);
  } else {
    rows.push([{ text: MENU_LABELS.CANCEL }]);
  }
  return {
    keyboard: rows,
    resize_keyboard: true,
    one_time_keyboard: false,
    input_field_placeholder: "Tap Share GPS Location or type landmark…",
  };
}

export const FOLLOWUP_KEYBOARD: InlineKeyboardMarkup = {
  inline_keyboard: [
    [{ text: "⏭️ Skip to Location & Upload", callback_data: "cb:skip_followup" }],
    [{ text: "❌ Cancel Report", callback_data: "cb:cancel" }],
  ],
};

export function formatPhotoUploadSection(
  photoCount: number,
  maxPhotos: number
): string {
  const filled = "█".repeat(Math.min(photoCount, maxPhotos));
  const empty = "░".repeat(Math.max(0, maxPhotos - photoCount));

  if (photoCount === 0) {
    return [
      formatStepHeader(4),
      DIVIDER,
      "<b>📷 STEP 4B: UPLOAD EVIDENCE PHOTO (REQUIRED)</b>",
      "",
      `<b>Upload Slots:</b> <code>[${filled}${empty}]</code> <b>0 / ${maxPhotos}</b>`,
      "",
      "<blockquote><b>How to Upload:</b>\n• <b>Accepted:</b> Real camera photo or image file (<b>JPEG, PNG, WebP, GIF</b>)\n• <b>Required:</b> Minimum <b>1 photo</b> (maximum <b>5 photos</b>)\n• <b>Privacy:</b> Hidden GPS &amp; EXIF metadata is automatically removed</blockquote>",
      "",
      "<b>👉 TAP THE 📎 PAPERCLIP ICON BELOW &amp; SEND 1–5 REAL PHOTOS</b>",
    ].join("\n");
  }

  return [
    formatStepHeader(4),
    DIVIDER,
    "<b>📷 STEP 4B: UPLOAD EVIDENCE PHOTO SECTION</b>",
    "",
    `<b>Upload Slots:</b> <code>[${filled}${empty}]</code> <b>${photoCount} / ${maxPhotos} UPLOADED</b>`,
    "",
    photoCount < maxPhotos
      ? "<b>👉 SEND ANOTHER PHOTO VIA 📎 PAPERCLIP, OR TAP ✅ DONE — REVIEW REPORT</b>"
      : "<b>👉 ALL 5 SLOTS FULL — TAP ✅ DONE — REVIEW REPORT TO CONTINUE</b>",
  ].join("\n");
}

export function buildPhotoUploadKeyboard(photoCount: number): InlineKeyboardMarkup {
  const rows: InlineKeyboardMarkup["inline_keyboard"] = [];
  if (photoCount > 0) {
    rows.push([{ text: "✅ Done — Review Report", callback_data: "cb:photos_done" }]);
    rows.push([
      { text: "🗑️ Remove Last Photo", callback_data: "cb:remove_last_photo" },
      { text: "⬅️ Change Location", callback_data: "cb:edit_location" },
    ]);
  } else {
    rows.push([{ text: "⬅️ Change Location", callback_data: "cb:edit_location" }]);
  }
  rows.push([{ text: "❌ Cancel Report", callback_data: "cb:cancel" }]);
  return { inline_keyboard: rows };
}

export const CONFIRM_KEYBOARD: InlineKeyboardMarkup = {
  inline_keyboard: [
    [{ text: "✅ Confirm & Submit Report", callback_data: "cb:confirm_submit" }],
    [{ text: "✏️ Edit Fields / Upload Section", callback_data: "cb:edit_menu" }],
    [{ text: "❌ Cancel", callback_data: "cb:cancel" }],
  ],
};

export const EDIT_FIELDS_KEYBOARD: InlineKeyboardMarkup = {
  inline_keyboard: [
    [
      { text: "📂 Category", callback_data: "cb:edit_category" },
      { text: "🚨 Priority", callback_data: "cb:edit_priority" },
    ],
    [
      { text: "📝 Description", callback_data: "cb:edit_desc" },
      { text: "📍 Location", callback_data: "cb:edit_location" },
    ],
    [
      { text: "⏱️ Duration", callback_data: "cb:edit_duration" },
      { text: "📷 Upload Section", callback_data: "cb:add_photos" },
    ],
    [{ text: "⬅️ Back to Review", callback_data: "cb:back_review" }],
  ],
};

export function buildCategoryPickerKeyboard(
  categories: string[]
): InlineKeyboardMarkup {
  const rows: InlineKeyboardMarkup["inline_keyboard"] = [];
  for (let i = 0; i < categories.length; i += 2) {
    const row = [
      {
        text: categories[i].slice(0, 28),
        callback_data: `cb:set_cat:${i}`,
      },
    ];
    if (i + 1 < categories.length) {
      row.push({
        text: categories[i + 1].slice(0, 28),
        callback_data: `cb:set_cat:${i + 1}`,
      });
    }
    rows.push(row);
  }
  rows.push([{ text: "⬅️ Back to Edit Menu", callback_data: "cb:edit_menu" }]);
  return { inline_keyboard: rows };
}

export const PRIORITY_PICKER_KEYBOARD: InlineKeyboardMarkup = {
  inline_keyboard: [
    [
      { text: "🟢 Low (2/5)", callback_data: "cb:set_prio:2" },
      { text: "🟡 Medium (3/5)", callback_data: "cb:set_prio:3" },
    ],
    [
      { text: "🟠 High (4/5)", callback_data: "cb:set_prio:4" },
      { text: "🔴 Critical (5/5)", callback_data: "cb:set_prio:5" },
    ],
    [{ text: "⬅️ Back to Edit Menu", callback_data: "cb:edit_menu" }],
  ],
};

export const DURATION_PICKER_KEYBOARD: InlineKeyboardMarkup = {
  inline_keyboard: [
    [
      { text: "Today", callback_data: "cb:set_dur:Today" },
      { text: "2–3 days", callback_data: "cb:set_dur:2-3 days" },
    ],
    [
      { text: "1 week", callback_data: "cb:set_dur:1 week" },
      { text: "1+ month", callback_data: "cb:set_dur:Over 1 month" },
    ],
    [{ text: "⬅️ Back to Edit Menu", callback_data: "cb:edit_menu" }],
  ],
};

export const CANCEL_ONLY_KEYBOARD: InlineKeyboardMarkup = {
  inline_keyboard: [[{ text: "❌ Cancel", callback_data: "cb:cancel" }]],
};

export const AUTH_RETRY_KEYBOARD: InlineKeyboardMarkup = {
  inline_keyboard: [
    [
      { text: "🔐 Login Again", callback_data: "cb:login" },
      { text: "🆕 Create Account", callback_data: "cb:signup" },
    ],
  ],
};

export function buildSubmittedKeyboard(
  trackingRef: string
): InlineKeyboardMarkup {
  return {
    inline_keyboard: [
      [
        {
          text: "🔍 Track Live Status",
          callback_data: `cb:track:${trackingRef}`,
        },
      ],
      [
        { text: "📝 Submit Another", callback_data: "cb:new_report" },
        { text: "📋 My Reports", callback_data: "cb:myreports:all:0" },
      ],
    ],
  };
}

export function buildReportDetailKeyboard(
  trackingRef: string,
  status: string
): InlineKeyboardMarkup {
  const s = (status || "").toUpperCase();
  const rows: InlineKeyboardMarkup["inline_keyboard"] = [
    [
      {
        text: "🔄 Refresh Status",
        callback_data: `cb:track:${trackingRef}`,
      },
      {
        text: "💬 Give Feedback",
        callback_data: `cb:fb_start:${trackingRef}`,
      },
    ],
  ];

  if (s === "RESOLVED") {
    rows.push([
      {
        text: "✅ Confirm Fixed",
        callback_data: `cb:confirm_fix:${trackingRef}`,
      },
      {
        text: "🔁 Reopen Issue",
        callback_data: `cb:reopen_start:${trackingRef}`,
      },
    ]);
  }

  rows.push([
    {
      text: "📋 All My Reports",
      callback_data: "cb:myreports:all:0",
    },
    {
      text: "📝 Submit New",
      callback_data: "cb:new_report",
    },
  ]);

  return { inline_keyboard: rows };
}

export function buildFeedbackRatingKeyboard(
  trackingRef: string
): InlineKeyboardMarkup {
  return {
    inline_keyboard: [
      [
        { text: "⭐ 5/5 Great", callback_data: `cb:fb_rate:${trackingRef}:5` },
        { text: "⭐ 3/5 Okay", callback_data: `cb:fb_rate:${trackingRef}:3` },
        { text: "⭐ 1/5 Poor", callback_data: `cb:fb_rate:${trackingRef}:1` },
      ],
      [
        {
          text: "✍️ Write Feedback Note",
          callback_data: `cb:fb_note:${trackingRef}`,
        },
      ],
      [{ text: "⬅️ Back to Report", callback_data: `cb:track:${trackingRef}` }],
    ],
  };
}

export const PROFILE_KEYBOARD: InlineKeyboardMarkup = {
  inline_keyboard: [
    [
      { text: "📝 Submit Report", callback_data: "cb:new_report" },
      { text: "📋 My Reports", callback_data: "cb:myreports:all:0" },
    ],
    [{ text: "🚪 Logout", callback_data: "cb:logout" }],
  ],
};

function getPriorityLabel(severity: number = 3): string {
  if (severity >= 5) return "🔴 Critical (5/5)";
  if (severity === 4) return "🟠 High (4/5)";
  if (severity === 3) return "🟡 Medium (3/5)";
  return "🟢 Low (2/5)";
}

function formatStatusBadge(status: string): string {
  const s = (status || "RECEIVED").toUpperCase();
  if (s === "RESOLVED" || s === "CLOSED") return `✅ <b>${s.replace(/_/g, " ")}</b>`;
  if (s === "IN_PROGRESS") return "🔧 <b>IN PROGRESS</b>";
  if (s === "ACKNOWLEDGED") return "👤 <b>ASSIGNED</b>";
  if (s === "UNDER_REVIEW") return "🔎 <b>UNDER REVIEW</b>";
  if (s === "ESCALATED") return "🚨 <b>ESCALATED</b>";
  if (s === "REOPENED") return "🔁 <b>REOPENED</b>";
  if (s === "REJECTED") return "⛔ <b>REJECTED</b>";
  return `📨 <b>${s.replace(/_/g, " ")}</b>`;
}

function formatShortDate(date: Date | string | null | undefined): string {
  if (!date) return "Pending";
  const d = typeof date === "string" ? new Date(date) : date;
  if (Number.isNaN(d.getTime())) return "Pending";
  return d.toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function maskPhone(phone: string | null | undefined): string {
  if (!phone) return "Not added";
  const digits = phone.replace(/\D/g, "");
  if (digits.length <= 4) return "****";
  return `${"*".repeat(Math.max(4, digits.length - 4))}${digits.slice(-4)}`;
}

const PROGRESS_STEPS = [
  "Submitted",
  "Under Review",
  "Assigned",
  "In Progress",
  "Resolved",
] as const;

function buildProgressTracker(status: string): string {
  const s = (status || "").toUpperCase();
  if (s === "REJECTED") {
    return "<b>Progress:</b> ⛔ Case Closed (Rejected)";
  }
  let stepIndex = 0;
  if (s === "UNDER_REVIEW") stepIndex = 1;
  else if (s === "ACKNOWLEDGED") stepIndex = 2;
  else if (s === "IN_PROGRESS" || s === "ESCALATED" || s === "REOPENED") {
    stepIndex = 3;
  } else if (s === "RESOLVED" || s === "CLOSED") {
    stepIndex = 4;
  }

  const lines = PROGRESS_STEPS.map((label, idx) => {
    if (idx < stepIndex) return `  ✅ <s>${label}</s>`;
    if (idx === stepIndex) return `  🔵 <b>${label} (Current)</b>`;
    return `  ⚪ ${label}`;
  });

  return ["<b>5-Step Progress Tracker:</b>", ...lines].join("\n");
}

export function formatAuthWelcomeMessage(firstName?: string): string {
  const greeting = firstName ? `Hello ${escapeTelegramHtml(firstName)}!` : "Hello!";
  return [
    "<b>🏛️ CIVITAS LENS — CITIZEN PORTAL</b>",
    DIVIDER,
    `<b>${greeting}</b>`,
    "",
    "Submit &amp; track civic issues directly on Telegram with the <b>exact same 6-step flow as the website</b>.",
    "",
    "<blockquote><b>Available Features:</b>\n• <b>Voice or Text Reporting</b> (Marathi, Hindi, English, mixed)\n• <b>GPS Pin or Landmark Location</b>\n• <b>Secure Photo Upload</b> (EXIF/GPS auto-stripped)\n• <b>Live 5-Step Status Tracker &amp; Citizen Feedback</b></blockquote>",
    "",
    "<b>👉 TAP 🔐 LOGIN OR 🆕 SIGN UP BELOW TO GET STARTED</b>",
    "<i>Note: Telegram is for citizens only. Officers &amp; Admins operate on the website.</i>",
  ].join("\n");
}

export function formatWelcomeMessage(citizen: TelegramCitizenIdentity): string {
  return [
    `<b>🏠 MAIN MENU — WELCOME, ${escapeTelegramHtml(citizen.fullName.toUpperCase())}!</b>`,
    DIVIDER,
    "<b>Status:</b> ✅ Signed in as <b>Citizen</b> (synced live with the website)",
    "",
    "<blockquote>• <b>📝 Submit Report</b> — 6-step issue filing with photo upload\n• <b>🔍 Track Report</b> — Live 5-step tracker &amp; feedback\n• <b>📋 My Reports</b> — Browse &amp; filter (All / Active / Resolved)\n• <b>👤 My Profile</b> — Account details &amp; live stats\n• <b>🚪 Logout</b> — Sign out securely</blockquote>",
    "",
    "<b>👉 CHOOSE AN OPTION FROM THE MENU BELOW</b>",
  ].join("\n");
}

export function formatHelpMessage(isLoggedIn: boolean): string {
  return [
    "<b>❓ HELP — HOW TO USE CIVITAS LENS BOT</b>",
    DIVIDER,
    "<b>1. ACCOUNT SECTION (CITIZEN ONLY)</b>",
    "• <b>🔐 Login</b> — Sign in with your existing Civitas Lens email &amp; password.",
    "• <b>🆕 Sign Up</b> — Create a new citizen account right in Telegram.",
    "• <i>Password messages are auto-deleted immediately for privacy.</i>",
    "",
    "<b>2. SUBMIT REPORT (SAME 6-STEP FLOW AS WEBSITE)</b>",
    "• <b>Step 1 — Speak / Type:</b> Describe the issue via text or voice note.",
    "• <b>Step 2 — AI Analyze:</b> Category, priority &amp; urgency detected automatically.",
    "• <b>Step 3 — Details:</b> Answer a quick follow-up question (or Skip).",
    "• <b>Step 4A — Location:</b> Share <b>GPS pin</b> or type a landmark.",
    "• <b>Step 4B — Upload Photo:</b> Send <b>1–5 real photos</b> via <b>📎 Paperclip</b>.",
    "• <b>Step 5 — Review &amp; Edit:</b> Edit any field before confirming.",
    "• <b>Step 6 — Done:</b> Receive your official Tracking ID.",
    "",
    "<b>3. TRACKING &amp; FEEDBACK SECTION</b>",
    "• Tap <b>🔍 Track Report</b> or <b>📋 My Reports</b> to inspect progress.",
    "• Tap <b>💬 Give Feedback</b> to rate (1–5 ⭐) or leave a note.",
    "• When <b>RESOLVED</b>, tap <b>✅ Confirm Fixed</b> or <b>🔁 Reopen Issue</b>.",
    "",
    "<b>👉 QUICK COMMANDS:</b> " +
      (isLoggedIn
        ? "<code>/report</code> · <code>/track</code> · <code>/myreports</code> · <code>/profile</code> · <code>/logout</code> · <code>/cancel</code>"
        : "<code>/start</code> · <code>/login</code> · <code>/signup</code> · <code>/help</code> · <code>/cancel</code>"),
  ].join("\n");
}

export function formatReviewSummary(draft: TelegramDraft): string {
  const rd = draft.reportData || {};
  const category = rd.subcategory
    ? `${rd.category || "Uncategorized"} — ${rd.subcategory}`
    : rd.category || "Uncategorized";
  const loc =
    draft.location?.address ||
    rd.locationText ||
    (draft.location?.lat != null && draft.location?.lng != null
      ? `${draft.location.lat.toFixed(5)}, ${draft.location.lng.toFixed(5)}`
      : "Not specified");
  const desc =
    rd.structuredDescription ||
    draft.originalTexts.join(" ").trim() ||
    "Civic issue report";

  return [
    formatStepHeader(5),
    DIVIDER,
    "<b>📋 STEP 5: REVIEW YOUR REPORT</b>",
    "",
    `<blockquote><b>Category:</b> ${escapeTelegramHtml(category)}\n<b>Priority:</b> ${getPriorityLabel(rd.severity ?? 3)}\n<b>Location:</b> ${escapeTelegramHtml(loc)}\n<b>Duration:</b> ${escapeTelegramHtml(rd.durationText || "Not specified")}\n<b>Evidence Photos:</b> <b>${draft.photos.length} uploaded</b></blockquote>`,
    "",
    `<b>Summary Description:</b>\n${escapeTelegramHtml(desc.slice(0, 700))}`,
    "",
    "<b>👉 TAP ✅ CONFIRM &amp; SUBMIT OR ✏️ EDIT FIELDS BELOW</b>",
  ].join("\n");
}

export function formatSubmittedReceipt(params: {
  trackingRef: string;
  category: string;
  status: string;
  departmentName?: string | null;
  slaDueAt?: Date | string | null;
}): string {
  return [
    formatStepHeader(6),
    DIVIDER,
    "<b>🎉 REPORT SUBMITTED SUCCESSFULLY!</b>",
    "",
    `<blockquote><b>Tracking ID:</b> <code>${escapeTelegramHtml(params.trackingRef)}</code>\n<b>Category:</b> ${escapeTelegramHtml(params.category)}\n<b>Status:</b> ${formatStatusBadge(params.status)}${params.departmentName ? `\n<b>Department:</b> ${escapeTelegramHtml(params.departmentName)}` : ""}${params.slaDueAt ? `\n<b>Target SLA Date:</b> ${formatShortDate(params.slaDueAt)}` : ""}</blockquote>`,
    "",
    "<b>👉 SAVE YOUR TRACKING ID OR TAP 🔍 TRACK LIVE STATUS BELOW</b>",
  ].join("\n");
}

export interface ReportStatusViewInput {
  trackingRef: string;
  category: string;
  subcategory?: string | null;
  status: string;
  severity: number;
  locationText?: string | null;
  structuredDescription: string;
  slaDueAt?: Date | string | null;
  createdAt: Date | string;
  department?: { department_name?: string | null } | null;
  statusUpdates?: Array<{
    status: string;
    actor?: string | null;
    note?: string | null;
    createdAt: Date | string;
  }>;
}

export function formatReportStatusCard(report: ReportStatusViewInput): string {
  const category = report.subcategory
    ? `${report.category} — ${report.subcategory}`
    : report.category;
  const latestUpdates = (report.statusUpdates || []).slice(0, 4);

  const lines = [
    `<b>📄 GRIEVANCE STATUS TRACKER — ${escapeTelegramHtml(report.trackingRef)}</b>`,
    DIVIDER,
    `<b>Current Status:</b> ${formatStatusBadge(report.status)}`,
    "",
    buildProgressTracker(report.status),
    "",
    `<blockquote><b>Category:</b> ${escapeTelegramHtml(category)}\n<b>Priority:</b> ${getPriorityLabel(report.severity)}${report.department?.department_name ? `\n<b>Department:</b> ${escapeTelegramHtml(report.department.department_name)}` : ""}${report.locationText ? `\n<b>Location:</b> ${escapeTelegramHtml(report.locationText)}` : ""}\n<b>Submitted:</b> ${formatShortDate(report.createdAt)}${report.slaDueAt ? `\n<b>Target SLA:</b> ${formatShortDate(report.slaDueAt)}` : ""}</blockquote>`,
    "",
    `<b>Description:</b>\n${escapeTelegramHtml(report.structuredDescription.slice(0, 450))}`,
  ];

  if (latestUpdates.length > 0) {
    lines.push("", "<b>TIMELINE &amp; FEEDBACK:</b>");
    for (const upd of latestUpdates) {
      const who = upd.actor === "CITIZEN" ? "You" : upd.status.replace(/_/g, " ");
      const note = upd.note
        ? ` — ${escapeTelegramHtml(upd.note.slice(0, 140))}`
        : "";
      lines.push(
        `• <b>${formatShortDate(upd.createdAt)}</b> (${escapeTelegramHtml(who)})${note}`
      );
    }
  }

  lines.push(
    "",
    report.status.toUpperCase() === "RESOLVED"
      ? "<b>👉 TAP ✅ CONFIRM FIXED, 🔁 REOPEN ISSUE, OR 💬 GIVE FEEDBACK BELOW</b>"
      : "<b>👉 TAP 🔄 REFRESH STATUS OR 💬 GIVE FEEDBACK BELOW</b>"
  );

  return lines.join("\n");
}

export type ReportsFilter = "all" | "active" | "resolved";

export function formatMyReportsView(params: {
  reports: Array<{
    trackingRef: string;
    category: string;
    status: string;
    createdAt: Date | string;
  }>;
  filter: ReportsFilter;
  page: number;
  totalCount: number;
  pageSize: number;
}): { text: string; reply_markup: InlineKeyboardMarkup } {
  const { reports, filter, page, totalCount, pageSize } = params;
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const filterRow = [
    {
      text: filter === "all" ? "• All •" : "All",
      callback_data: "cb:myreports:all:0",
    },
    {
      text: filter === "active" ? "• Active •" : "Active",
      callback_data: "cb:myreports:active:0",
    },
    {
      text: filter === "resolved" ? "• Resolved •" : "Resolved",
      callback_data: "cb:myreports:resolved:0",
    },
  ];

  if (reports.length === 0) {
    return {
      text: [
        `<b>📋 MY SUBMITTED REPORTS (${filter.toUpperCase()})</b>`,
        DIVIDER,
        filter === "all"
          ? "You have not submitted any reports yet."
          : `No <b>${filter}</b> reports found under your account.`,
        "",
        "<b>👉 TAP 📝 SUBMIT NEW REPORT BELOW TO CREATE ONE</b>",
      ].join("\n"),
      reply_markup: {
        inline_keyboard: [
          filterRow,
          [{ text: "📝 Submit New Report", callback_data: "cb:new_report" }],
        ],
      },
    };
  }

  const lines = [
    `<b>📋 MY SUBMITTED REPORTS (${filter.toUpperCase()})</b>`,
    DIVIDER,
    `<i>Showing ${totalCount} report(s) · Page ${page + 1} of ${totalPages}</i>`,
    "",
  ];
  const buttons: InlineKeyboardMarkup["inline_keyboard"] = [filterRow];

  for (const r of reports) {
    lines.push(
      `• <code>${escapeTelegramHtml(r.trackingRef)}</code> — <b>${escapeTelegramHtml(
        r.category
      )}</b>\n  ${formatStatusBadge(r.status)} · ${formatShortDate(r.createdAt)}`
    );
    buttons.push([
      {
        text: `🔍 ${r.trackingRef} (${r.status.replace(/_/g, " ")})`,
        callback_data: `cb:track:${r.trackingRef}`,
      },
    ]);
  }

  const navRow = [];
  if (page > 0) {
    navRow.push({
      text: "⬅️ Prev",
      callback_data: `cb:myreports:${filter}:${page - 1}`,
    });
  }
  if (page + 1 < totalPages) {
    navRow.push({
      text: "Next ➡️",
      callback_data: `cb:myreports:${filter}:${page + 1}`,
    });
  }
  if (navRow.length > 0) {
    buttons.push(navRow);
  }

  lines.push("", "<b>👉 TAP ANY REPORT BELOW TO VIEW STATUS &amp; GIVE FEEDBACK</b>");

  return {
    text: lines.join("\n"),
    reply_markup: { inline_keyboard: buttons },
  };
}

export function formatProfileCard(
  citizen: TelegramCitizenIdentity,
  stats: { total: number; active: number; resolved: number }
): string {
  return [
    "<b>👤 MY CITIZEN PROFILE</b>",
    DIVIDER,
    `<blockquote><b>Name:</b> ${escapeTelegramHtml(citizen.fullName)}\n<b>Email:</b> ${escapeTelegramHtml(citizen.email)}\n<b>Phone:</b> ${escapeTelegramHtml(maskPhone(citizen.phone))}${citizen.phone ? (citizen.phoneVerified ? " ✅" : " (unverified)") : ""}\n<b>Role:</b> Citizen</blockquote>`,
    "",
    `<b>REPORT SUMMARY:</b>\n• Total Reports: <b>${stats.total}</b>\n• Active / In Progress: <b>${stats.active}</b>\n• Resolved / Closed: <b>${stats.resolved}</b>`,
    "",
    "<b>👉 USE THE BUTTONS BELOW TO SUBMIT, TRACK, OR LOG OUT</b>",
  ].join("\n");
}
