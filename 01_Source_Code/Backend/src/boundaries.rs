@use std::num::NonZeroUsize;
use std::sync::Arc;
use std::time::{Duration, Instant};

use axum::{
    extract::State,
    http::{header, HeaderMap, HeaderValue, StatusCode},
    response::{IntoResponse, Response},
    Json,
};
use lru::LruCache;
use parking_lot::Mutex;
use serde::Deserialize;
use serde_json::json;

use crate::AppState;

const ALLOWED_URL_PREFIXES: &[&str] = &[
    "https://raw.githubusercontent.com/datta07/INDIAN-SHAPEFILES/",
    "https://raw.githubusercontent.com/datameet/Municipal_Spatial_Data/",
];

const MAX_CACHE_ENTRIES: usize = 16;
const CACHE_TTL: Duration = Duration::from_secs(24 * 60 * 60); // 24h
const MAX_GEOJSON_BYTES: usize = 25 * 1024 * 1024; // 25MB

#[derive(Clone)]
struct CachedBoundary {
    bytes: Vec<u8>,
    expires_at: Instant,
}

pub struct BoundaryCache {
    cache: Mutex<LruCache<String, CachedBoundary>>,
    client: reqwest::Client,
}

impl Default for BoundaryCache {
    fn default() -> Self {
        Self::new()
    }
}

impl BoundaryCache {
    pub fn new() -> Self {
        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(15))
            .redirect(reqwest::redirect::Policy::none())
            .user_agent("civitas-lens-rust-core/0.1")
            .build()
            .expect("failed to build reqwest client");

        Self {
            cache: Mutex::new(LruCache::new(NonZeroUsize::new(MAX_CACHE_ENTRIES).unwrap())),
            client,
        }
    }

    pub fn get(&self, key: &str) -> Option<Vec<u8>> {
        let mut guard = self.cache.lock();
        if let Some(entry) = guard.get(key) {
            if entry.expires_at > Instant::now() {
                return Some(entry.bytes.clone());
            }
            guard.pop(key);
        }
        None
    }

    pub fn put(&self, key: String, bytes: Vec<u8>) {
        if bytes.len() > MAX_GEOJSON_BYTES {
            return;
        }
        let mut guard = self.cache.lock();
        guard.put(
            key,
            CachedBoundary {
                bytes,
                expires_at: Instant::now() + CACHE_TTL,
            },
        );
    }

    pub async fn fetch_raw(&self, url: &str) -> Result<Vec<u8>, (StatusCode, String)> {
        if !is_allowlisted_boundary_url(url) {
            return Err((
                StatusCode::BAD_REQUEST,
                "Boundary URL is not in the compiled allowlist.".to_string(),
            ));
        }

        let res = self.client.get(url).send().await.map_err(|e| {
            (
                StatusCode::BAD_GATEWAY,
                format!("Upstream boundary fetch failed: {e}"),
            )
        })?;

        if !res.status().is_success() {
            return Err((
                StatusCode::BAD_GATEWAY,
                format!("Upstream returned HTTP {}", res.status()),
            ));
        }

        if let Some(len) = res.content_length() {
            if len as usize > MAX_GEOJSON_BYTES {
                return Err((
                    StatusCode::PAYLOAD_TOO_LARGE,
                    "Boundary GeoJSON payload exceeds limit.".to_string(),
                ));
            }
        }

        let bytes = res.bytes().await.map_err(|e| {
            (
                StatusCode::BAD_GATEWAY,
                format!("Failed reading boundary body: {e}"),
            )
        })?;

        if bytes.len() > MAX_GEOJSON_BYTES {
            return Err((
                StatusCode::PAYLOAD_TOO_LARGE,
                "Boundary GeoJSON payload exceeds limit.".to_string(),
            ));
        }

        let first_non_ws = bytes.iter().copied().find(|b| !b.is_ascii_whitespace());
        if first_non_ws != Some(b'{') {
            return Err((
                StatusCode::BAD_GATEWAY,
                "Upstream did not return GeoJSON object.".to_string(),
            ));
        }

        Ok(bytes.to_vec())
    }
}

pub fn is_allowlisted_boundary_url(url: &str) -> bool {
    if url.contains("..") || url.contains('@') || url.chars().any(char::is_whitespace) {
        return false;
    }
    ALLOWED_URL_PREFIXES
        .iter()
        .any(|prefix| url.starts_with(prefix))
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BoundaryFetchRequest {
    pub cache_key: String,
    pub url: String,
}

pub async fn boundaries_fetch_handler(
    State(state): State<Arc<AppState>>,
    Json(req): Json<BoundaryFetchRequest>,
) -> Response {
    if !is_allowlisted_boundary_url(&req.url) {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "Boundary URL is not in the compiled allowlist." })),
        )
            .into_response();
    }

    if let Some(cached) = state.boundary_cache.get(&req.cache_key) {
        let mut headers = HeaderMap::new();
        headers.insert(
            header::CONTENT_TYPE,
            HeaderValue::from_static("application/geo+json; charset=utf-8"),
        );
        headers.insert("x-cache", HeaderValue::from_static("HIT"));
        return (StatusCode::OK, headers, cached).into_response();
    }

    match state.boundary_cache.fetch_raw(&req.url).await {
        Ok(bytes) => {
            state.boundary_cache.put(req.cache_key, bytes.clone());
            let mut headers = HeaderMap::new();
            headers.insert(
                header::CONTENT_TYPE,
                HeaderValue::from_static("application/geo+json; charset=utf-8"),
            );
            headers.insert("x-cache", HeaderValue::from_static("MISS"));
            (StatusCode::OK, headers, bytes).into_response()
        }
        Err((status, message)) => (status, Json(json!({ "error": message }))).into_response(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn allowlist_accepts_only_trusted_https_prefixes() {
        assert!(is_allowlisted_boundary_url(
            "https://raw.githubusercontent.com/datta07/INDIAN-SHAPEFILES/master/INDIA/INDIA_STATES.geojson"
        ));
        assert!(is_allowlisted_boundary_url(
            "https://raw.githubusercontent.com/datameet/Municipal_Spatial_Data/master/Pune/pune.geojson"
        ));

        assert!(!is_allowlisted_boundary_url("http://127.0.0.1:8080/secret"));
        assert!(!is_allowlisted_boundary_url(
            "http://raw.githubusercontent.com/datta07/INDIAN-SHAPEFILES/master/a.geojson"
        ));
        assert!(!is_allowlisted_boundary_url(
            "https://raw.githubusercontent.com/datta07/INDIAN-SHAPEFILES/../evil/a.geojson"
        ));
        assert!(!is_allowlisted_boundary_url(
            "https://raw.githubusercontent.com/datta07/INDIAN-SHAPEFILES/@evil.com/a.geojson"
        ));
        assert!(!is_allowlisted_boundary_url(
            "https://evil.example.com/INDIA_STATES.geojson"
        ));
    }
}
