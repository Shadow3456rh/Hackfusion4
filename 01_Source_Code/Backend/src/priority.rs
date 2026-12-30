use axum::{http::StatusCode, Json};
use rayon::prelude::*;
use serde::{Deserialize, Serialize};

use crate::math::{js_round, round_decimals};

pub const PRIORITY_FORMULA_TOOLTIP: &str =
    "Priority Score = (severity × 10) × urgency (1.0–2.2) × affected-population factor (1.0–2.0 from public/hazard scope). Report count is never multiplied in and acts strictly as a tiebreaker.";

const HIGH_SCOPE_LOC_KEYWORDS: &[&str] = &[
    "road",
    "highway",
    "chowk",
    "square",
    "junction",
    "market",
    "hospital",
    "school",
    "college",
    "bridge",
    "pipeline",
    "station",
    "main",
    "ward",
];

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PriorityReportSignal {
    pub severity: Option<f64>,
    pub urgency_reason: Option<String>,
    pub emotion_intensity: Option<String>,
    pub safety_risk: Option<bool>,
    pub escalation_flag: Option<bool>,
    pub location_text: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PriorityIncidentInput {
    pub id: Option<String>,
    pub max_severity: f64,
    pub report_count: f64,
    pub has_escalation: Option<bool>,
    #[serde(default)]
    pub reports: Vec<PriorityReportSignal>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IncidentPriorityResult {
    pub id: Option<String>,
    pub score: f64,
    pub severity: f64,
    pub urgency_multiplier: f64,
    pub population_factor: f64,
    pub estimated_affected_population: f64,
    pub tiebreaker_report_count: f64,
    pub tier: String,
    pub tier_class: String,
    pub formula_tooltip: String,
}

pub fn compute_incident_priority(incident: &PriorityIncidentInput) -> IncidentPriorityResult {
    let raw_sev = if incident.max_severity == 0.0 {
        1.0
    } else {
        incident.max_severity
    };
    let severity = raw_sev.clamp(1.0, 5.0);
    let raw_count = if incident.report_count > 0.0 {
        incident.report_count
    } else {
        incident.reports.len() as f64
    };
    let tiebreaker_report_count = raw_count.max(1.0);

    let has_safety_risk = incident
        .reports
        .iter()
        .any(|r| r.safety_risk.unwrap_or(false));
    let has_escalation = incident.has_escalation.unwrap_or(false)
        || incident
            .reports
            .iter()
            .any(|r| r.escalation_flag.unwrap_or(false));
    let has_high_emotion = incident.reports.iter().any(|r| {
        r.emotion_intensity
            .as_deref()
            .map(|s| s.eq_ignore_ascii_case("high"))
            .unwrap_or(false)
            || r.urgency_reason
                .as_deref()
                .map(|s| !s.trim().is_empty())
                .unwrap_or(false)
    });
    let has_medium_emotion = incident.reports.iter().any(|r| {
        r.emotion_intensity
            .as_deref()
            .map(|s| s.eq_ignore_ascii_case("medium"))
            .unwrap_or(false)
    });

    let mut urgency = 1.0_f64;
    if has_safety_risk {
        urgency += 0.5;
    }
    if has_escalation {
        urgency += 0.4;
    }
    if has_high_emotion {
        urgency += 0.3;
    } else if has_medium_emotion {
        urgency += 0.15;
    }
    let urgency = round_decimals(urgency.min(2.2), 100.0);

    let has_broad_location_scope = incident.reports.iter().any(|r| {
        let loc = r.location_text.as_deref().unwrap_or("").to_lowercase();
        HIGH_SCOPE_LOC_KEYWORDS.iter().any(|kw| loc.contains(kw))
    });

    let mut population_factor = 1.0_f64;
    if has_safety_risk || has_broad_location_scope {
        population_factor += 0.4;
    }
    if severity >= 4.0 && (has_safety_risk || has_escalation) {
        population_factor += 0.4;
    }
    let population_factor = round_decimals(population_factor.min(2.0), 100.0);

    let estimated_affected_population = js_round(population_factor * 100.0);
    let score = round_decimals(severity * 10.0 * urgency * population_factor, 10.0);

    let (tier, tier_class) = if score >= 95.0 || severity >= 5.0 {
        ("Critical Priority", "bg-red-100 text-red-700")
    } else if score >= 60.0 || severity == 4.0 {
        ("High Priority", "bg-orange-100 text-orange-700")
    } else if score >= 30.0 || severity == 3.0 {
        ("Moderate Priority", "bg-amber-100 text-amber-700")
    } else {
        ("Low Priority", "bg-green-100 text-green-700")
    };

    IncidentPriorityResult {
        id: incident.id.clone(),
        score,
        severity,
        urgency_multiplier: urgency,
        population_factor,
        estimated_affected_population,
        tiebreaker_report_count,
        tier: tier.to_string(),
        tier_class: tier_class.to_string(),
        formula_tooltip: PRIORITY_FORMULA_TOOLTIP.to_string(),
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PriorityBatchRequest {
    pub incidents: Vec<PriorityIncidentInput>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PriorityBatchResponse {
    pub results: Vec<IncidentPriorityResult>,
}

pub async fn priority_batch_handler(
    Json(req): Json<PriorityBatchRequest>,
) -> (StatusCode, Json<PriorityBatchResponse>) {
    let results = tokio::task::spawn_blocking(move || {
        req.incidents
            .par_iter()
            .map(compute_incident_priority)
            .collect()
    })
    .await
    .unwrap_or_default();

    (StatusCode::OK, Json(PriorityBatchResponse { results }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn high_severity_single_outranks_low_severity_cluster() {
        let high = compute_incident_priority(&PriorityIncidentInput {
            id: Some("high".to_string()),
            max_severity: 5.0,
            report_count: 1.0,
            has_escalation: Some(true),
            reports: vec![PriorityReportSignal {
                severity: Some(5.0),
                urgency_reason: Some("Exposed high-voltage transformer".to_string()),
                emotion_intensity: Some("high".to_string()),
                safety_risk: Some(true),
                escalation_flag: Some(true),
                location_text: Some("Main Road Junction near School".to_string()),
            }],
        });

        let low = compute_incident_priority(&PriorityIncidentInput {
            id: Some("low".to_string()),
            max_severity: 1.0,
            report_count: 10.0,
            has_escalation: Some(false),
            reports: vec![PriorityReportSignal {
                severity: Some(1.0),
                urgency_reason: None,
                emotion_intensity: Some("low".to_string()),
                safety_risk: Some(false),
                escalation_flag: Some(false),
                location_text: Some("Lane 1".to_string()),
            }],
        });

        assert!(high.score > low.score);
        assert_eq!(high.tier, "Critical Priority");
        assert_eq!(low.tier, "Low Priority");
        assert_eq!(high.score, 198.0);
        assert_eq!(low.score, 10.0);
    }
}
