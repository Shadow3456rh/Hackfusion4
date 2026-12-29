use axum::{http::StatusCode, Json};
use rayon::prelude::*;
use serde::{Deserialize, Serialize};

use crate::math::round_decimals;

pub const BREACH_RISK_UNVERIFIED_LABEL: &str = "AI-generated, unverified";
pub const BREACH_RISK_FORMULA_DOC: &str =
    "breachRisk (0–1) = 0.45 × elapsedRatioVsSLA + 0.30 × historicalP90Pressure (cat/taluka p90 ÷ sla_days) + 0.15 × deptBacklogPressure + 0.10 × reopenPenalty, with pre-deadline early warning boost when <= 25% of SLA window remains and p90 >= sla_days. Score >= 0.70 before slaDueAt triggers proactive supervisor escalation.";

const DAY_MS: f64 = 24.0 * 60.0 * 60.0 * 1000.0;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SlaPredictItem {
    pub report_id: String,
    pub status: String,
    pub created_at_ms: f64,
    pub sla_due_at_ms: Option<f64>,
    pub sla_days: f64,
    pub dispute_count: f64,
    pub department_backlog_count: f64,
    pub p90_resolution_days: Option<f64>,
    pub median_resolution_days: Option<f64>,
    pub benchmark_key: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BreachRiskBreakdown {
    pub elapsed_score: f64,
    pub historical_score: f64,
    pub backlog_score: f64,
    pub reopen_score: f64,
    pub p90_resolution_days: Option<f64>,
    pub median_resolution_days: Option<f64>,
    pub sla_days: f64,
    pub department_backlog_count: f64,
    pub dispute_count: f64,
    pub hours_remaining: Option<f64>,
    pub benchmark_key: Option<String>,
    pub formula: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SlaPredictResult {
    pub report_id: String,
    pub breach_risk: f64,
    pub breach_risk_band: String,
    pub breach_risk_label: String,
    pub should_escalate_before_deadline: bool,
    pub breakdown: BreachRiskBreakdown,
}

pub fn predict_breach_risk(item: &SlaPredictItem, now_ms: f64, threshold: f64) -> SlaPredictResult {
    let safe_sla_days = if item.sla_days > 0.0 {
        item.sla_days
    } else {
        7.0
    };

    if item.status == "RESOLVED" || item.status == "CLOSED" {
        return SlaPredictResult {
            report_id: item.report_id.clone(),
            breach_risk: 0.0,
            breach_risk_band: "NONE".to_string(),
            breach_risk_label: BREACH_RISK_UNVERIFIED_LABEL.to_string(),
            should_escalate_before_deadline: false,
            breakdown: BreachRiskBreakdown {
                elapsed_score: 0.0,
                historical_score: 0.0,
                backlog_score: 0.0,
                reopen_score: 0.0,
                p90_resolution_days: item.p90_resolution_days,
                median_resolution_days: item.median_resolution_days,
                sla_days: safe_sla_days,
                department_backlog_count: item.department_backlog_count,
                dispute_count: item.dispute_count,
                hours_remaining: None,
                benchmark_key: item.benchmark_key.clone(),
                formula: BREACH_RISK_FORMULA_DOC.to_string(),
            },
        };
    }

    let sla_window_ms = safe_sla_days * DAY_MS;
    let remaining_ms = match item.sla_due_at_ms {
        Some(due) => due - now_ms,
        None => sla_window_ms - (now_ms - item.created_at_ms),
    };
    let hours_remaining = round_decimals(remaining_ms / (60.0 * 60.0 * 1000.0), 10.0);

    let remaining_fraction = (remaining_ms / sla_window_ms).clamp(0.0, 1.0);
    let elapsed_from_remaining = 1.0 - remaining_fraction;
    let elapsed_from_age = ((now_ms - item.created_at_ms) / sla_window_ms).clamp(0.0, 1.0);
    let effective_elapsed = if remaining_ms <= 0.0 {
        1.0
    } else {
        elapsed_from_remaining.max(elapsed_from_age)
    };
    let elapsed_score = effective_elapsed.powf(0.9).min(1.0);

    let p90 = item.p90_resolution_days;
    let p90_ratio = p90.map(|v| v / safe_sla_days).unwrap_or(0.7);
    let historical_score = match p90 {
        Some(_) => ((p90_ratio - 0.5) / 1.25).clamp(0.0, 1.0),
        None => 0.25,
    };

    let backlog_score = (item.department_backlog_count / 20.0).clamp(0.0, 1.0);
    let reopen_penalty_status = if item.status == "REOPENED" { 0.5 } else { 0.0 };
    let reopen_score = (item.dispute_count * 0.5 + reopen_penalty_status).min(1.0);

    let mut raw_score =
        0.45 * elapsed_score + 0.3 * historical_score + 0.15 * backlog_score + 0.1 * reopen_score;

    if remaining_ms > 0.0 && remaining_fraction <= 0.25 && p90.map(|v| v >= safe_sla_days).unwrap_or(true) {
        raw_score = raw_score.max(0.74);
    }
    if remaining_ms <= 0.0 {
        raw_score = raw_score.max(0.9);
    }

    let breach_risk = round_decimals(raw_score.clamp(0.0, 1.0), 1000.0);
    let safe_threshold = if threshold.is_finite() { threshold } else { 0.7 };

    let breach_risk_band = if remaining_ms <= 0.0 {
        "BREACHED"
    } else if breach_risk >= 0.85 {
        "CRITICAL"
    } else if breach_risk >= safe_threshold {
        "HIGH"
    } else if breach_risk >= 0.4 {
        "MEDIUM"
    } else {
        "LOW"
    };

    let should_escalate_before_deadline = remaining_ms > 0.0 && breach_risk >= safe_threshold;

    SlaPredictResult {
        report_id: item.report_id.clone(),
        breach_risk,
        breach_risk_band: breach_risk_band.to_string(),
        breach_risk_label: BREACH_RISK_UNVERIFIED_LABEL.to_string(),
        should_escalate_before_deadline,
        breakdown: BreachRiskBreakdown {
            elapsed_score: round_decimals(elapsed_score, 1000.0),
            historical_score: round_decimals(historical_score, 1000.0),
            backlog_score: round_decimals(backlog_score, 1000.0),
            reopen_score: round_decimals(reopen_score, 1000.0),
            p90_resolution_days: p90,
            median_resolution_days: item.median_resolution_days,
            sla_days: safe_sla_days,
            department_backlog_count: item.department_backlog_count,
            dispute_count: item.dispute_count,
            hours_remaining: Some(hours_remaining),
            benchmark_key: item.benchmark_key.clone(),
            formula: BREACH_RISK_FORMULA_DOC.to_string(),
        },
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SlaBatchRequest {
    pub now_ms: f64,
    #[serde(default = "default_threshold")]
    pub high_risk_threshold: f64,
    pub items: Vec<SlaPredictItem>,
}

fn default_threshold() -> f64 {
    0.7
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SlaBatchResponse {
    pub results: Vec<SlaPredictResult>,
}

pub async fn sla_batch_handler(
    Json(req): Json<SlaBatchRequest>,
) -> (StatusCode, Json<SlaBatchResponse>) {
    let results = tokio::task::spawn_blocking(move || {
        req.items
            .par_iter()
            .map(|item| predict_breach_risk(item, req.now_ms, req.high_risk_threshold))
            .collect()
    })
    .await
    .unwrap_or_default();

    (StatusCode::OK, Json(SlaBatchResponse { results }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolved_early_warning_and_breached_match_ts_rules() {
        let now = 1_700_000_000_000.0;

        let resolved = predict_breach_risk(
            &SlaPredictItem {
                report_id: "r1".to_string(),
                status: "RESOLVED".to_string(),
                created_at_ms: now - 5.0 * DAY_MS,
                sla_due_at_ms: Some(now - DAY_MS),
                sla_days: 3.0,
                dispute_count: 1.0,
                department_backlog_count: 10.0,
                p90_resolution_days: Some(5.0),
                median_resolution_days: Some(2.0),
                benchmark_key: Some("CAT:1".to_string()),
            },
            now,
            0.7,
        );
        assert_eq!(resolved.breach_risk, 0.0);
        assert_eq!(resolved.breach_risk_band, "NONE");
        assert_eq!(resolved.breakdown.hours_remaining, None);

        let early = predict_breach_risk(
            &SlaPredictItem {
                report_id: "r2".to_string(),
                status: "IN_PROGRESS".to_string(),
                created_at_ms: now - 2.0 * DAY_MS,
                sla_due_at_ms: Some(now + 2.0 * 3_600_000.0),
                sla_days: 3.0,
                dispute_count: 0.0,
                department_backlog_count: 0.0,
                p90_resolution_days: Some(4.0),
                median_resolution_days: Some(2.5),
                benchmark_key: None,
            },
            now,
            0.7,
        );
        assert!(early.breach_risk >= 0.74);
        assert!(early.should_escalate_before_deadline);

        let breached = predict_breach_risk(
            &SlaPredictItem {
                report_id: "r3".to_string(),
                status: "RECEIVED".to_string(),
                created_at_ms: now - 4.0 * DAY_MS,
                sla_due_at_ms: Some(now - 2.55 * 3_600_000.0),
                sla_days: 3.0,
                dispute_count: 0.0,
                department_backlog_count: 0.0,
                p90_resolution_days: None,
                median_resolution_days: None,
                benchmark_key: None,
            },
            now,
            0.7,
        );
        assert!(breached.breach_risk >= 0.9);
        assert_eq!(breached.breach_risk_band, "BREACHED");
        assert_eq!(breached.breakdown.hours_remaining, Some(-2.5));
    }
}
