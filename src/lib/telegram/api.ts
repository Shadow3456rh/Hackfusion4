import "server-only";

export interface TelegramUser {
  id: number;
  is_bot?: boolean;
  first_name?: string;
  last_name?: string;
  username?: string;
  language_code?: string;
}

export interface TelegramChat {
  id: number;
  type: "private" | "group" | "supergroup" | "channel" | string;
}

export interface TelegramPhotoSize {
  file_id: string;
  file_unique_id?: string;
  width: number;
  height: number;
  file_size?: number;
}

export interface TelegramVoice {
  file_id: string;
  duration: number;
  mime_type?: string;
  file_size?: number;
}

export interface TelegramDocument {
  file_id: string;
  file_name?: string;
  mime_type?: string;
  file_size?: number;
}

export interface TelegramContact {
  phone_number: string;
  first_name?: string;
  last_name?: string;
  user_id?: number;
}

export interface TelegramLocation {
  latitude: number;
  longitude: number;
}

export interface TelegramMessage {
  message_id: number;
  from?: TelegramUser;
  chat: TelegramChat;
  date: number;
  text?: string;
  caption?: string;
  photo?: TelegramPhotoSize[];
  voice?: TelegramVoice;
  audio?: TelegramVoice;
  document?: TelegramDocument;
  location?: TelegramLocation;
  contact?: TelegramContact;
}

export interface TelegramCallbackQuery {
  id: string;
  from: TelegramUser;
  message?: TelegramMessage;
  data?: string;
}

export interface TelegramUpdate {
  update_id: number;
  message?: TelegramMessage;
  callback_query?: TelegramCallbackQuery;
}

export interface InlineKeyboardButton {
  text: string;
  callback_data?: string;
  url?: string;
}

export interface InlineKeyboardMarkup {
  inline_keyboard: InlineKeyboardButton[][];
}

export interface KeyboardButton {
  text: string;
  request_location?: boolean;
  request_contact?: boolean;
}

export interface ReplyKeyboardMarkup {
  keyboard: KeyboardButton[][];
  resize_keyboard?: boolean;
  one_time_keyboard?: boolean;
  is_persistent?: boolean;
  input_field_placeholder?: string;
}

export interface ForceReplyMarkup {
  force_reply: true;
  input_field_placeholder?: string;
  selective?: boolean;
}

export type TelegramReplyMarkup =
  | InlineKeyboardMarkup
  | ReplyKeyboardMarkup
  | ForceReplyMarkup
  | { remove_keyboard: true };

export interface TelegramBotCommand {
  command: string;
  description: string;
}

const MAX_TELEGRAM_DOWNLOAD_BYTES = 20 * 1024 * 1024; // 20 MB Telegram Bot API cap

function cleanEnv(val: string | undefined): string | undefined {
  return val?.trim().replace(/^["']|["']$/g, "").trim() || undefined;
}

export function getTelegramBotToken(): string | undefined {
  return cleanEnv(process.env.TELEGRAM_BOT_TOKEN);
}

export function getTelegramWebhookSecret(): string | undefined {
  return cleanEnv(process.env.TELEGRAM_WEBHOOK_SECRET);
}

export function isTelegramEnabled(): boolean {
  const flag = cleanEnv(process.env.TELEGRAM_BOT_ENABLED)?.toLowerCase();
  if (flag === "false" || flag === "0" || flag === "off") return false;
  return Boolean(getTelegramBotToken());
}

export function escapeTelegramHtml(raw: string | null | undefined): string {
  return String(raw ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/**
 * Strips any accidental occurrence of the bot token from error text before logging/throwing.
 */
export function sanitizeErrorText(raw: unknown): string {
  const message = raw instanceof Error ? raw.message : String(raw ?? "unknown error");
  const token = getTelegramBotToken();
  if (!token) return message;
  return message.split(token).join("[REDACTED_BOT_TOKEN]");
}

function getApiUrl(method: string): string {
  const token = getTelegramBotToken();
  if (!token) {
    throw new Error("TELEGRAM_BOT_TOKEN is not configured.");
  }
  return `https://api.telegram.org/bot${token}/${method}`;
}

interface TelegramApiResponse<T> {
  ok: boolean;
  result?: T;
  description?: string;
  error_code?: number;
  parameters?: {
    retry_after?: number;
  };
}

async function callTelegramApi<T>(
  method: string,
  payload?: Record<string, unknown>,
  timeoutMs = 15_000,
  maxRetries = 2
): Promise<T> {
  const url = getApiUrl(method);
  let lastError: Error | null = null;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: payload ? JSON.stringify(payload) : undefined,
        signal: AbortSignal.timeout(timeoutMs),
      });

      const data = (await res.json().catch(() => null)) as TelegramApiResponse<T> | null;
      if (res.ok && data?.ok && data.result !== undefined) {
        return data.result;
      }

      const desc = sanitizeErrorText(data?.description || `HTTP ${res.status}`);
      const retryAfterSec = data?.parameters?.retry_after;
      const isRetryable = res.status === 429 || res.status >= 500;

      if (isRetryable && attempt < maxRetries) {
        const delayMs = Math.min(
          5_000,
          retryAfterSec && retryAfterSec > 0
            ? retryAfterSec * 1000
            : (attempt + 1) * 700
        );
        await new Promise((resolve) => setTimeout(resolve, delayMs));
        continue;
      }

      throw new Error(`Telegram API ${method} failed: ${desc}`);
    } catch (err) {
      const safeMsg = sanitizeErrorText(err);
      lastError = new Error(safeMsg);
      const isNonRetryableApiErr =
        safeMsg.startsWith(`Telegram API ${method} failed:`) &&
        !safeMsg.includes("HTTP 5") &&
        !safeMsg.includes("Too Many Requests");

      if (isNonRetryableApiErr || attempt >= maxRetries) {
        throw lastError;
      }
      await new Promise((resolve) => setTimeout(resolve, (attempt + 1) * 700));
    }
  }

  throw lastError ?? new Error(`Telegram API ${method} failed`);
}

