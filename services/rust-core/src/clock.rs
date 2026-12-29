use std::sync::{
    atomic::{AtomicI64, Ordering},
    Arc,
};
use std::time::{SystemTime, UNIX_EPOCH};

use axum::{extract::State, http::StatusCode, Json};
use serde::Deserialize;
use serde_json::json;

use crate::AppState;

/// Thread-safe simulated clock abstraction using an atomic millisecond offset.
/// Never modifies the operating system clock.
#[derive(Debug, Default)]
pub struct SharedClock {
    offset_ms: AtomicI64,
}

impl SharedClock {
    pub fn new() -> Self {
        Self {
            offset_ms: AtomicI64::new(0),
        }
    }

    pub fn system_now_ms() -> i64 {
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis() as i64)
            .unwrap_or(0)
    }

    pub fn offset_ms(&self) -> i64 {
        self.offset_ms.load(Ordering::Relaxed)
    }

    pub fn now_ms(&self) -> i64 {
        Self::system_now_ms().saturating_add(self.offset_ms())
    }

    pub fn advance_ms(&self, delta_ms: i64) -> i64 {
        self.offset_ms.fetch_add(delta_ms, Ordering::SeqCst) + delta_ms
    }

    pub fn set_offset_ms(&self, offset_ms: i64) {
        self.offset_ms.store(offset_ms, Ordering::SeqCst);
    }

    pub fn reset(&self) {
        self.offset_ms.store(0, Ordering::SeqCst);
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClockAdvanceRequest {
    #[serde(default)]
    pub delta_ms: Option<i64>,
    #[serde(default)]
    pub set_offset_ms: Option<i64>,
}

pub async fn clock_now_handler(State(state): State<Arc<AppState>>) -> Json<serde_json::Value> {
    Json(json!({
        "effectiveNowMs": state.clock.now_ms(),
        "offsetMs": state.clock.offset_ms(),
        "systemNowMs": SharedClock::system_now_ms(),
        "simulated": state.clock.offset_ms() != 0,
    }))
}

pub async fn clock_advance_handler(
    State(state): State<Arc<AppState>>,
    Json(req): Json<ClockAdvanceRequest>,
) -> (StatusCode, Json<serde_json::Value>) {
    if let Some(offset) = req.set_offset_ms {
        state.clock.set_offset_ms(offset);
    } else if let Some(delta) = req.delta_ms {
        state.clock.advance_ms(delta);
    } else {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "Provide deltaMs or setOffsetMs" })),
        );
    }
    (
        StatusCode::OK,
        Json(json!({
            "effectiveNowMs": state.clock.now_ms(),
            "offsetMs": state.clock.offset_ms(),
            "simulated": state.clock.offset_ms() != 0,
        })),
    )
}

pub async fn clock_reset_handler(State(state): State<Arc<AppState>>) -> Json<serde_json::Value> {
    state.clock.reset();
    Json(json!({
        "effectiveNowMs": state.clock.now_ms(),
        "offsetMs": 0,
        "simulated": false,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shared_clock_advances_and_resets_without_touching_os_clock() {
        let clock = SharedClock::new();
        let sys_before = SharedClock::system_now_ms();
        assert_eq!(clock.offset_ms(), 0);
        clock.advance_ms(3_600_000);
        assert_eq!(clock.offset_ms(), 3_600_000);
        assert!(clock.now_ms() >= sys_before + 3_599_000);
        clock.reset();
        assert_eq!(clock.offset_ms(), 0);
    }
}
