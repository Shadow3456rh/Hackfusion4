export const OTP_RESEND_COOLDOWN_SECONDS = 60;

export interface PasswordValidationResult {
  valid: boolean;
  errors: string[];
  checks: {
    minLength: boolean;
    hasLetter: boolean;
    hasNumber: boolean;
  };
}

export interface SignUpValidationResult {
  valid: boolean;
  fieldErrors: {
    fullName?: string;
    email?: string;
    password?: string;
    confirmPassword?: string;
  };
}

export function validatePassword(password: string): PasswordValidationResult {
  const minLength = password.length >= 8;
  const hasLetter = /[A-Za-z]/.test(password);
  const hasNumber = /\d/.test(password);

  const errors: string[] = [];
  if (!minLength) {
    errors.push("Password must be at least 8 characters.");
  }
  if (!hasLetter) {
    errors.push("Password must contain at least one letter.");
  }
  if (!hasNumber) {
    errors.push("Password must contain at least one number.");
  }

  return {
    valid: minLength && hasLetter && hasNumber,
    errors,
    checks: {
      minLength,
      hasLetter,
      hasNumber,
    },
  };
}

export function validateSignUpInput(input: {
  fullName: string;
  email: string;
  password: string;
  confirmPassword: string;
}): SignUpValidationResult {
  const fieldErrors: SignUpValidationResult["fieldErrors"] = {};

  if (!input.fullName.trim() || input.fullName.trim().length < 2) {
    fieldErrors.fullName = "Please enter your full name (at least 2 characters).";
  }

  const trimmedEmail = input.email.trim();
  if (!trimmedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
    fieldErrors.email = "Please enter a valid email address.";
  }

  const pw = validatePassword(input.password);
  if (!pw.valid) {
    fieldErrors.password = pw.errors[0];
  }

  if (input.confirmPassword !== input.password) {
    fieldErrors.confirmPassword = "Passwords do not match.";
  }

  return {
    valid: Object.keys(fieldErrors).length === 0,
    fieldErrors,
  };
}

export function getOtpCooldownRemaining(
  lastSentAtMs: number | null,
  nowMs: number = Date.now(),
  cooldownSeconds: number = OTP_RESEND_COOLDOWN_SECONDS
): number {
  if (lastSentAtMs == null) return 0;
  const elapsedSeconds = Math.floor((nowMs - lastSentAtMs) / 1000);
  if (elapsedSeconds < 0) return cooldownSeconds;
  return Math.max(0, cooldownSeconds - elapsedSeconds);
}

export function canResendOtp(
  lastSentAtMs: number | null,
  nowMs: number = Date.now(),
  cooldownSeconds: number = OTP_RESEND_COOLDOWN_SECONDS
): boolean {
  return getOtpCooldownRemaining(lastSentAtMs, nowMs, cooldownSeconds) === 0;
}

export function isObfuscatedExistingSignup(data: {
  user?: { identities?: unknown[] | null } | null;
} | null | undefined): boolean {
  return Boolean(
    data?.user &&
      Array.isArray(data.user.identities) &&
      data.user.identities.length === 0
  );
}

export type AuthErrorContext =
  | "signup"
  | "signin"
  | "otp"
  | "resend"
  | "reset"
  | "update_password";

export function isEmailNotConfirmedError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const record = err as { code?: string; message?: string };
  const code = String(record.code || "").toLowerCase();
  const msg = String(record.message || "").toLowerCase();
  return code === "email_not_confirmed" || msg.includes("email not confirmed");
}

export function mapAuthErrorMessage(
  err: unknown,
  context: AuthErrorContext
): string {
  const record =
    err && typeof err === "object"
      ? (err as { code?: string; message?: string; status?: number })
      : {};
  const code = String(record.code || "").toLowerCase();
  const msg = String(record.message || "").toLowerCase();
  const status = typeof record.status === "number" ? record.status : undefined;

  if (
    msg.includes("failed to fetch") ||
    msg.includes("network") ||
    msg.includes("fetch failed")
  ) {
    return "Network error. Please check your internet connection and try again.";
  }

  if (
    status === 429 ||
    code.includes("rate_limit") ||
    msg.includes("rate limit") ||
    msg.includes("too many") ||
    msg.includes("security purposes")
  ) {
    return "Too many attempts. Please wait a minute before trying again.";
  }

  if (context === "signin") {
    if (isEmailNotConfirmedError(err)) {
      return "Please confirm your email with the 8-digit verification code first.";
    }
    return "Invalid email or password. Please check your credentials and try again.";
  }

  if (context === "signup") {
    if (
      code === "user_already_exists" ||
      msg.includes("already registered") ||
      msg.includes("already exists")
    ) {
      return "This email may already be registered. Try signing in instead.";
    }
    if (code === "weak_password" || msg.includes("password")) {
      return "Password must be at least 8 characters and include at least one letter and one number.";
    }
    if (
      msg.includes("error sending") ||
      msg.includes("smtp") ||
      msg.includes("dial tcp") ||
      msg.includes("email address not authorized")
    ) {
      return "Unable to send the verification email. Please check your Supabase Custom SMTP settings (host, port 465, Gmail App Password, sender email) and try again.";
    }
    if (msg.includes("database error saving new user")) {
      return "Account profile setup failed in the database. Please make sure supabase/auth_setup.sql has been run in the Supabase SQL Editor.";
    }
    if (
      code === "signup_disabled" ||
      code === "email_provider_disabled" ||
      msg.includes("signups not allowed")
    ) {
      return "Email sign-up is currently disabled in Supabase Authentication settings.";
    }
    if (code === "email_address_invalid" || msg.includes("invalid email")) {
      return "Please enter a valid, deliverable email address.";
    }
    return "Unable to create your account right now. Please try again.";
  }

  if (context === "otp") {
    if (code === "otp_expired" || msg.includes("expired")) {
      return "This verification code has expired. Please request a new code.";
    }
    if (
      code === "otp_disabled" ||
      msg.includes("invalid") ||
      msg.includes("token")
    ) {
      return "Invalid verification code. Please check the 8-digit code and try again.";
    }
    return "Verification failed. Please double-check your 8-digit code or resend a new one.";
  }

  if (context === "resend") {
    return "Could not resend the verification code right now. Please wait a moment and try again.";
  }

  if (context === "reset") {
    return "Unable to send a reset email right now. Please try again in a moment.";
  }

  if (code === "same_password" || msg.includes("different from the old")) {
    return "Please choose a new password that is different from your previous password.";
  }

  return "Could not update your password. Your reset link may have expired — please request a new one.";
}
