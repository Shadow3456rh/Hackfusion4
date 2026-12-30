use std::sync::Arc;

use axum::{
    extract::{Request, State},
    http::{header::AUTHORIZATION, StatusCode},
    middleware::Next,
    response::{IntoResponse, Response},
    Json,
};
use serde_json::json;
use sha2::{Digest, Sha256};
use subtle::ConstantTimeEq;

use crate::AppState;

/// Constant-time bearer token check. Both expected secret and candidate token are
/// hashed with SHA-256 first so fixed 32-byte digests are compared via `ct_eq`,
/// preventing timing side channels on either content or secret length.
pub async fn bearer_auth_middleware(
    State(state): State<Arc<AppState>>,
    request: Request,
    next: Next,
) -> Response {
    if state.internal_secret.is_empty() {
        return (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(json!({
                "error": "RUST_INTERNAL_SECRET is not configured"
            })),
        )
            .into_response();
    }

    let provided = request
        .headers()
        .get(AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.strip_prefix("Bearer "));

    let Some(token) = provided else {
        return (
            StatusCode::UNAUTHORIZED,
            Json(json!({
                "error": "Unauthorized"
            })),
        )
            .into_response();
    };

    let expected_hash = Sha256::digest(state.internal_secret.as_bytes());
    let actual_hash = Sha256::digest(token.as_bytes());

    if expected_hash.ct_eq(&actual_hash).unwrap_u8() != 1 {
        return (
            StatusCode::UNAUTHORIZED,
            Json(json!({
                "error": "Unauthorized"
            })),
        )
            .into_response();
    }

    next.run(request).await
}
