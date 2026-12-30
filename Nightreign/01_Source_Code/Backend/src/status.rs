use std::sync::OnceLock;

use aho_corasick::AhoCorasickBuilder;
use axum::{http::StatusCode, Json};
use regex::Regex;
use serde::{Deserialize, Serialize};

fn tracking_ref_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"(?i)\bCL-\d{4}-[A-Z]{3}-\d{5}\b").unwrap())
}

const ROMAN_MARATHI_WORDS: &[&str] = &[
    "aahe", "aahet", "ahe", "ahet", "aamhi", "amhi", "aamcha", "aamchi", "majha", "majhi",
    "kuthe", "kothe", "kaay", "kiti", "kasa", "kashi", "kase", "khup", "khoop", "motha",
    "khadda", "khadde", "jhala", "jhali", "zala", "zali", "yethe", "ithe", "tithe",
    "takraar", "takrar", "pahije", "durust", "divas", "nagarpalika", "mahanagarpalika",
    "gatar", "durgandhi", "vahtuk",
];

const ROMAN_HINDI_WORDS: &[&str] = &[
    "hai", "hain", "hoon", "hun", "nahin", "kahan", "kaha", "kidhar", "yahan", "wahan",
    "kaise", "kyun", "bahut", "bohot", "pani", "paani", "sadak", "gaddha", "gaddhe",
    "kachra", "gandagi", "kharab", "toota", "tooti", "karo", "kijiye", "raha", "rahi",
    "jaldi", "bijli", "shikayat", "samasya", "madad", "chahiye", "mera", "meri", "mere",
    "kahan", "batao", "status",
];

const DEVANAGARI_MARATHI_MARKERS: &[&str] = &[
    "आहे", "आहेत", "नाही", "येथे", "इथे", "तिथे", "माझ्या", "माझी", "माझे", "आमच्या",
    "तक्रार", "कृपया", "आम्ही", "झाले", "झाला", "झाली", "पाहिजे", "लवकर", "महापालिका",
    "प्रभाग", "खड्डा", "दिवा", "नळ", "वीज", "सांगा", "रिपोर्ट", "ट्रॅकिंग",
];

const DEVANAGARI_HINDI_MARKERS: &[&str] = &[
    "है", "हैं", "नहीं", "मेरा", "मेरी", "मेरे", "हमारा", "सड़क", "गड्ढा", "शिकायत",
    "समस्या", "जल्दी", "नाली", "टूटा", "खराब", "चाहिए", "नगर", "निगम", "बताइए",
];

