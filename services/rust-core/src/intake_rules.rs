use std::sync::OnceLock;

use aho_corasick::AhoCorasick;
use axum::{http::StatusCode, Json};
use regex::Regex;
use serde::{Deserialize, Serialize};

use crate::status::detect_language_code;

fn profanity_regexes() -> &'static [Regex] {
    static RES: OnceLock<Vec<Regex>> = OnceLock::new();
    RES.get_or_init(|| {
        vec![
            Regex::new(r"(?i)\b(fuck|shit|damn|ass|bitch|bastard|crap|dick|hell)\w*").unwrap(),
            Regex::new(r"(?i)\b(saala|saale|saali|chutiya|madarchod|behenchod|bc|mc|gaand|gaandu|harami|haramkhor|kamina|kamine|kamini|gadha|ullu|bakchod|bakchodi|bhosdike|bsdk|lodu|laude|randi|ch+ut)\w*").unwrap(),
            Regex::new(r"(?i)\b(zhavnya|zhavla|bokya|aai\s*zhavadya|jhava|chinal)\w*").unwrap(),
        ]
    })
}

fn threat_ac() -> &'static AhoCorasick {
    static AC: OnceLock<AhoCorasick> = OnceLock::new();
    AC.get_or_init(|| {
        AhoCorasick::builder()
            .ascii_case_insensitive(true)
            .build([
                "kill",
                "murder",
                "suicide",
                "self harm",
                "self-harm",
                "burn it down",
                "bomb",
                "attack",
                "weapon",
                "knife",
                "gun",
                "assault",
                "rape",
                "molest",
                "harass",
                "child abuse",
                "jaanse maar",
                "jaan se maar",
            ])
            .unwrap()
    })
}

fn safety_ac() -> &'static AhoCorasick {
    static AC: OnceLock<AhoCorasick> = OnceLock::new();
    AC.get_or_init(|| {
        AhoCorasick::builder()
            .ascii_case_insensitive(true)
            .build([
                "live wire",
                "open wire",
                "electric shock",
                "electrocution",
                "collapsed",
                "sinkhole",
                "open manhole",
                "flooding",
                "fire",
                "gas leak",
                "sparking",
                "transformer",
                "accident",
                "injury",
                "danger",
                "hospital",
                "school",
                "toxic",
                "chemical",
                "sewage overflow",
                "contaminated water",
            ])
            .unwrap()
    })
}

fn greeting_only_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"(?i)^(?:hi|hello|hey|namaste|namaskar|thanks?|thank\s+you|ok(?:ay)?|test|testing|yes|no|bye|shukriya|dhanyawad)[.!?\s]*$").unwrap()
    })
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IntakeRulesRequest {
    pub transcript: String,
    pub language: Option<String>,
    pub category_id: Option<String>,
    pub category: Option<String>,
    pub location_text: Option<String>,
    pub duration_text: Option<String>,
    pub confidence: Option<f64>,
    #[serde(default)]
    pub questions_asked: usize,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IntakeRulesResponse {
    pub detected_language: String,
    pub missing_fields: Vec<String>,
    pub is_vague_or_brief: bool,
    pub abusive_language: bool,
    pub escalation_floor: bool,
    pub safety_floor: bool,
    pub should_force_followup: bool,
    pub should_complete_followup: bool,
    pub next_slot: Option<String>,
}

pub fn evaluate_intake_rules(req: &IntakeRulesRequest) -> IntakeRulesResponse {
    let text = req.transcript.trim();
    let detected_language = req
        .language
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty() && *s != "auto")
        .map(|s| s.to_string())
        .unwrap_or_else(|| detect_language_code(text).to_string());

    let word_count = text
        .split_whitespace()
        .filter(|w| w.chars().any(char::is_alphanumeric))
        .count();
    let is_greeting_only = greeting_only_regex().is_match(text);
    let is_vague_or_brief = is_greeting_only || word_count < 4;

    let abusive_language = profanity_regexes().iter().any(|re| re.is_match(text));
    let escalation_floor = threat_ac().find(text).is_some();
    let safety_floor = escalation_floor || safety_ac().find(text).is_some();

    let has_location = req
        .location_text
        .as_deref()
        .map(str::trim)
        .is_some_and(|s| !s.is_empty());
    let has_duration = req
        .duration_text
        .as_deref()
        .map(str::trim)
        .is_some_and(|s| !s.is_empty());
    let has_category = req
        .category_id
        .as_deref()
        .map(str::trim)
        .is_some_and(|s| !s.is_empty())
        || req
            .category
            .as_deref()
            .map(str::trim)
            .is_some_and(|s| !s.is_empty() && !s.eq_ignore_ascii_case("uncategorized"));

    let mut missing_fields = Vec::new();
    if is_vague_or_brief || !has_category || req.confidence.is_some_and(|c| c < 0.55) {
        missing_fields.push("issue_details".to_string());
    }
    if !has_location {
        missing_fields.push("location".to_string());
    }
    if !has_duration {
        missing_fields.push("duration".to_string());
    }

    let should_complete_followup = req.questions_asked >= 3
        || (!is_vague_or_brief && has_category && has_location && req.questions_asked >= 1);

    let should_force_followup =
        req.questions_asked == 0 && (is_vague_or_brief || !has_location || !has_category);

    let next_slot = if should_complete_followup {
        None
    } else if missing_fields.iter().any(|f| f == "issue_details") {
        Some("issue_details".to_string())
    } else if !has_location {
        Some("location".to_string())
    } else if !safety_floor && req.questions_asked < 2 {
        Some("safety".to_string())
    } else if !has_duration {
        Some("duration".to_string())
    } else {
        None
    };

    IntakeRulesResponse {
        detected_language,
        missing_fields,
        is_vague_or_brief,
        abusive_language,
        escalation_floor,
        safety_floor,
        should_force_followup,
        should_complete_followup,
        next_slot,
    }
}

pub async fn intake_rules_handler(
    Json(req): Json<IntakeRulesRequest>,
) -> (StatusCode, Json<IntakeRulesResponse>) {
    (StatusCode::OK, Json(evaluate_intake_rules(&req)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn flags_vague_greeting_profanity_and_safety_floors() {
        let vague = evaluate_intake_rules(&IntakeRulesRequest {
            transcript: "hello".to_string(),
            language: None,
            category_id: None,
            category: None,
            location_text: None,
            duration_text: None,
            confidence: Some(0.9),
            questions_asked: 0,
        });
        assert!(vague.is_vague_or_brief);
        assert!(vague.should_force_followup);
        assert!(!vague.should_complete_followup);
        assert_eq!(vague.next_slot.as_deref(), Some("issue_details"));

        let danger = evaluate_intake_rules(&IntakeRulesRequest {
            transcript: "This damn live wire near school is sparking for 2 days".to_string(),
            language: None,
            category_id: Some("C005".to_string()),
            category: Some("Electricity".to_string()),
            location_text: Some("Main School Road".to_string()),
            duration_text: Some("2 days".to_string()),
            confidence: Some(0.92),
            questions_asked: 3,
        });
        assert!(danger.abusive_language);
        assert!(danger.safety_floor);
        assert!(!danger.escalation_floor);
        assert!(danger.should_complete_followup);
        assert_eq!(danger.next_slot, None);

        let threat = evaluate_intake_rules(&IntakeRulesRequest {
            transcript: "He threatened to kill someone at the ward office".to_string(),
            language: None,
            category_id: None,
            category: None,
            location_text: None,
            duration_text: None,
            confidence: Some(0.7),
            questions_asked: 0,
        });
        assert!(threat.escalation_floor);
        assert!(threat.safety_floor);
    }
}
