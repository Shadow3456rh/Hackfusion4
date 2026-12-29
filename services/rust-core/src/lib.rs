pub mod auth;
pub mod boundaries;
pub mod geo;
pub mod intake_rules;
pub mod math;
pub mod media;
pub mod ml;
pub mod privacy;
pub mod priority;
pub mod ratelimit;
pub mod sla;
pub mod status;

use std::sync::Arc;

use axum::{
    extract::{DefaultBodyLimit, State},
    middleware,
    routing::{get, post},
    Json, Router,
};
use serde_json::json;
use tower_http::limit::RequestBodyLimitLayer;

use crate::auth::bearer_auth_middleware;
use crate::boundaries::{boundaries_fetch_handler, BoundaryCache};
use crate::geo::cluster_match_handler;
use crate::intake_rules::intake_rules_handler;
use crate::media::sanitize_handler;
use crate::ml::{ml_category_handler, ml_sla_handler, MlEngine};
use crate::privacy::scrub_handler;
use crate::priority::priority_batch_handler;
use crate::ratelimit::{ratelimit_handler, BoundedRateLimiter};
use crate::sla::sla_batch_handler;
use crate::status::{status_parse_handler, status_render_handler};

pub struct AppState {
    pub internal_secret: String,
    pub rate_limiter: BoundedRateLimiter,
    pub boundary_cache: BoundaryCache,
    pub ml_engine: MlEngine,
}

impl AppState {
    pub fn new(internal_secret: String) -> Arc<Self> {
        Self::new_with_ml(internal_secret, MlEngine::init_from_env())
    }

    pub fn new_with_ml(internal_secret: String, ml_engine: MlEngine) -> Arc<Self> {
        Arc::new(Self {
            internal_secret,
            rate_limiter: BoundedRateLimiter::new(ratelimit::DEFAULT_MAX_KEYS),
            boundary_cache: BoundaryCache::new(),
            ml_engine,
        })
    }
}

async fn healthz_handler(State(state): State<Arc<AppState>>) -> Json<serde_json::Value> {
    Json(json!({
        "status": "ok",
        "service": "civitas-rust-core",
        "version": env!("CARGO_PKG_VERSION"),
        "ml": state.ml_engine.health_json(),
    }))
}

pub fn build_router(state: Arc<AppState>) -> Router {
    let protected = Router::new()
        .route(
            "/media/sanitize",
            post(sanitize_handler).layer(DefaultBodyLimit::max(12 * 1024 * 1024)),
        )
        .route(
            "/privacy/scrub",
            post(scrub_handler).layer(DefaultBodyLimit::max(2 * 1024 * 1024)),
        )
        .route(
            "/ratelimit/check",
            post(ratelimit_handler).layer(DefaultBodyLimit::max(64 * 1024)),
        )
        .route(
            "/geo/cluster-match",
            post(cluster_match_handler).layer(DefaultBodyLimit::max(10 * 1024 * 1024)),
        )
        .route(
            "/sla/batch-predict",
            post(sla_batch_handler).layer(DefaultBodyLimit::max(4 * 1024 * 1024)),
        )
        .route(
            "/priority/batch-score",
            post(priority_batch_handler).layer(DefaultBodyLimit::max(2 * 1024 * 1024)),
        )
        .route(
            "/boundaries/fetch",
            post(boundaries_fetch_handler).layer(DefaultBodyLimit::max(16 * 1024)),
        )
        .route(
            "/status/parse",
            post(status_parse_handler).layer(DefaultBodyLimit::max(64 * 1024)),
        )
        .route(
            "/status/render",
            post(status_render_handler).layer(DefaultBodyLimit::max(64 * 1024)),
        )
        .route(
            "/intake/rules",
            post(intake_rules_handler).layer(DefaultBodyLimit::max(128 * 1024)),
        )
        .route(
            "/ml/category",
            post(ml_category_handler).layer(DefaultBodyLimit::max(64 * 1024)),
        )
        .route(
            "/ml/sla",
            post(ml_sla_handler).layer(DefaultBodyLimit::max(2 * 1024 * 1024)),
        )
        .layer(RequestBodyLimitLayer::new(12 * 1024 * 1024))
        .route_layer(middleware::from_fn_with_state(
            state.clone(),
            bearer_auth_middleware,
        ));

    Router::new()
        .route("/healthz", get(healthz_handler))
        .nest("/v1", protected)
        .with_state(state)
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::body::Body;
    use axum::http::{header, Request, StatusCode};
    use http_body_util::BodyExt;
    use tower::ServiceExt;

    #[tokio::test]
    async fn healthz_is_open_and_v1_requires_constant_time_bearer_auth() {
        let app = build_router(AppState::new("super-secret-token".to_string()));

        let res = app
            .clone()
            .oneshot(
                Request::builder()
                    .uri("/healthz")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::OK);

        // Missing auth -> 401
        let unauth = app
            .clone()
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri("/v1/ratelimit/check")
                    .header(header::CONTENT_TYPE, "application/json")
                    .body(Body::from(r#"{"key":"t","maxRequests":5,"windowMs":60000}"#))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(unauth.status(), StatusCode::UNAUTHORIZED);

        // Wrong token -> 401
        let wrong = app
            .clone()
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri("/v1/ratelimit/check")
                    .header(header::CONTENT_TYPE, "application/json")
                    .header(header::AUTHORIZATION, "Bearer wrong-token")
                    .body(Body::from(r#"{"key":"t","maxRequests":5,"windowMs":60000}"#))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(wrong.status(), StatusCode::UNAUTHORIZED);

        // Correct token -> 200
        let ok = app
            .clone()
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri("/v1/ratelimit/check")
                    .header(header::CONTENT_TYPE, "application/json")
                    .header(header::AUTHORIZATION, "Bearer super-secret-token")
                    .body(Body::from(r#"{"key":"t","maxRequests":5,"windowMs":60000}"#))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(ok.status(), StatusCode::OK);
        let bytes = ok.into_body().collect().await.unwrap().to_bytes();
        let val: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
        assert_eq!(val["allowed"], true);
        assert_eq!(val["remaining"], 4);

        // SSRF URL rejected -> 400
        let ssrf = app
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri("/v1/boundaries/fetch")
                    .header(header::CONTENT_TYPE, "application/json")
                    .header(header::AUTHORIZATION, "Bearer super-secret-token")
                    .body(Body::from(
                        r#"{"cacheKey":"x","url":"http://169.254.169.254/latest/meta-data/"}"#,
                    ))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(ssrf.status(), StatusCode::BAD_REQUEST);
    }

    #[tokio::test]
    async fn empty_secret_fails_closed_with_503() {
        let app = build_router(AppState::new(String::new()));
        let res = app
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri("/v1/ratelimit/check")
                    .header(header::CONTENT_TYPE, "application/json")
                    .body(Body::from(r#"{"key":"t","maxRequests":5,"windowMs":60000}"#))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::SERVICE_UNAVAILABLE);
    }
}
