pub mod schemas;

#[cfg(feature = "pyo3-ml")]
pub mod worker;

use std::env;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use axum::{
    extract::State,
    http::StatusCode,
    response::{IntoResponse, Response},
    Json,
};
use serde::Deserialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
#[cfg(feature = "pyo3-ml")]
use tracing::{info, warn};

use crate::AppState;
use schemas::{
    CategoryPredictRequest, CategoryPredictResponse, SlaMlBatchRequest, SlaMlBatchResponse,
};

#[derive(Debug, Clone, Deserialize)]
pub struct ManifestArtifact {
    pub filename: String,
    pub sha256: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct ModelManifest {
    pub schema_version: u32,
    #[serde(default)]
    pub data_origin: String,
    #[serde(default)]
    pub approved_for_live_routing: bool,
    #[serde(default)]
    pub recommended_mode: String,
    pub artifacts: Vec<ManifestArtifact>,
}

/// Verifies manifest schema version, blocks path traversal, and validates SHA-256 checksum
/// of every declared model artifact BEFORE Python ever opens a file.
pub fn verify_manifest_and_hashes(models_dir: &Path) -> Result<ModelManifest, String> {
    let manifest_path = models_dir.join("manifest.json");
    let raw = fs::read_to_string(&manifest_path)
        .map_err(|e| format!("Failed reading manifest.json: {e}"))?;
    let manifest: ModelManifest =
        serde_json::from_str(&raw).map_err(|e| format!("Invalid manifest.json: {e}"))?;

    if manifest.schema_version != 1 {
        return Err(format!(
            "Unsupported manifest schema_version: {}",
            manifest.schema_version
        ));
    }
    if manifest.artifacts.is_empty() {
        return Err("Manifest declares zero artifacts".to_string());
    }

    let canon_dir = fs::canonicalize(models_dir)
        .map_err(|e| format!("Failed canonicalizing models_dir: {e}"))?;

    for art in &manifest.artifacts {
        if art.filename.contains('/')
            || art.filename.contains('\\')
            || art.filename.contains("..")
            || art.filename.trim().is_empty()
        {
            return Err(format!("Unsafe artifact filename rejected: {}", art.filename));
        }
        let target = canon_dir.join(&art.filename);
        let canon_target = fs::canonicalize(&target)
            .map_err(|e| format!("Artifact {} missing: {e}", art.filename))?;
        if canon_target.parent() != Some(canon_dir.as_path()) {
            return Err(format!("Artifact escapes models_dir: {}", art.filename));
        }
        let bytes = fs::read(&canon_target)
            .map_err(|e| format!("Failed reading artifact {}: {e}", art.filename))?;
        let actual = hex::encode(Sha256::digest(&bytes));
        if !actual.eq_ignore_ascii_case(art.sha256.trim()) {
            return Err(format!(
                "SHA-256 mismatch for artifact {}: expected {}, got {}",
                art.filename, art.sha256, actual
            ));
        }
    }

    Ok(manifest)
}

#[derive(Debug)]
pub enum MlError {
    Degraded(String),
    QueueFull,
    Timeout,
    InvalidInput(String),
    InvalidOutput(String),
    PythonError(String),
}

pub enum MlEngine {
    #[cfg(feature = "pyo3-ml")]
    Ready {
        worker: worker::PyMlWorker,
        category_version: String,
        sla_version: String,
        data_origin: String,
        recommended_mode: String,
    },
    Degraded {
        reason: String,
    },
}

impl MlEngine {
    pub fn init_from_env() -> Self {
        let models_dir = env::var("ML_MODELS_DIR")
            .map(PathBuf::from)
            .unwrap_or_else(|_| PathBuf::from("./models"));
        let py_ml_dir = env::var("PY_ML_DIR")
            .map(PathBuf::from)
            .unwrap_or_else(|_| PathBuf::from("./py_ml"));

        Self::init(&models_dir, &py_ml_dir)
    }

    pub fn init(models_dir: &Path, py_ml_dir: &Path) -> Self {
        #[cfg(not(feature = "pyo3-ml"))]
        {
            let _ = (models_dir, py_ml_dir);
            Self::Degraded {
                reason: "compiled without pyo3-ml feature".to_string(),
            }
        }

        #[cfg(feature = "pyo3-ml")]
        {
            let manifest = match verify_manifest_and_hashes(models_dir) {
                Ok(m) => m,
                Err(reason) => {
                    warn!(%reason, "ML manifest verification failed; entering degraded mode");
                    return Self::Degraded { reason };
                }
            };

            match worker::PyMlWorker::start(models_dir, py_ml_dir) {
                Ok((worker, meta)) => {
                    info!(
                        category_version = %meta.category_model_version,
                        sla_version = %meta.sla_model_version,
                        recommended_mode = %manifest.recommended_mode,
                        "PyO3 ML actor initialized with SHA-256 verified pickle-free artifacts"
                    );
                    Self::Ready {
                        worker,
                        category_version: meta.category_model_version,
                        sla_version: meta.sla_model_version,
                        data_origin: manifest.data_origin,
                        recommended_mode: manifest.recommended_mode,
                    }
                }
                Err(reason) => {
                    warn!(%reason, "PyO3 ML worker startup failed; entering degraded mode");
                    Self::Degraded { reason }
                }
            }
        }
    }

