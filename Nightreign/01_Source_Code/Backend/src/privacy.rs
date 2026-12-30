use std::sync::OnceLock;

use aho_corasick::AhoCorasickBuilder;
use axum::{http::StatusCode, Json};
use regex::Regex;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Default, Deserialize, Serialize)]
pub struct RawIdentityInput {
    pub name: Option<String>,
    pub phone: Option<String>,
    pub email: Option<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct MaskedIdentity {
    pub name: Option<String>,
    pub phone: Option<String>,
    pub email: Option<String>,
    pub masked: bool,
}

#[derive(Debug, Clone, Copy)]
pub enum MaskKind {
    Name,
    Phone,
    Email,
}

/// Matches `maskFieldValue` in `src/lib/privacy/identity.ts` character-for-character.
pub fn mask_field_value(value: Option<&str>, kind: MaskKind) -> Option<String> {
    let raw = value?;
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }

    match kind {
        MaskKind::Phone => {
            let digits: String = trimmed.chars().filter(|c| c.is_ascii_digit()).collect();
            let tail = if digits.len() >= 2 {
                &digits[digits.len() - 2..]
            } else if !digits.is_empty() {
                digits.as_str()
            } else {
                "**"
            };
            Some(format!("******{tail}"))
        }
        MaskKind::Email => {
            let parts: Vec<&str> = trimmed.split('@').collect();
            if parts.len() != 2 {
                return Some("[REDACTED_EMAIL]".to_string());
            }
            let first = parts[0].chars().next().unwrap_or('*');
            Some(format!("{first}***@{}", parts[1]))
        }
        MaskKind::Name => {
            let first = trimmed.chars().next().unwrap_or('*');
            Some(format!("{first}***"))
        }
    }
}

pub fn mask_identity(identity: Option<&RawIdentityInput>) -> MaskedIdentity {
    match identity {
        None => MaskedIdentity {
            name: None,
            phone: None,
            email: None,
            masked: true,
        },
        Some(id) => MaskedIdentity {
            name: mask_field_value(id.name.as_deref(), MaskKind::Name),
            phone: mask_field_value(id.phone.as_deref(), MaskKind::Phone),
            email: mask_field_value(id.email.as_deref(), MaskKind::Email),
            masked: true,
        },
    }
}

fn replace_pattern_ci(text: &str, pattern: &str, replacement: &str) -> String {
    if pattern.is_empty() {
        return text.to_string();
    }
    if pattern.is_ascii() {
        if let Ok(ac) = AhoCorasickBuilder::new()
            .ascii_case_insensitive(true)
            .build([pattern])
        {
            return ac.replace_all(text, &[replacement]);
        }
    }
    // Unicode-safe case-insensitive linear-time fallback via Rust's DFA regex engine (ReDoS-proof)
    let escaped = regex::escape(pattern);
    if let Ok(re) = Regex::new(&format!("(?i){escaped}")) {
        return re.replace_all(text, regex::NoExpand(replacement)).into_owned();
    }
    text.replace(pattern, replacement)
}

fn email_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}").unwrap())
}

fn aadhaar_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"\b\d{4}[\s\-]?\d{4}[\s\-]?\d{4}\b").unwrap())
}

fn indian_phone_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"(?:\+91[\s\-]?)?\b[6-9]\d{9}\b").unwrap())
}