/// Deterministic script + lexicon Indian language detector matching `detectIndianLanguage()`.
pub fn detect_language_code(text: &str) -> &'static str {
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return "en";
    }

    let (mut dev, mut tamil, mut telugu, mut kannada, mut malayalam, mut bengali) =
        (0usize, 0usize, 0usize, 0usize, 0usize, 0usize);
    let (mut gujarati, mut gurmukhi, mut odia, mut arabic) = (0usize, 0usize, 0usize, 0usize);

    for ch in trimmed.chars() {
        match ch as u32 {
            0x0900..=0x097F => dev += 1,
            0x0980..=0x09FF => bengali += 1,
            0x0A00..=0x0A7F => gurmukhi += 1,
            0x0A80..=0x0AFF => gujarati += 1,
            0x0B00..=0x0B7F => odia += 1,
            0x0B80..=0x0BFF => tamil += 1,
            0x0C00..=0x0C7F => telugu += 1,
            0x0C80..=0x0CFF => kannada += 1,
            0x0D00..=0x0D7F => malayalam += 1,
            0x0600..=0x06FF | 0xFB50..=0xFDFF | 0xFE70..=0xFEFF => arabic += 1,
            _ => {}
        }
    }

    let script_scores = [
        ("ta", tamil),
        ("te", telugu),
        ("kn", kannada),
        ("ml", malayalam),
        ("bn", bengali),
        ("gu", gujarati),
        ("pa", gurmukhi),
        ("or", odia),
        ("ur", arabic),
    ];
    if let Some((code, count)) = script_scores.into_iter().max_by_key(|(_, c)| *c) {
        if count >= 2 && count >= dev {
            return code;
        }
    }

    if dev >= 2 {
        let mr_hits = DEVANAGARI_MARATHI_MARKERS
            .iter()
            .filter(|w| trimmed.contains(*w))
            .count();
        let hi_hits = DEVANAGARI_HINDI_MARKERS
            .iter()
            .filter(|w| trimmed.contains(*w))
            .count();
        if mr_hits > hi_hits {
            return "mr";
        }
        return "hi";
    }

    let lower = trimmed.to_lowercase();
    let words: Vec<&str> = lower
        .split(|c: char| !c.is_alphanumeric())
        .filter(|w| !w.is_empty())
        .collect();

    let mr_roman = words
        .iter()
        .filter(|w| ROMAN_MARATHI_WORDS.contains(*w))
        .count();
    let hi_roman = words
        .iter()
        .filter(|w| ROMAN_HINDI_WORDS.contains(*w) && **w != "status")
        .count();

    if mr_roman >= 1 && mr_roman > hi_roman {
        return "mr";
    }
    if hi_roman >= 2 || (hi_roman >= 1 && words.len() <= 6) {
        return "hi";
    }
    "en"
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StatusParseRequest {
    pub query: String,
    #[serde(default)]
    pub known_talukas: Vec<String>,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct StatusParseResponse {
    pub tracking_ref: Option<String>,
    pub issue_description: Option<String>,
    pub area: Option<String>,
    pub language: String,
    pub resolved_deterministically: bool,
}

pub fn parse_status_query(query: &str, known_talukas: &[String]) -> StatusParseResponse {
    let trimmed = query.trim();
    let language = detect_language_code(trimmed).to_string();

    let tracking_ref = tracking_ref_regex()
        .find(trimmed)
        .map(|m| m.as_str().to_uppercase());

    let area = if !known_talukas.is_empty() && !trimmed.is_empty() {
        let non_empty: Vec<&str> = known_talukas
            .iter()
            .map(String::as_str)
            .filter(|s| s.trim().len() >= 2)
            .collect();
        if non_empty.is_empty() {
            None
        } else {
            AhoCorasickBuilder::new()
                .ascii_case_insensitive(true)
                .build(&non_empty)
                .ok()
                .and_then(|ac| ac.find(trimmed).map(|m| non_empty[m.pattern().as_usize()].to_string()))
        }
    } else {
        None
    };

    let resolved_deterministically = tracking_ref.is_some() || area.is_some();

    let issue_description = if tracking_ref.is_some() && trimmed.len() <= 24 {
        None
    } else if !trimmed.is_empty() {
        Some(trimmed.to_string())
    } else {
        None
    };

    StatusParseResponse {
        tracking_ref,
        issue_description,
        area,
        language,
        resolved_deterministically,
    }
}

pub async fn status_parse_handler(
    Json(req): Json<StatusParseRequest>,
) -> (StatusCode, Json<StatusParseResponse>) {
    (
        StatusCode::OK,
        Json(parse_status_query(&req.query, &req.known_talukas)),
    )
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StatusRenderRequest {
    #[serde(default = "default_lang")]
    pub language: String,
    pub tracking_ref: String,
    pub status: String,
    pub category: String,
    pub location_text: Option<String>,
    pub cluster_report_count: Option<usize>,
    pub last_status_note: Option<String>,
}

fn default_lang() -> String {
    "en".to_string()
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StatusRenderResponse {
    pub response: String,
}

pub fn render_status_response(req: &StatusRenderRequest) -> StatusRenderResponse {
    let status = req.status.trim().to_uppercase();
    let lang = req.language.trim().to_lowercase();
    let loc_suffix = req
        .location_text
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|l| match lang.as_str() {
            "hi" => format!(" ({l})"),
            "mr" => format!(" ({l})"),
            _ => format!(" near {l}"),
        })
        .unwrap_or_default();

    let cluster_count = req.cluster_report_count.unwrap_or(1);
    let note_clean = req
        .last_status_note
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());

    let response = match lang.as_str() {
        "hi" => {
            let status_line = match status.as_str() {
                "RECEIVED" => "आपकी रिपोर्ट प्राप्त हो गई है और समीक्षा में है।",
                "ACKNOWLEDGED" => "अधिकारियों ने इस शिकायत को स्वीकार कर लिया है।",
                "UNDER_REVIEW" => "आपकी रिपोर्ट वर्तमान में मानव अधिकारी की समीक्षा में है।",
                "IN_PROGRESS" => "इस समस्या को हल करने का कार्य प्रगति पर है।",
                "REOPENED" => "इस शिकायत को आगे की समीक्षा के लिए पुनः खोला गया है।",
                "RESOLVED" | "CLOSED" => "यह समस्या हल हो चुकी है।",
                _ => "आपकी रिपोर्ट की वर्तमान स्थिति अपडेट हो रही है।",
            };
            let mut msg = format!(
                "शिकायत {} ({}{}): {}",
                req.tracking_ref, req.category, loc_suffix, status_line
            );
            if cluster_count > 1 {
                msg.push_str(&format!(
                    " इस समान समस्या पर कुल {} नागरिकों ने रिपोर्ट दर्ज की है।",
                    cluster_count
                ));
            }
            if let Some(note) = note_clean {
                msg.push_str(&format!(" नवीनतम टिप्पणी: {}", note));
            }
            msg
        }
        "mr" => {
            let status_line = match status.as_str() {
                "RECEIVED" => "तुमचा अहवाल प्राप्त झाला असून त्याचे पुनरावलोकन सुरू आहे.",
                "ACKNOWLEDGED" => "अधिकाऱ्यांनी या समस्येची दखल घेतली आहे.",
                "UNDER_REVIEW" => "तुमचा अहवाल सध्या मानवी अधिकाऱ्याच्या पुनरावलोकनाखाली आहे.",
                "IN_PROGRESS" => "ही समस्या सोडवण्याचे काम सुरू आहे.",
                "REOPENED" => "ही तक्रार पुढील पुनरावलोकनासाठी पुन्हा उघडण्यात आली आहे.",
                "RESOLVED" | "CLOSED" => "ही समस्या सोडवण्यात आली आहे.",
                _ => "तुमच्या अहवालाची सद्यस्थिती अद्ययावत होत आहे.",
            };
            let mut msg = format!(
                "तक्रार {} ({}{}): {}",
                req.tracking_ref, req.category, loc_suffix, status_line
            );
            if cluster_count > 1 {
                msg.push_str(&format!(
                    " या समान समस्येवर एकूण {} नागरिकांनी तक्रार नोंदवली आहे.",
                    cluster_count
                ));
            }
            if let Some(note) = note_clean {
                msg.push_str(&format!(" ताजी नोंद: {}", note));
            }
            msg
        }
        _ => {
            let status_line = match status.as_str() {
                "RECEIVED" => "Your report has been received and is being reviewed.",
                "ACKNOWLEDGED" => "Authorities have acknowledged the issue.",
                "UNDER_REVIEW" => "Your report is currently under human officer review.",
                "IN_PROGRESS" => "Work is underway to resolve this.",
                "REOPENED" => "This grievance has been reopened for further review.",
                "RESOLVED" | "CLOSED" => "This issue has been resolved.",
                _ => "Your report status is currently being updated.",
            };
            let mut msg = format!(
                "Report {} ({}{}): {}",
                req.tracking_ref, req.category, loc_suffix, status_line
            );
            if cluster_count > 1 {
                msg.push_str(&format!(
                    " {} citizens have reported the same issue in this cluster.",
                    cluster_count
                ));
            }
            if let Some(note) = note_clean {
                msg.push_str(&format!(" Latest update: {}", note));
            }
            msg
        }
    };

    StatusRenderResponse { response }
}

pub async fn status_render_handler(
    Json(req): Json<StatusRenderRequest>,
) -> (StatusCode, Json<StatusRenderResponse>) {
    (StatusCode::OK, Json(render_status_response(&req)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_tracking_ref_and_taluka_deterministically() {
        let talukas = vec!["Kinwat".to_string(), "Bhokar".to_string()];
        let parsed = parse_status_query("track cl-2026-civ-00421 please", &talukas);
        assert_eq!(parsed.tracking_ref.as_deref(), Some("CL-2026-CIV-00421"));
        assert_eq!(parsed.language, "en");
        assert!(parsed.resolved_deterministically);

        let area_only = parse_status_query("water issue in kinwat", &talukas);
        assert_eq!(area_only.area.as_deref(), Some("Kinwat"));
        assert!(area_only.resolved_deterministically);

        let vague = parse_status_query("hey what happened to my issue", &talukas);
        assert!(!vague.resolved_deterministically);
        assert_eq!(vague.tracking_ref, None);
    }

    #[test]
    fn renders_localized_factual_status_messages() {
        let en = render_status_response(&StatusRenderRequest {
            language: "en".to_string(),
            tracking_ref: "CL-2026-CIV-00001".to_string(),
            status: "IN_PROGRESS".to_string(),
            category: "Roads".to_string(),
            location_text: Some("Sitabuldi".to_string()),
            cluster_report_count: Some(4),
            last_status_note: Some("Crew dispatched".to_string()),
        });
        assert!(en.response.contains("CL-2026-CIV-00001"));
        assert!(en.response.contains("4 citizens"));
        assert!(en.response.contains("Crew dispatched"));

        let hi = render_status_response(&StatusRenderRequest {
            language: "hi".to_string(),
            tracking_ref: "CL-2026-CIV-00002".to_string(),
            status: "UNDER_REVIEW".to_string(),
            category: "Water".to_string(),
            location_text: None,
            cluster_report_count: Some(1),
            last_status_note: None,
        });
        assert!(hi.response.contains("मानव अधिकारी"));

        let mr = render_status_response(&StatusRenderRequest {
            language: "mr".to_string(),
            tracking_ref: "CL-2026-CIV-00003".to_string(),
            status: "RESOLVED".to_string(),
            category: "Waste".to_string(),
            location_text: None,
            cluster_report_count: Some(2),
            last_status_note: None,
        });
        assert!(mr.response.contains("सोडवण्यात आली"));
    }
}
