# Civitas Lens — Safe Rust + PyO3 ML Implementation Report

**Date:** 2026-12-29  
**Branch / Base Commit:** `main` @ `80094cd`  
**Status:** Completed & Verified (all live Docker, PyO3, parity, deterministic, OOD, concurrency, and fallback tests passed; app live on `http://localhost:3001`)

---

## 1. Summary

Implemented the safe, zero-disruption deterministic + PyO3 ML architecture inside the existing internal Rust sidecar ([services/rust-core/](file:///Users/yash/Desktop/Hackfusion4/services/rust-core/src/lib.rs)) without altering existing API contracts, Supabase Auth (`AGENTS.md`), Prisma schema, UI flows, or the `3001:3000` Docker port binding.

- **Zero `pickle`/`joblib` deserialization:** All model artifacts serialize as JSON + compressed NumPy `.npz` loaded strictly with `allow_pickle=False`.
- **Mandatory SHA-256 verification:** [src/ml/mod.rs](file:///Users/yash/Desktop/Hackfusion4/services/rust-core/src/ml/mod.rs) verifies `schema_version == 1`, blocks path traversal, and validates every artifact checksum in [manifest.json](file:///Users/yash/Desktop/Hackfusion4/services/rust-core/models/manifest.json) before Python opens any file.
- **Zero `tokio` GIL blocking:** [src/ml/worker.rs](file:///Users/yash/Desktop/Hackfusion4/services/rust-core/src/ml/worker.rs) runs Python on a dedicated OS actor thread behind a bounded `mpsc(256)` queue with `500ms` timeouts, `rust-numpy` `Array2<f32>` transfer, LRU caching (`1,000` entries), and graceful startup degradation (`MlStatus::Degraded`).
- **Safe rollout policy:**
  - Zero-training-data deterministic rules (`ML_DETERMINISTIC_STATUS_ENABLED`, `ML_DETERMINISTIC_CLUSTER_SUMMARY_ENABLED`, `ML_FOLLOWUP_FSM_ENABLED`, `ML_MEDIA_QUALITY_PRECHECK_ENABLED`) are enabled in dev with automatic fallback to existing LLM paths.
  - Because [mock_grievance_history-DQoWAPK0.csv](file:///Users/yash/Desktop/Hackfusion4/mock_grievance_history-DQoWAPK0.csv) is 100% `SYNTHETIC_DEMO` English-only (`0` Indic rows), both ML models run strictly in read-only **`shadow` mode** (`ML_CATEGORY_MODE=shadow`, `ML_SLA_MODE=shadow`) in [docker-compose.dev.yml](file:///Users/yash/Desktop/Hackfusion4/docker-compose.dev.yml). All flags default to `false`/`off` in [.env.example](file:///Users/yash/Desktop/Hackfusion4/.env.example).

---

## 2. Offline Evaluation Results (Measured)

### A. Grievance Category Classifier (`SYNTHETIC_DEMO_BASELINE` — 800 rows, 5-fold GroupKFold on deduplicated text)
| Model | Accuracy | Macro-F1 | Weighted-F1 | Top-3 Acc | ECE | Sensitive Recall |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| `tfidf_logreg_calibrated` (exported, `T=0.25`) | `1.0000` | `1.0000` | `1.0000` | `1.0000` | `0.0000` | `1.0000` |
| `tfidf_linearsvc_calibrated` | `1.0000` | `1.0000` | `1.0000` | `1.0000` | `0.1282` | `1.0000` |

> **Important:** `1.0` CV score confirms the synthetic demo CSV uses templated English phrasing per category. It is **NOT** representative of real multilingual citizen complaints; keep `ML_CATEGORY_MODE=shadow` until ≥3,000 officer-verified multilingual labels are collected.  
> **OOD Gate Verified:** On gibberish input (`"asdf qwer zxcv 12345"`), the model returned `vocabCoverage: 0.0`, `oodScore: 0.9203`, `oodFlag: true`.

### B. SLA Breach Risk Predictor (403 non-AI resolved rows, strict temporal split: `282` train / `60` cal / `61` test)
| Model | PR-AUC | ROC-AUC | Brier Score | ECE |
| :--- | :---: | :---: | :---: | :---: |
| `heuristic_baseline` (`predictBreachRisk` weights) | `0.6829` | `0.5557` | `0.2341` | `0.0752` |
| **`logreg_platt_calibrated` (exported)** | **`0.7318`** | **`0.5921`** | **`0.2235`** | `0.0803` |
| `hist_gradient_boosting` | `0.7273` | `0.5816` | `0.2416` | `0.1865` |

> Regularized Logistic Regression + Platt calibration outperformed both the existing heuristic formula (`+0.0489` PR-AUC, `+0.0364` ROC-AUC, `-0.0106` Brier) and `HistGradientBoostingClassifier` (which overfit on 282 rows), while requiring only `numpy` + `scipy` at runtime (no LightGBM/PyTorch/scikit-learn in container).

---

## 3. Verification Results (Measured)

| Check | Result |
| :--- | :--- |
| Rust default tests (`cargo test`) | **PASS** — `21 passed; 0 failed` (`0.02s`) |
| Rust strict Clippy (`cargo clippy --all-targets -- -D warnings`) | **PASS** — 0 warnings, 0 errors |
| Docker `rust-core` release build (`--features pyo3-ml`) | **PASS** — `563MB` non-root image, `healthy`, internal `4100/tcp` only |
| Startup log check | `PyO3 ML actor initialized with SHA-256 verified pickle-free artifacts` |
| `civitas-lens` live endpoint (`http://localhost:3001`) | **PASS** — `HTTP 200` |
| `npx tsc --noEmit` & `npm run lint` | **PASS** — 0 errors, 0 warnings |
| `tests/ml-shadow-and-fallback.test.ts` (live `http://rust-core:4100`) | **PASS** — ML ready, status parse/render (EN/HI/MR), intake FSM/profanity/threat floors, media blur/blank/pHash headers, category cache hit & OOD abstention, SLA batch, **20 concurrent ML + rate-limit calls completed in `10ms` (`RL=10ms`)**, fail-open fallback |
| `tests/rust-parity.test.ts` (live `http://rust-core:4100`) | **PASS** |
| Regression suites (`geo-cluster`, `priority-and-labels`, `supabase-s3`, `auth-validation`, `auth-callback`) | **PASS** — all 5 suites passed |

---

## 4. Instant Rollback & Feature Flags

All flags in [.env.example](file:///Users/yash/Desktop/Hackfusion4/.env.example) default to `false` / `off`:
- `ML_DETERMINISTIC_STATUS_ENABLED`
- `ML_DETERMINISTIC_CLUSTER_SUMMARY_ENABLED`
- `ML_FOLLOWUP_FSM_ENABLED`
- `ML_MEDIA_QUALITY_PRECHECK_ENABLED`
- `ML_CATEGORY_MODE` (`off | shadow | hybrid`)
- `ML_SLA_MODE` (`off | shadow | active`)

To disable any module instantly with zero code changes, set its flag to `false`/`off` (or set `RUST_CORE_ENABLED=false` as master kill-switch) and restart `civitas-lens`.
