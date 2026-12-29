use std::num::NonZeroUsize;
use std::path::Path;
use std::sync::Arc;
use std::thread;
use std::time::Duration;

use lru::LruCache;
use ndarray::Array2;
use numpy::PyArray2;
use parking_lot::Mutex;
use pyo3::prelude::*;
use pyo3::types::{PyDict, PyList};
use sha2::{Digest, Sha256};
use tokio::sync::{mpsc, oneshot};

use super::schemas::{
    build_sla_features_flat, validate_category_output, validate_sla_outputs,
    CategoryPredictResponse, CategoryTopItem, SlaMlBatchResponse, SlaMlItem, SlaMlResult,
    SLA_FEATURE_COUNT,
};
use super::MlError;

const QUEUE_CAPACITY: usize = 256;
const INFERENCE_TIMEOUT: Duration = Duration::from_millis(500);
const CATEGORY_CACHE_SIZE: usize = 1000;

#[derive(Debug, Clone)]
pub struct LoadedModelMeta {
    pub category_model_version: String,
    pub sla_model_version: String,
}

enum MlJob {
    PredictCategory {
        text: String,
        reply: oneshot::Sender<Result<CategoryPredictResponse, MlError>>,
    },
    PredictSlaBatch {
        items: Vec<SlaMlItem>,
        reply: oneshot::Sender<Result<Vec<f64>, MlError>>,
    },
}

#[derive(Clone)]
pub struct PyMlWorker {
    tx: mpsc::Sender<MlJob>,
    category_cache: Arc<Mutex<LruCache<String, CategoryPredictResponse>>>,
}

impl PyMlWorker {
    pub fn start(models_dir: &Path, py_ml_dir: &Path) -> Result<(Self, LoadedModelMeta), String> {
        let models_str = models_dir
            .canonicalize()
            .map_err(|e| format!("Invalid models_dir: {e}"))?
            .to_string_lossy()
            .to_string();
        let py_ml_str = py_ml_dir
            .canonicalize()
            .map_err(|e| format!("Invalid py_ml_dir: {e}"))?
            .to_string_lossy()
            .to_string();

        let (tx, mut rx) = mpsc::channel::<MlJob>(QUEUE_CAPACITY);
        let (init_tx, init_rx) = std::sync::mpsc::channel::<Result<LoadedModelMeta, String>>();

        thread::Builder::new()
            .name("pyo3-ml-actor".to_string())
            .spawn(move || {
                pyo3::prepare_freethreaded_python();

                let init_result: Result<(Py<PyAny>, LoadedModelMeta), String> =
                    Python::with_gil(|py| {
                        let sys = py
                            .import("sys")
                            .map_err(|e| format!("Failed importing sys: {e}"))?;
                        let sys_path = sys
                            .getattr("path")
                            .map_err(|e| format!("Failed getting sys.path: {e}"))?;
                        let path_list = sys_path
                            .downcast::<PyList>()
                            .map_err(|e| format!("sys.path not a list: {e}"))?;
                        path_list
                            .insert(0, &py_ml_str)
                            .map_err(|e| format!("Failed inserting py_ml into sys.path: {e}"))?;

                        let pkg = py
                            .import("civitas_ml.registry")
                            .map_err(|e| format!("Failed importing civitas_ml.registry: {e}"))?;
                        let cls = pkg
                            .getattr("ModelRegistry")
                            .map_err(|e| format!("Missing ModelRegistry class: {e}"))?;
                        let registry = cls
                            .call1((&models_str,))
                            .map_err(|e| format!("ModelRegistry init failed: {e}"))?;

                        let meta_any = registry
                            .call_method0("metadata")
                            .map_err(|e| format!("metadata() failed: {e}"))?;
                        let meta_dict = meta_any
                            .downcast::<PyDict>()
                            .map_err(|e| format!("metadata() did not return dict: {e}"))?;

                        let category_model_version = extract_string(meta_dict, "categoryModelVersion")?;
                        let sla_model_version = extract_string(meta_dict, "slaModelVersion")?;

                        Ok((
                            registry.unbind(),
                            LoadedModelMeta {
                                category_model_version,
                                sla_model_version,
                            },
                        ))
                    });

                let (registry, _meta) = match init_result {
                    Ok((reg, meta)) => {
                        let _ = init_tx.send(Ok(meta.clone()));
                        (reg, meta)
                    }
                    Err(e) => {
                        let _ = init_tx.send(Err(e));
                        return;
                    }
                };

                // Dedicated actor loop — NEVER touches Tokio reactor threads with Python GIL
                while let Some(job) = rx.blocking_recv() {
                    match job {
                        MlJob::PredictCategory { text, reply } => {
                            let res = Python::with_gil(|py| call_predict_category(py, &registry, &text));
                            let _ = reply.send(res);
                        }
                        MlJob::PredictSlaBatch { items, reply } => {
                            let res = Python::with_gil(|py| call_predict_sla_batch(py, &registry, &items));
                            let _ = reply.send(res);
                        }
                    }
                }
            })
            .map_err(|e| format!("Failed spawning pyo3-ml-actor thread: {e}"))?;

        let meta = init_rx
            .recv_timeout(Duration::from_secs(15))
            .map_err(|_| "Timed out waiting for PyO3 ML actor initialization".to_string())??;

        let worker = Self {
            tx,
            category_cache: Arc::new(Mutex::new(LruCache::new(
                NonZeroUsize::new(CATEGORY_CACHE_SIZE).unwrap(),
            ))),
        };
        Ok((worker, meta))
    }

