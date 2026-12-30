use axum::{http::StatusCode, Json};
use rayon::prelude::*;
use serde::{Deserialize, Serialize};

use crate::math::round_decimals;

pub fn haversine_distance(lat1: f64, lng1: f64, lat2: f64, lng2: f64) -> f64 {
    const R: f64 = 6_371_000.0;
    let to_rad = |deg: f64| deg * std::f64::consts::PI / 180.0;

    let d_lat = to_rad(lat2 - lat1);
    let d_lng = to_rad(lng2 - lng1);
    let a = (d_lat / 2.0).sin().powi(2)
        + to_rad(lat1).cos() * to_rad(lat2).cos() * (d_lng / 2.0).sin().powi(2);
    let c = 2.0 * a.sqrt().atan2((1.0 - a).max(0.0).sqrt());
    R * c
}

pub fn cosine_similarity(a: &[f64], b: &[f64]) -> f64 {
    let len = a.len().min(b.len());
    if len == 0 {
        return 0.0;
    }
    let mut dot = 0.0;
    let mut norm_a = 0.0;
    let mut norm_b = 0.0;
    for i in 0..len {
        let ai = a[i];
        let bi = b[i];
        dot += ai * bi;
        norm_a += ai * ai;
        norm_b += bi * bi;
    }
    if norm_a == 0.0 || norm_b == 0.0 {
        return 0.0;
    }
    let raw = dot / (norm_a.sqrt() * norm_b.sqrt());
    round_decimals(raw.clamp(0.0, 1.0), 10_000.0)
}

