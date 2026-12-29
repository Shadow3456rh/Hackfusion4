use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};

use axum::{extract::State, http::StatusCode, Json};
use dashmap::DashMap;
use serde::{Deserialize, Serialize};

use crate::AppState;

pub const DEFAULT_MAX_KEYS: usize = 50_000;
const STALE_SWEEP_MS: u64 = 10 * 60 * 1000; // 10 minutes

#[derive(Debug)]
struct BucketEntry {
    timestamps: Vec<u64>,
    last_window_ms: u64,
    last_seen_ms: u64,
}

#[derive(Debug)]
pub struct BoundedRateLimiter {
    entries: DashMap<String, BucketEntry>,
    max_keys: usize,
}

impl BoundedRateLimiter {
    pub fn new(max_keys: usize) -> Self {
        Self {
            entries: DashMap::new(),
            max_keys: max_keys.max(1),
        }
    }

    pub fn check(&self, key: &str, max_requests: usize, window_ms: u64) -> RateLimitResponse {
        self.check_at(key, max_requests, window_ms, now_ms())
    }

    pub fn check_at(
        &self,
        key: &str,
        max_requests: usize,
        window_ms: u64,
        now: u64,
    ) -> RateLimitResponse {
        let safe_window = window_ms.max(1);

        if !self.entries.contains_key(key) && self.entries.len() >= self.max_keys {
            self.evict_expired(now);
            // If still at capacity after pruning expired keys, drop one entry to preserve hard memory bound
            if self.entries.len() >= self.max_keys {
                let evict_key = self.entries.iter().next().map(|r| r.key().clone());
                if let Some(k) = evict_key {
                    self.entries.remove(&k);
                }
            }
        }

        let mut entry = self.entries.entry(key.to_string()).or_insert_with(|| BucketEntry {
            timestamps: Vec::new(),
            last_window_ms: safe_window,
            last_seen_ms: now,
        });

        entry.last_window_ms = safe_window;
        entry.last_seen_ms = now;
        entry
            .timestamps
            .retain(|&t| now.saturating_sub(t) < safe_window);

        if entry.timestamps.len() >= max_requests {
            let oldest = entry.timestamps.first().copied().unwrap_or(now);
            let elapsed = now.saturating_sub(oldest);
            let retry_after_ms = safe_window.saturating_sub(elapsed);
            return RateLimitResponse {
                allowed: false,
                remaining: 0,
                retry_after_ms,
            };
        }

        entry.timestamps.push(now);
        RateLimitResponse {
            allowed: true,
            remaining: max_requests.saturating_sub(entry.timestamps.len()),
            retry_after_ms: 0,
        }
    }

    pub fn evict_expired(&self, now: u64) {
        self.entries.retain(|_, v| {
            let ttl = v.last_window_ms.max(STALE_SWEEP_MS);
            now.saturating_sub(v.last_seen_ms) < ttl
        });
    }

    pub fn len(&self) -> usize {
        self.entries.len()
    }

    pub fn is_empty(&self) -> bool {
        self.entries.is_empty()
    }
}

pub fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RateLimitRequest {
    pub key: String,
    #[serde(default = "default_max_requests")]
    pub max_requests: usize,
    #[serde(default = "default_window_ms")]
    pub window_ms: u64,
}

fn default_max_requests() -> usize {
    30
}

fn default_window_ms() -> u64 {
    60_000
}

#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RateLimitResponse {
    pub allowed: bool,
    pub remaining: usize,
    pub retry_after_ms: u64,
}

pub async fn ratelimit_handler(
    State(state): State<Arc<AppState>>,
    Json(req): Json<RateLimitRequest>,
) -> (StatusCode, Json<RateLimitResponse>) {
    let key = if req.key.len() > 256 {
        &req.key[..256]
    } else {
        &req.key
    };
    let max_req = req.max_requests.clamp(1, 100_000);
    let window_ms = req.window_ms.clamp(100, 24 * 60 * 60 * 1000);
    let res = state.rate_limiter.check(key, max_req, window_ms);
    (StatusCode::OK, Json(res))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sliding_window_allows_and_blocks_accurately() {
        let limiter = BoundedRateLimiter::new(100);
        let t0 = 1_000_000;

        let r1 = limiter.check_at("k1", 2, 1000, t0);
        assert!(r1.allowed);
        assert_eq!(r1.remaining, 1);

        let r2 = limiter.check_at("k1", 2, 1000, t0 + 200);
        assert!(r2.allowed);
        assert_eq!(r2.remaining, 0);

        let r3 = limiter.check_at("k1", 2, 1000, t0 + 300);
        assert!(!r3.allowed);
        assert_eq!(r3.remaining, 0);
        assert_eq!(r3.retry_after_ms, 700);

        // After first timestamp expires at t0 + 1000, allow again
        let r4 = limiter.check_at("k1", 2, 1000, t0 + 1000);
        assert!(r4.allowed);
        assert_eq!(r4.remaining, 0);
    }

    #[test]
    fn enforces_hard_capacity_bound() {
        let limiter = BoundedRateLimiter::new(5);
        for i in 0..20 {
            limiter.check_at(&format!("user-{i}"), 5, 60_000, 1000 + i as u64);
        }
        assert!(limiter.len() <= 5);
    }
}