    pub async fn predict_category(
        &self,
        text: String,
        model_version: &str,
    ) -> Result<CategoryPredictResponse, MlError> {
        let cache_key = format!(
            "{model_version}:{}",
            hex::encode(Sha256::digest(text.to_lowercase().as_bytes()))
        );

        if let Some(mut hit) = self.category_cache.lock().get(&cache_key).cloned() {
            hit.cached = true;
            return Ok(hit);
        }

        let (reply_tx, reply_rx) = oneshot::channel();
        self.tx
            .try_send(MlJob::PredictCategory {
                text,
                reply: reply_tx,
            })
            .map_err(|_| MlError::QueueFull)?;

        let mut res = tokio::time::timeout(INFERENCE_TIMEOUT, reply_rx)
            .await
            .map_err(|_| MlError::Timeout)?
            .map_err(|_| MlError::Degraded("ML actor stopped".to_string()))??;

        res.cached = false;
        validate_category_output(&res).map_err(MlError::InvalidOutput)?;
        self.category_cache.lock().put(cache_key, res.clone());
        Ok(res)
    }

    pub async fn predict_sla_batch(
        &self,
        items: Vec<SlaMlItem>,
        model_version: &str,
    ) -> Result<SlaMlBatchResponse, MlError> {
        if items.is_empty() {
            return Ok(SlaMlBatchResponse {
                results: Vec::new(),
                model_version: model_version.to_string(),
            });
        }

        let report_ids: Vec<String> = items.iter().map(|i| i.report_id.clone()).collect();
        let expected_len = items.len();

        let (reply_tx, reply_rx) = oneshot::channel();
        self.tx
            .try_send(MlJob::PredictSlaBatch {
                items,
                reply: reply_tx,
            })
            .map_err(|_| MlError::QueueFull)?;

        let probs = tokio::time::timeout(INFERENCE_TIMEOUT, reply_rx)
            .await
            .map_err(|_| MlError::Timeout)?
            .map_err(|_| MlError::Degraded("ML actor stopped".to_string()))??;

        validate_sla_outputs(&probs, expected_len).map_err(MlError::InvalidOutput)?;

        let results = report_ids
            .into_iter()
            .zip(probs)
            .map(|(report_id, breach_probability)| SlaMlResult {
                report_id,
                breach_probability,
                model_version: model_version.to_string(),
            })
            .collect();

        Ok(SlaMlBatchResponse {
            results,
            model_version: model_version.to_string(),
        })
    }
}

