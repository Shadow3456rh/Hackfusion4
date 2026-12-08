export interface CountryCodeOption {
  code: string;
  label: string;
  shortLabel: string;
}

export const COUNTRY_CODES: CountryCodeOption[] = [
  { code: "+91", label: "India (+91)", shortLabel: "IN +91" },
  { code: "+1", label: "United States / Canada (+1)", shortLabel: "US +1" },
  { code: "+44", label: "United Kingdom (+44)", shortLabel: "UK +44" },
  { code: "+61", label: "Australia (+61)", shortLabel: "AU +61" },
  { code: "+65", label: "Singapore (+65)", shortLabel: "SG +65" },
  { code: "+971", label: "United Arab Emirates (+971)", shortLabel: "AE +971" },
];

export const PHONE_OTP_COOLDOWN_SECONDS = 60;
export const PHONE_HOURLY_SEND_CAP = 5;
export const PHONE_HOURLY_WINDOW_MS = 60 * 60 * 1000;

export type PhoneVerificationMode = "mock" | "supabase";

export interface E164ValidationResult {
  valid: boolean;
  e164: string | null;
  error: string | null;
}

/**
 * Validates a full E.164 phone number (+ followed by 8 to 15 digits, non-zero country code).
 */
export function validateE164Phone(rawPhone: string): E164ValidationResult {
  const cleaned = rawPhone.replace(/[\s\-().]/g, "").trim();
  if (!cleaned) {
    return { valid: false, e164: null, error: "Please enter a phone number." };
  }
  if (!cleaned.startsWith("+")) {
    return {
      valid: false,
      e164: null,
      error: "Phone number must include a country code starting with +.",
    };
  }
  if (!/^\+[1-9]\d{7,14}$/.test(cleaned)) {
    return {
      valid: false,
      e164: null,
      error: "Enter a valid phone number in international format (8–15 digits).",
    };
  }
  if (cleaned.startsWith("+91") && cleaned.length !== 13) {
    return {
      valid: false,
      e164: null,
      error: "Indian (+91) mobile numbers must have 10 digits after +91.",
    };
  }
  return { valid: true, e164: cleaned, error: null };
}

/**
 * Combines a country code (e.g. "+91") and local number input into E.164 and validates it.
 */
export function buildAndValidateE164(
  countryCode: string,
  localInput: string
): E164ValidationResult {
  const trimmedLocal = localInput.trim();
  if (!trimmedLocal) {
    return { valid: false, e164: null, error: "Please enter your phone number." };
  }
  if (trimmedLocal.startsWith("+")) {
    return validateE164Phone(trimmedLocal);
  }
  const digits = trimmedLocal.replace(/\D/g, "").replace(/^0+/, "");
  const normalizedCode = countryCode.startsWith("+")
    ? countryCode
    : `+${countryCode.replace(/\D/g, "")}`;
  return validateE164Phone(`${normalizedCode}${digits}`);
}

/**
 * Splits an existing E.164 number into a matching country code from COUNTRY_CODES and local digits.
 */
export function splitE164Phone(phone: string | null | undefined): {
  countryCode: string;
  localNumber: string;
} {
  if (!phone) return { countryCode: "+91", localNumber: "" };
  const cleaned = phone.replace(/[\s\-().]/g, "").trim();
  const sorted = [...COUNTRY_CODES].sort(
    (a, b) => b.code.length - a.code.length
  );
  const matched = sorted.find((c) => cleaned.startsWith(c.code));
  if (matched) {
    return {
      countryCode: matched.code,
      localNumber: cleaned.slice(matched.code.length),
    };
  }
  return { countryCode: "+91", localNumber: cleaned.replace(/^\+/, "") };
}

/**
 * Masks phone numbers for logs (e.g., +919876541234 -> +91XXXXXX1234).
 * Never exposes full phone numbers in server logs.
 */
export function maskPhoneForLog(phone: string | null | undefined): string {
  if (!phone) return "[NONE]";
  const cleaned = phone.replace(/\s+/g, "").trim();
  if (cleaned.length <= 4) return "****";
  const prefix = cleaned.startsWith("+") ? cleaned.slice(0, 3) : "";
  const tail = cleaned.slice(-4);
  const middleLen = Math.max(4, cleaned.length - prefix.length - 4);
  return `${prefix}${"X".repeat(middleLen)}${tail}`;
}
