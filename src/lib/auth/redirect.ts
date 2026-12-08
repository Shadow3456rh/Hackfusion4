/**
 * Validates and sanitizes post-auth redirect paths to prevent open-redirect attacks.
 * Only same-origin relative paths starting with a single "/" are accepted.
 */
export function sanitizeNextPath(
  rawNext: string | null | undefined,
  fallback: string = "/report"
): string {
  if (!rawNext) return fallback;

  const trimmed = rawNext.trim();
  if (!trimmed.startsWith("/")) return fallback;
  if (trimmed.startsWith("//") || trimmed.startsWith("/\\")) return fallback;
  if (/[\u0000-\u001f\u007f\\]/.test(trimmed)) return fallback;

  try {
    const decoded = decodeURIComponent(trimmed);
    if (
      !decoded.startsWith("/") ||
      decoded.startsWith("//") ||
      decoded.startsWith("/\\") ||
      decoded.includes("\\")
    ) {
      return fallback;
    }

    const parsed = new URL(trimmed, "https://civitas.local");
    if (parsed.origin !== "https://civitas.local") {
      return fallback;
    }

    if (
      parsed.pathname === "/login" ||
      parsed.pathname.startsWith("/auth/")
    ) {
      return fallback;
    }

    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return fallback;
  }
}

export const OAUTH_LOGIN_ERROR_MESSAGES: Record<string, string> = {
  oauth_denied:
    "Google sign-in was cancelled. You can try again or sign in with email.",
  oauth_missing_code:
    "Sign-in could not be completed because the authorization code was missing. Please try again.",
  oauth_exchange_failed:
    "We couldn't complete Google sign-in right now. Please try again.",
  oauth_error:
    "Google sign-in encountered an unexpected issue. Please try again.",
  session_expired:
    "Your session expired. Please sign in again to continue.",
};

export function getLoginQueryErrorMessage(
  code: string | null | undefined
): string | null {
  if (!code) return null;
  return OAUTH_LOGIN_ERROR_MESSAGES[code] ?? null;
}