export async function tgGetMe(): Promise<{
  id: number;
  is_bot: boolean;
  first_name: string;
  username?: string;
}> {
  return callTelegramApi("getMe");
}

export async function tgSendMessage(
  chatId: number,
  text: string,
  options?: {
    reply_markup?: TelegramReplyMarkup;
    parse_mode?: "HTML";
    disable_web_page_preview?: boolean;
  }
): Promise<TelegramMessage> {
  const safeText = text.length > 4000 ? `${text.slice(0, 3990)}…` : text;
  return callTelegramApi("sendMessage", {
    chat_id: chatId,
    text: safeText,
    parse_mode: options?.parse_mode ?? "HTML",
    disable_web_page_preview: options?.disable_web_page_preview ?? true,
    ...(options?.reply_markup ? { reply_markup: options.reply_markup } : {}),
  });
}

export async function tgEditMessageText(
  chatId: number,
  messageId: number,
  text: string,
  options?: {
    reply_markup?: InlineKeyboardMarkup;
    parse_mode?: "HTML";
  }
): Promise<void> {
  try {
    await callTelegramApi("editMessageText", {
      chat_id: chatId,
      message_id: messageId,
      text: text.length > 4000 ? `${text.slice(0, 3990)}…` : text,
      parse_mode: options?.parse_mode ?? "HTML",
      disable_web_page_preview: true,
      ...(options?.reply_markup ? { reply_markup: options.reply_markup } : {}),
    });
  } catch (err) {
    const msg = sanitizeErrorText(err);
    if (!msg.includes("message is not modified")) {
      console.warn("[Telegram] editMessageText warning:", msg);
    }
  }
}

export async function tgAnswerCallbackQuery(
  callbackQueryId: string,
  text?: string
): Promise<void> {
  try {
    await callTelegramApi(
      "answerCallbackQuery",
      {
        callback_query_id: callbackQueryId,
        ...(text ? { text: text.slice(0, 190) } : {}),
      },
      5_000,
      0
    );
  } catch {
    // Non-fatal
  }
}

export async function tgSendChatAction(
  chatId: number,
  action: "typing" | "upload_photo" | "upload_document"
): Promise<void> {
  try {
    await callTelegramApi("sendChatAction", { chat_id: chatId, action }, 5_000, 0);
  } catch {
    // Non-fatal
  }
}

export async function tgDeleteMessage(
  chatId: number,
  messageId: number
): Promise<void> {
  try {
    await callTelegramApi(
      "deleteMessage",
      { chat_id: chatId, message_id: messageId },
      5_000,
      0
    );
  } catch {
    // Best-effort deletion for sensitive messages like passwords
  }
}