/// Scrubs known identity strings in the exact same order as `scrubIdentityFromText` in TS.
/// When `scrub_incidental_pii` is true, also applies linear-time regex scrubbing for incidental
/// emails, Indian mobile numbers, and Aadhaar-like 12-digit numbers.
pub fn scrub_text(
    text: Option<&str>,
    identity: Option<&RawIdentityInput>,
    scrub_incidental_pii: bool,
) -> Option<String> {
    let mut result = text?.to_string();

    if let Some(id) = identity {
        if let Some(email) = id.email.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            let masked = mask_field_value(Some(email), MaskKind::Email)
                .unwrap_or_else(|| "[REDACTED_EMAIL]".to_string());
            result = replace_pattern_ci(&result, email, &masked);
        }

        if let Some(raw_phone) = id.phone.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            let masked = mask_field_value(Some(raw_phone), MaskKind::Phone)
                .unwrap_or_else(|| "[REDACTED_PHONE]".to_string());
            result = replace_pattern_ci(&result, raw_phone, &masked);

            let digits_only: String = raw_phone.chars().filter(|c| c.is_ascii_digit()).collect();
            if digits_only.len() >= 6 {
                result = result.replace(&digits_only, &masked);
            }
        }

        if let Some(name) = id
            .name
            .as_deref()
            .map(str::trim)
            .filter(|s| s.chars().count() >= 2)
        {
            let masked = mask_field_value(Some(name), MaskKind::Name)
                .unwrap_or_else(|| "[REDACTED_NAME]".to_string());
            result = replace_pattern_ci(&result, name, &masked);
        }
    }

    if scrub_incidental_pii {
        result = email_regex()
            .replace_all(&result, |caps: &regex::Captures<'_>| {
                mask_field_value(caps.get(0).map(|m| m.as_str()), MaskKind::Email)
                    .unwrap_or_else(|| "[REDACTED_EMAIL]".to_string())
            })
            .into_owned();

        result = aadhaar_regex()
            .replace_all(&result, "[REDACTED_ID]")
            .into_owned();

        result = indian_phone_regex()
            .replace_all(&result, |caps: &regex::Captures<'_>| {
                mask_field_value(caps.get(0).map(|m| m.as_str()), MaskKind::Phone)
                    .unwrap_or_else(|| "[REDACTED_PHONE]".to_string())
            })
            .into_owned();
    }

    Some(result)
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScrubItemRequest {
    pub id: String,
    pub texts: Vec<Option<String>>,
    pub identity: Option<RawIdentityInput>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScrubBatchRequest {
    pub items: Vec<ScrubItemRequest>,
    #[serde(default)]
    pub scrub_incidental_pii: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScrubItemResponse {
    pub id: String,
    pub texts: Vec<Option<String>>,
    pub masked_identity: MaskedIdentity,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScrubBatchResponse {
    pub items: Vec<ScrubItemResponse>,
}

pub async fn scrub_handler(
    Json(req): Json<ScrubBatchRequest>,
) -> (StatusCode, Json<ScrubBatchResponse>) {
    let scrub_incidental = req.scrub_incidental_pii;
    let items = req
        .items
        .into_iter()
        .map(|item| {
            let masked_identity = mask_identity(item.identity.as_ref());
            let texts = item
                .texts
                .into_iter()
                .map(|t| scrub_text(t.as_deref(), item.identity.as_ref(), scrub_incidental))
                .collect();
            ScrubItemResponse {
                id: item.id,
                texts,
                masked_identity,
            }
        })
        .collect();

    (StatusCode::OK, Json(ScrubBatchResponse { items }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn masks_identity_fields_with_exact_ts_parity() {
        assert_eq!(
            mask_field_value(Some("9876543210"), MaskKind::Phone),
            Some("******10".to_string())
        );
        assert_eq!(
            mask_field_value(Some("alice@example.com"), MaskKind::Email),
            Some("a***@example.com".to_string())
        );
        assert_eq!(
            mask_field_value(Some("not-an-email"), MaskKind::Email),
            Some("[REDACTED_EMAIL]".to_string())
        );
        assert_eq!(
            mask_field_value(Some("Asha Verma"), MaskKind::Name),
            Some("A***".to_string())
        );
    }

    #[test]
    fn scrubs_known_identity_and_optional_incidental_pii() {
        let id = RawIdentityInput {
            name: Some("Asha Verma".to_string()),
            phone: Some("+91 98765-43210".to_string()),
            email: Some("asha@nagpur.gov".to_string()),
        };
        let input = "Caller asha verma (+91 98765-43210 / 919876543210) emailed ASHA@nagpur.gov";
        let scrubbed = scrub_text(Some(input), Some(&id), false).unwrap();
        assert_eq!(
            scrubbed,
            "Caller A*** (******10 / ******10) emailed a***@nagpur.gov"
        );

        let extra = "Contact other@example.com or 9123456789, id 1234 5678 9012";
        let scrubbed_extra = scrub_text(Some(extra), None, true).unwrap();
        assert!(scrubbed_extra.contains("o***@example.com"));
        assert!(scrubbed_extra.contains("******89"));
        assert!(scrubbed_extra.contains("[REDACTED_ID]"));
    }

    #[test]
    fn handles_unicode_and_redos_inputs_safely() {
        let id = RawIdentityInput {
            name: Some("राहुल".to_string()),
            phone: None,
            email: None,
        };
        let out = scrub_text(Some("शिकायतकर्ता राहुल ने रिपोर्ट दी"), Some(&id), false).unwrap();
        assert_eq!(out, "शिकायतकर्ता र*** ने रिपोर्ट दी");

        // Pathological input that could stall backtracking regex engines
        let evil = format!("{}!", "a".repeat(20_000));
        let start = std::time::Instant::now();
        let _ = scrub_text(Some(&evil), Some(&id), true);
        assert!(start.elapsed().as_millis() < 200);
    }
}