pub fn average_embeddings(vectors: &[Vec<f64>]) -> Vec<f64> {
    if vectors.is_empty() {
        return Vec::new();
    }
    if vectors.len() == 1 {
        return vectors[0].clone();
    }
    let dims = vectors[0].len();
    let mut out = vec![0.0_f64; dims];
    for v in vectors {
        for (i, &val) in v.iter().take(dims).enumerate() {
            out[i] += val;
        }
    }
    let count = vectors.len() as f64;
    for x in &mut out {
        *x /= count;
    }
    out
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ClusterMatchScores {
    pub grouped: bool,
    pub geo_pass: bool,
    pub time_pass: bool,
    pub semantic_pass: bool,
    pub geo_score: f64,
    pub distance_meters: f64,
    pub time_score: f64,
    pub time_hours_gap: f64,
    pub semantic_score: f64,
    pub reason: String,
}

#[allow(clippy::too_many_arguments)]
pub fn compute_cluster_agreement_scores(
    lat_a: f64,
    lng_a: f64,
    time_a_ms: f64,
    embedding_a: &[f64],
    lat_b: f64,
    lng_b: f64,
    time_b_ms: f64,
    embedding_b: &[f64],
    radius_meters: f64,
    time_window_days: f64,
    min_semantic_similarity: f64,
) -> ClusterMatchScores {
    let safe_radius = radius_meters.max(1.0);
    let safe_window_hours = (time_window_days * 24.0).max(1.0);

    let raw_dist = haversine_distance(lat_a, lng_a, lat_b, lng_b);
    let distance_meters = round_decimals(raw_dist, 10.0);
    let geo_pass = distance_meters <= safe_radius;
    let geo_score = round_decimals((1.0 - distance_meters / safe_radius).clamp(0.0, 1.0), 10_000.0);

    let raw_hours = (time_a_ms - time_b_ms).abs() / (60.0 * 60.0 * 1000.0);
    let time_hours_gap = round_decimals(raw_hours, 100.0);
    let time_pass = time_hours_gap <= safe_window_hours;
    let time_score =
        round_decimals((1.0 - time_hours_gap / safe_window_hours).clamp(0.0, 1.0), 10_000.0);

    let semantic_score = cosine_similarity(embedding_a, embedding_b);
    let semantic_pass = semantic_score >= min_semantic_similarity;

    let grouped = geo_pass && time_pass && semantic_pass;

    let reason = if grouped {
        format!(
            "Grouped: semantic={semantic_score:.3} (>={min_semantic_similarity:.2}), geo={geo_score:.3} ({distance_meters}m <= {safe_radius}m), time={time_score:.3} ({time_hours_gap}h <= {safe_window_hours}h)"
        )
    } else {
        let mut failed_factors = Vec::new();
        if !geo_pass {
            failed_factors.push(format!("geo ({distance_meters}m > {safe_radius}m)"));
        }
        if !time_pass {
            failed_factors.push(format!("time ({time_hours_gap}h > {safe_window_hours}h)"));
        }
        if !semantic_pass {
            failed_factors.push(format!(
                "semantic ({semantic_score:.3} < {min_semantic_similarity:.3})"
            ));
        }
        format!("Not grouped — failed {}", failed_factors.join(", "))
    };

    ClusterMatchScores {
        grouped,
        geo_pass,
        time_pass,
        semantic_pass,
        geo_score,
        distance_meters,
        time_score,
        time_hours_gap,
        semantic_score,
        reason,
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClusterCandidate {
    pub incident_id: String,
    pub centroid_lat: f64,
    pub centroid_lng: f64,
    pub last_reported_at_ms: f64,
    pub member_embeddings: Vec<Vec<f64>>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClusterMatchRequest {
    pub report_lat: f64,
    pub report_lng: f64,
    pub report_time_ms: f64,
    pub report_embedding: Vec<f64>,
    pub radius_meters: f64,
    pub time_window_days: f64,
    pub min_semantic_similarity: f64,
    pub candidates: Vec<ClusterCandidate>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClusterMatchResponse {
    pub matched_incident_id: Option<String>,
    pub matched_scores: Option<ClusterMatchScores>,
    pub best_reject: Option<ClusterMatchScores>,
}

pub fn match_cluster_candidates(req: &ClusterMatchRequest) -> ClusterMatchResponse {
    let evaluated: Vec<(f64, &str, ClusterMatchScores)> = req
        .candidates
        .par_iter()
        .filter(|c| !c.member_embeddings.is_empty())
        .map(|cand| {
            let prelim_dist = haversine_distance(
                req.report_lat,
                req.report_lng,
                cand.centroid_lat,
                cand.centroid_lng,
            );
            let centroid_embedding = average_embeddings(&cand.member_embeddings);
            let scores = compute_cluster_agreement_scores(
                req.report_lat,
                req.report_lng,
                req.report_time_ms,
                &req.report_embedding,
                cand.centroid_lat,
                cand.centroid_lng,
                cand.last_reported_at_ms,
                &centroid_embedding,
                req.radius_meters,
                req.time_window_days,
                req.min_semantic_similarity,
            );
            (prelim_dist, cand.incident_id.as_str(), scores)
        })
        .collect();

    // Preserve deterministic candidate ordering matching the TypeScript loop
    let mut best_reject: Option<ClusterMatchScores> = None;
    for (prelim_dist, incident_id, scores) in evaluated {
        if scores.grouped {
            return ClusterMatchResponse {
                matched_incident_id: Some(incident_id.to_string()),
                matched_scores: Some(scores),
                best_reject: None,
            };
        }
        let replace = match &best_reject {
            None => true,
            Some(prev) => prelim_dist < prev.distance_meters,
        };
        if replace {
            best_reject = Some(scores);
        }
    }

    ClusterMatchResponse {
        matched_incident_id: None,
        matched_scores: None,
        best_reject,
    }
}

pub async fn cluster_match_handler(
    Json(req): Json<ClusterMatchRequest>,
) -> (StatusCode, Json<ClusterMatchResponse>) {
    let res = tokio::task::spawn_blocking(move || match_cluster_candidates(&req))
        .await
        .unwrap_or(ClusterMatchResponse {
            matched_incident_id: None,
            matched_scores: None,
            best_reject: None,
        });
    (StatusCode::OK, Json(res))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn haversine_matches_known_nagpur_distances() {
        assert_eq!(haversine_distance(21.1458, 79.0882, 21.1458, 79.0882), 0.0);
        let near = haversine_distance(21.1458, 79.0882, 21.1462, 79.0890);
        assert!(near > 50.0 && near < 150.0);
        let far = haversine_distance(21.1458, 79.0882, 21.1397, 79.0696);
        assert!(far > 1500.0 && far < 2500.0);
    }

    #[test]
    fn three_factor_cluster_agreement_checks_all_gates() {
        let now = 1_700_000_000_000.0;
        let two_hours = now - 2.0 * 3_600_000.0;
        let twenty_days = now - 20.0 * 86_400_000.0;

        let ok = compute_cluster_agreement_scores(
            21.1458,
            79.0882,
            now,
            &[0.95, 0.25, 0.1],
            21.146,
            79.0884,
            two_hours,
            &[0.94, 0.27, 0.12],
            150.0,
            14.0,
            0.87,
        );
        assert!(ok.grouped);
        assert!(ok.geo_pass && ok.time_pass && ok.semantic_pass);

        let fail_sem = compute_cluster_agreement_scores(
            21.1458,
            79.0882,
            now,
            &[1.0, 0.0, 0.0],
            21.1458,
            79.0882,
            two_hours,
            &[0.0, 1.0, 0.0],
            150.0,
            14.0,
            0.87,
        );
        assert!(!fail_sem.grouped);
        assert!(!fail_sem.semantic_pass);

        let fail_time = compute_cluster_agreement_scores(
            21.1458,
            79.0882,
            now,
            &[1.0, 0.0, 0.0],
            21.1458,
            79.0882,
            twenty_days,
            &[1.0, 0.0, 0.0],
            150.0,
            14.0,
            0.87,
        );
        assert!(!fail_time.grouped);
        assert!(!fail_time.time_pass);
    }
}