export async function tgDownloadFile(fileId: string): Promise<{
  buffer: Buffer;
  filePath: string;
  mimeType: string;
}> {
  const token = getTelegramBotToken();
  if (!token) {
    throw new Error("TELEGRAM_BOT_TOKEN is not configured.");
  }

  const fileInfo = await callTelegramApi<{
    file_id: string;
    file_path?: string;
    file_size?: number;
  }>("getFile", { file_id: fileId });

  if (!fileInfo.file_path) {
    throw new Error("Telegram getFile did not return a downloadable file path.");
  }
  if (fileInfo.file_size && fileInfo.file_size > MAX_TELEGRAM_DOWNLOAD_BYTES) {
    throw new Error("File exceeds the 20 MB Telegram download limit.");
  }

  const fileUrl = `https://api.telegram.org/file/bot${token}/${fileInfo.file_path}`;
  const res = await fetch(fileUrl, { signal: AbortSignal.timeout(20_000) });
  if (!res.ok) {
    throw new Error(`Telegram file download failed with HTTP ${res.status}`);
  }

  const arr = await res.arrayBuffer();
  if (arr.byteLength === 0 || arr.byteLength > MAX_TELEGRAM_DOWNLOAD_BYTES) {
    throw new Error("Downloaded Telegram file is empty or too large.");
  }

  const lowerPath = fileInfo.file_path.toLowerCase();
  let mimeType =
    res.headers.get("content-type")?.split(";")[0]?.trim() ||
    "application/octet-stream";
  if (mimeType === "application/octet-stream") {
    if (lowerPath.endsWith(".jpg") || lowerPath.endsWith(".jpeg")) {
      mimeType = "image/jpeg";
    } else if (lowerPath.endsWith(".png")) {
      mimeType = "image/png";
    } else if (lowerPath.endsWith(".webp")) {
      mimeType = "image/webp";
    } else if (lowerPath.endsWith(".gif")) {
      mimeType = "image/gif";
    } else if (lowerPath.endsWith(".oga") || lowerPath.endsWith(".ogg")) {
      mimeType = "audio/ogg";
    } else if (lowerPath.endsWith(".mp3")) {
      mimeType = "audio/mpeg";
    } else if (lowerPath.endsWith(".m4a")) {
      mimeType = "audio/mp4";
    }
  }

  return {
    buffer: Buffer.from(arr),
    filePath: fileInfo.file_path,
    mimeType,
  };
}

export async function tgGetUpdates(
  offset: number,
  timeoutSeconds = 25
): Promise<TelegramUpdate[]> {
  return callTelegramApi(
    "getUpdates",
    {
      offset,
      timeout: timeoutSeconds,
      allowed_updates: ["message", "callback_query"],
    },
    (timeoutSeconds + 10) * 1000,
    0
  );
}

export async function tgSetMyCommands(
  commands: TelegramBotCommand[]
): Promise<boolean> {
  return callTelegramApi("setMyCommands", { commands });
}

export async function tgSetWebhook(
  url: string,
  secretToken: string
): Promise<boolean> {
  return callTelegramApi("setWebhook", {
    url,
    secret_token: secretToken,
    allowed_updates: ["message", "callback_query"],
    drop_pending_updates: false,
  });
}

export async function tgDeleteWebhook(
  dropPendingUpdates = false
): Promise<boolean> {
  return callTelegramApi("deleteWebhook", {
    drop_pending_updates: dropPendingUpdates,
  });
}

export async function tgSetMyName(name: string): Promise<boolean> {
  return callTelegramApi("setMyName", { name: name.slice(0, 64) });
}

export async function tgSetMyShortDescription(
  shortDescription: string
): Promise<boolean> {
  return callTelegramApi("setMyShortDescription", {
    short_description: shortDescription.slice(0, 120),
  });
}

export async function tgSetMyDescription(
  description: string
): Promise<boolean> {
  return callTelegramApi("setMyDescription", {
    description: description.slice(0, 512),
  });
}

/**
 * Sends a local image buffer with HTML caption and optional keyboard.
 * Falls back cleanly to tgSendMessage if multipart photo upload fails.
 */
export async function tgSendPhoto(
  chatId: number,
  photo: Buffer,
  filename: string,
  caption: string,
  options?: {
    reply_markup?: TelegramReplyMarkup;
    parse_mode?: "HTML";
  }
): Promise<TelegramMessage> {
  try {
    const url = getApiUrl("sendPhoto");
    const form = new FormData();
    form.append("chat_id", String(chatId));
    form.append("photo", new Blob([new Uint8Array(photo)], { type: "image/png" }), filename);
    form.append("caption", caption.length > 1000 ? `${caption.slice(0, 990)}…` : caption);
    form.append("parse_mode", options?.parse_mode ?? "HTML");
    if (options?.reply_markup) {
      form.append("reply_markup", JSON.stringify(options.reply_markup));
    }

    const res = await fetch(url, {
      method: "POST",
      body: form,
      signal: AbortSignal.timeout(20_000),
    });
    const data = (await res.json().catch(() => null)) as TelegramApiResponse<TelegramMessage> | null;
    if (res.ok && data?.ok && data.result) {
      return data.result;
    }
    throw new Error(sanitizeErrorText(data?.description || `HTTP ${res.status}`));
  } catch (err) {
    console.warn("[Telegram] sendPhoto fallback to text:", sanitizeErrorText(err));
    return tgSendMessage(chatId, caption, options);
  }
}