fn extract_string(dict: &Bound<'_, PyDict>, key: &str) -> Result<String, String> {
    dict.get_item(key)
        .map_err(|e| format!("Failed reading key {key}: {e}"))?
        .ok_or_else(|| format!("Missing key {key}"))?
        .extract::<String>()
        .map_err(|e| format!("Key {key} is not a string: {e}"))
}

fn call_predict_category(
    py: Python<'_>,
    registry: &Py<PyAny>,
    text: &str,
) -> Result<CategoryPredictResponse, MlError> {
    let raw = registry
        .bind(py)
        .call_method1("predict_category", (text,))
        .map_err(|e| MlError::PythonError(e.to_string()))?;

    let dict = raw
        .downcast::<PyDict>()
        .map_err(|e| MlError::InvalidOutput(format!("Expected dict: {e}")))?;

    let category_id = extract_string(dict, "categoryId").map_err(MlError::InvalidOutput)?;
    let confidence = dict
        .get_item("confidence")
        .map_err(|e| MlError::InvalidOutput(e.to_string()))?
        .ok_or_else(|| MlError::InvalidOutput("Missing confidence".to_string()))?
        .extract::<f64>()
        .map_err(|e| MlError::InvalidOutput(e.to_string()))?;
    let vocab_coverage = dict
        .get_item("vocabCoverage")
        .map_err(|e| MlError::InvalidOutput(e.to_string()))?
        .ok_or_else(|| MlError::InvalidOutput("Missing vocabCoverage".to_string()))?
        .extract::<f64>()
        .map_err(|e| MlError::InvalidOutput(e.to_string()))?;
    let ood_score = dict
        .get_item("oodScore")
        .map_err(|e| MlError::InvalidOutput(e.to_string()))?
        .ok_or_else(|| MlError::InvalidOutput("Missing oodScore".to_string()))?
        .extract::<f64>()
        .map_err(|e| MlError::InvalidOutput(e.to_string()))?;
    let ood_flag = dict
        .get_item("oodFlag")
        .map_err(|e| MlError::InvalidOutput(e.to_string()))?
        .ok_or_else(|| MlError::InvalidOutput("Missing oodFlag".to_string()))?
        .extract::<bool>()
        .map_err(|e| MlError::InvalidOutput(e.to_string()))?;
    let model_version = extract_string(dict, "modelVersion").map_err(MlError::InvalidOutput)?;

    let mut top3 = Vec::new();
    if let Some(top3_any) = dict
        .get_item("top3")
        .map_err(|e| MlError::InvalidOutput(e.to_string()))?
    {
        if let Ok(list) = top3_any.downcast::<PyList>() {
            for elem in list.iter() {
                if let Ok(d) = elem.downcast::<PyDict>() {
                    if let (Ok(cid), Ok(Some(prob_any))) =
                        (extract_string(d, "categoryId"), d.get_item("probability"))
                    {
                        if let Ok(probability) = prob_any.extract::<f64>() {
                            top3.push(CategoryTopItem {
                                category_id: cid,
                                probability,
                            });
                        }
                    }
                }
            }
        }
    }

    Ok(CategoryPredictResponse {
        category_id,
        confidence,
        top3,
        vocab_coverage,
        ood_score,
        ood_flag,
        model_version,
        cached: false,
    })
}

fn call_predict_sla_batch(
    py: Python<'_>,
    registry: &Py<PyAny>,
    items: &[SlaMlItem],
) -> Result<Vec<f64>, MlError> {
    let flat = build_sla_features_flat(items).map_err(MlError::InvalidInput)?;
    let arr = Array2::from_shape_vec((items.len(), SLA_FEATURE_COUNT), flat)
        .map_err(|e| MlError::InvalidInput(format!("Feature shape error: {e}")))?;
    let py_arr = PyArray2::from_owned_array(py, arr);

    let raw = registry
        .bind(py)
        .call_method1("predict_sla_batch", (py_arr,))
        .map_err(|e| MlError::PythonError(e.to_string()))?;

    raw.extract::<Vec<f64>>()
        .map_err(|e| MlError::InvalidOutput(format!("Expected list[float]: {e}")))
}
