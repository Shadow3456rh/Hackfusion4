use serde::{Deserialize, Serialize};

pub const SLA_FEATURE_COUNT: usize = 8;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CategoryPredictRequest {
    pub text: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CategoryTopItem {
    pub category_id: String,
    pub probability: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CategoryPredictResponse {
    pub category_id: String,
    pub confidence: f64,
    pub top3: Vec<CategoryTopItem>,
    pub vocab_coverage: f64,
    pub ood_score: f64,
    pub ood_flag: bool,
    pub model_version: String,
    pub cached: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SlaMlItem {
    pub report_id: String,
    pub elapsed_ratio: f64,
    pub p90_ratio: f64,
    pub backlog_norm: f64,
    pub reopen_score: f64,
    pub sla_days: f64,
    pub is_sensitive: bool,
    pub is_high_or_critical: bool,
    pub cat_breach_rate: f64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SlaMlBatchRequest {
    pub items: Vec<SlaMlItem>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SlaMlResult {
    pub report_id: String,
    pub breach_probability: f64,
    pub model_version: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SlaMlBatchResponse {
    pub results: Vec<SlaMlResult>,
    pub model_version: String,
}

/// Validates ML category inference output before returning it to callers.
pub fn validate_category_output(res: &CategoryPredictResponse) -> Result<(), String> {
    if res.category_id.trim().is_empty() {
        return Err("Empty category_id returned by ML model".to_string());
    }
    if !res.confidence.is_finite() || !(0.0..=1.0).contains(&res.confidence) {
        return Err(format!("Invalid confidence value: {}", res.confidence));
    }
    if !res.ood_score.is_finite() || !(0.0..=1.0).contains(&res.ood_score) {
        return Err(format!("Invalid ood_score value: {}", res.ood_score));
    }
    if !res.vocab_coverage.is_finite() || !(0.0..=1.0).contains(&res.vocab_coverage) {
        return Err(format!(
            "Invalid vocab_coverage value: {}",
            res.vocab_coverage
        ));
    }
    for item in &res.top3 {
        if !item.probability.is_finite() || !(0.0..=1.0).contains(&item.probability) {
            return Err(format!("Invalid top3 probability: {}", item.probability));
        }
    }
    Ok(())
}

/// Validates a batch of SLA probability predictions.
pub fn validate_sla_outputs(probs: &[f64], expected_len: usize) -> Result<(), String> {
    if probs.len() != expected_len {
        return Err(format!(
            "SLA model returned {} predictions for {} items",
            probs.len(),
            expected_len
        ));
    }
    for &p in probs {
        if !p.is_finite() || !(0.0..=1.0).contains(&p) {
            return Err(format!("Invalid SLA breach probability: {p}"));
        }
    }
    Ok(())
}

/// Builds a flat row-major f32 feature matrix (`items.len() x 8`) matching `train_sla.py`.
pub fn build_sla_features_flat(items: &[SlaMlItem]) -> Result<Vec<f32>, String> {
    let mut flat = Vec::with_capacity(items.len() * SLA_FEATURE_COUNT);
    for item in items {
        let row = [
            item.elapsed_ratio.clamp(0.0, 2.0),
            item.p90_ratio.clamp(0.0, 10.0),
            item.backlog_norm.clamp(0.0, 1.0),
            item.reopen_score.clamp(0.0, 1.0),
            item.sla_days.clamp(1.0, 365.0),
            if item.is_sensitive { 1.0 } else { 0.0 },
            if item.is_high_or_critical { 1.0 } else { 0.0 },
            item.cat_breach_rate.clamp(0.0, 1.0),
        ];
        for v in row {
            if !v.is_finite() {
                return Err(format!(
                    "Non-finite SLA feature for report {}",
                    item.report_id
                ));
            }
            flat.push(v as f32);
        }
    }
    Ok(flat)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_invalid_probabilities_and_nan() {
        let bad = CategoryPredictResponse {
            category_id: "C001".to_string(),
            confidence: f64::NAN,
            top3: vec![],
            vocab_coverage: 0.5,
            ood_score: 0.2,
            ood_flag: false,
            model_version: "v1".to_string(),
            cached: false,
        };
        assert!(validate_category_output(&bad).is_err());
        assert!(validate_sla_outputs(&[0.5, 1.2], 2).is_err());
        assert!(validate_sla_outputs(&[0.5, f64::INFINITY], 2).is_err());
        assert!(validate_sla_outputs(&[0.5], 2).is_err());
        assert!(validate_sla_outputs(&[0.2, 0.8], 2).is_ok());
    }
}