    pub fn health_json(&self) -> Value {
        match self {
            #[cfg(feature = "pyo3-ml")]
            Self::Ready {
                category_version,
                sla_version,
                data_origin,
                recommended_mode,
                ..
            } => json!({
                "status": "ready",
                "engine": "pyo3-numpy-pickle-free",
                "categoryModelVersion": category_version,
                "slaModelVersion": sla_version,
                "dataOrigin": data_origin,
                "recommendedMode": recommended_mode,
            }),
            Self::Degraded { reason } => json!({
                "status": "degraded",
                "reason": reason,
            }),
        }
    }

    pub async fn predict_category(
        &self,
        text: String,
    ) -> Result<CategoryPredictResponse, MlError> {
        let trimmed = text.trim();
        if trimmed.is_empty() {
            return Err(MlError::InvalidInput("Text cannot be empty".to_string()));
        }
        if trimmed.len() > 20_000 {
            return Err(MlError::InvalidInput("Text exceeds 20KB limit".to_string()));
        }

        match self {
            #[cfg(feature = "pyo3-ml")]
            Self::Ready {
                worker,
                category_version,
                ..
            } => worker.predict_category(trimmed.to_string(), category_version).await,
            Self::Degraded { reason } => Err(MlError::Degraded(reason.clone())),
        }
    }

    pub async fn predict_sla_batch(
        &self,
        req: SlaMlBatchRequest,
    ) -> Result<SlaMlBatchResponse, MlError> {
        if req.items.len() > 2000 {
            return Err(MlError::InvalidInput(
                "SLA batch exceeds 2000 items".to_string(),
            ));
        }

        match self {
            #[cfg(feature = "pyo3-ml")]
            Self::Ready {
                worker,
                sla_version,
                ..
            } => worker.predict_sla_batch(req.items, sla_version).await,
            Self::Degraded { reason } => Err(MlError::Degraded(reason.clone())),
        }
    }
}

fn ml_error_response(err: MlError) -> Response {
    match err {
        MlError::Degraded(reason) => (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(json!({ "error": format!("ML engine degraded: {reason}") })),
        )
            .into_response(),
        MlError::QueueFull => (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(json!({ "error": "ML inference queue full" })),
        )
            .into_response(),
        MlError::Timeout => (
            StatusCode::GATEWAY_TIMEOUT,
            Json(json!({ "error": "ML inference timed out" })),
        )
            .into_response(),
        MlError::InvalidInput(msg) => (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": msg })),
        )
            .into_response(),
        MlError::InvalidOutput(msg) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": format!("ML output validation failed: {msg}") })),
        )
            .into_response(),
        MlError::PythonError(msg) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": format!("ML inference error: {msg}") })),
        )
            .into_response(),
    }
}

pub async fn ml_category_handler(
    State(state): State<Arc<AppState>>,
    Json(req): Json<CategoryPredictRequest>,
) -> Response {
    match state.ml_engine.predict_category(req.text).await {
        Ok(res) => (StatusCode::OK, Json(res)).into_response(),
        Err(err) => ml_error_response(err),
    }
}

pub async fn ml_sla_handler(
    State(state): State<Arc<AppState>>,
    Json(req): Json<SlaMlBatchRequest>,
) -> Response {
    match state.ml_engine.predict_sla_batch(req).await {
        Ok(res) => (StatusCode::OK, Json(res)).into_response(),
        Err(err) => ml_error_response(err),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    #[test]
    fn manifest_verification_detects_tampering_and_traversal() {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = env::temp_dir().join(format!("civitas-ml-test-{nanos}"));
        fs::create_dir_all(&dir).unwrap();

        let art = dir.join("model.json");
        fs::write(&art, b"{\"ok\":true}").unwrap();
        let good_hash = hex::encode(Sha256::digest(b"{\"ok\":true}"));

        // Valid manifest passes
        let manifest = json!({
            "schema_version": 1,
            "artifacts": [{ "filename": "model.json", "sha256": good_hash }]
        });
        fs::write(dir.join("manifest.json"), manifest.to_string()).unwrap();
        assert!(verify_manifest_and_hashes(&dir).is_ok());

        // Tampered file fails closed
        fs::write(&art, b"{\"ok\":false}").unwrap();
        assert!(verify_manifest_and_hashes(&dir).is_err());

        // Path traversal fails closed
        let traversal = json!({
            "schema_version": 1,
            "artifacts": [{ "filename": "../escape.json", "sha256": good_hash }]
        });
        fs::write(dir.join("manifest.json"), traversal.to_string()).unwrap();
        assert!(verify_manifest_and_hashes(&dir).is_err());

        let _ = fs::remove_dir_all(&dir);
    }
}
