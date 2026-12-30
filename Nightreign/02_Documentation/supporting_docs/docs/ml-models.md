# Civitas Lens — Machine Learning Models Documentation

**Scope:** This document covers **only the trained Machine Learning (ML) models** built and served inside Civitas Lens via the internal Rust + PyO3 + NumPy sidecar ([`services/rust-core/`](file:///Users/yash/Desktop/Hackfusion4/services/rust-core/)).  
Hosted foundation models (Gemini LLM, Gemini Vision, Gemini Embeddings, Ollama, Groq Whisper ASR) and deterministic rule/policy engines (`PolicyAgent`, `status.rs`, `intake_rules.rs`, `geo.rs`, `priority.rs`) are intentionally **out of scope** for this reference.

---

## 1. Quick Summary

| Model Version | Prediction Task | Algorithm & Calibration | Artifact Size | Live Latency (HTTP P50 / P95) | Dev Mode / Default | Training Data Origin |
| :--- | :--- | :--- | ---: | :--- | :--- | :--- |
| **`category-tfidf-logreg-v1.0.0`** | Multi-class grievance category classification (`30` classes: `C001`–`C030`) + OOD abstention | Word `(1,2)` + Char `(3,5)` TF-IDF (`5,230` features) + L2 Multinomial Logistic Regression + Temperature Scaling (`T = 0.25`) | **376 KB** (`99 KB` JSON + `277 KB` NPZ) | Uncached: `0.51 ms` / `1.22 ms` (P99 `36.85 ms`)<br>Cached: `0.24 ms` / `0.53 ms` | Dev: `shadow`<br>Default: `off` | `SYNTHETIC_DEMO_BASELINE` (`800` English rows) |
| **`sla-logreg-platt-v1.0.0`** | Binary SLA breach probability prediction (`[0, 1]`) in batches | `StandardScaler` + 8-feature L2 Binary Logistic Regression + Platt Sigmoid Calibration (`a = 0.279818`, `b = 0.246758`) | **2.5 KB** (`1.6 KB` JSON + `884 B` NPZ) | Batch of 10: `0.31 ms` / `0.59 ms` (P99 `1.62 ms`) | Dev: `shadow`<br>Default: `off` | `SYNTHETIC_DEMO_BASELINE` (`403` non-AI resolved rows) |

> **Important Status Note:** Both models are **pickle-free**, **SHA-256 verified**, and currently operate in **read-only `shadow` mode** in development. They **do not** override live LLM routing or trigger database mutations, escalations, or auto-resolutions until real officer-verified multilingual datasets are collected and validated.

---

## 2. ML Runtime Architecture (Rust + PyO3 + NumPy)

Both ML models run **in-process** inside the private `civitas-rust-core` container (`4100/tcp`, never exposed on the host) using a dedicated OS thread actor so Python's Global Interpreter Lock (GIL) never blocks `tokio` async I/O or security endpoints.

```mermaid
flowchart LR
  Next["Next.js App (src/lib/rust/ml.ts)"] -->|"POST /v1/ml/* (Bearer token)"| Auth["Constant-Time SHA-256 Auth (src/auth.rs)"]
  Auth --> Validate["Rust Input Validator (src/ml/schemas.rs)"]
  Validate --> Cache{"LRU Cache Hit? (Category only, 1,000 entries)"}
  Cache -->|"Hit"| Resp["JSON Response (cached: true)"]
  Cache -->|"Miss"| Queue["Bounded mpsc Channel (cap: 256, timeout: 500ms)"]
  Queue --> Actor["Dedicated OS Thread: pyo3-ml-actor (src/ml/worker.rs)"]
  Actor -->|"rust-numpy zero-copy Array2<f32>"| Reg["Singleton ModelRegistry (registry.py)"]
  Reg --> Cat["category_model.py (JSON + NPZ)"]
  Reg --> Sla["sla_model.py (JSON + NPZ)"]
  Cat --> PostVal["Rust Output Validator (NaN/Inf/[0,1] checks)"]
  Sla --> PostVal
  PostVal --> Resp
```

### Runtime, Security & Reliability Guarantees

| Guarantee | Implementation Detail | Source File |
| :--- | :--- | :--- |
| **Zero `pickle` / `joblib` RCE** | Models are stored strictly as plain UTF-8 JSON and compressed NumPy `.npz` archives loaded with `allow_pickle=False`. Runtime container installs only `numpy` and `scipy` (no PyTorch, no scikit-learn, no LightGBM wheel). | [registry.py](file:///Users/yash/Desktop/Hackfusion4/services/rust-core/py_ml/civitas_ml/registry.py) |
| **Mandatory Integrity Check** | At startup, Rust parses `manifest.json`, requires `schema_version == 1`, blocks path traversal (`/` / `\` / `..`), and verifies the exact SHA-256 hash of every artifact **before** Python opens any file. Tampered or missing artifacts force safe degradation. | [src/ml/mod.rs](file:///Users/yash/Desktop/Hackfusion4/services/rust-core/src/ml/mod.rs) |
| **GIL Isolation & Backpressure** | `Python::with_gil` runs exclusively on the single `"pyo3-ml-actor"` OS thread. Callers enqueue via `try_send` (`HTTP 503` if the 256-slot queue is full) and wait with a strict `500 ms` timeout (`HTTP 504`). | [src/ml/worker.rs](file:///Users/yash/Desktop/Hackfusion4/services/rust-core/src/ml/worker.rs) |
| **Output Validation** | Rust rejects empty `categoryId`, `NaN`, `Inf`, mismatched batch lengths, or any probability / OOD score outside `[0.0, 1.0]` before returning HTTP `200`. | [src/ml/schemas.rs](file:///Users/yash/Desktop/Hackfusion4/services/rust-core/src/ml/schemas.rs) |
| **Graceful Startup Degradation** | If Python fails to initialize or `manifest.json` fails verification, `MlEngine` transitions to `MlStatus::Degraded` (`HTTP 503` on `/v1/ml/*`) while all other Rust security services (`media`, `privacy`, `ratelimit`, `geo`, `sla`, `boundaries`) keep running normally. | [src/ml/mod.rs](file:///Users/yash/Desktop/Hackfusion4/services/rust-core/src/ml/mod.rs) |
| **Prediction Caching** | Category predictions are cached in a bounded LRU cache (`1,000` entries) keyed by `<model_version>:<sha256(lowercase(text))>`. | [src/ml/worker.rs](file:///Users/yash/Desktop/Hackfusion4/services/rust-core/src/ml/worker.rs) |
| **Resource Limits & Footprint** | Container image: `563 MB` (non-root user `rustcore`, UID `1001`). Measured live RSS: **`21.58 MiB`**, idle CPU: **`0.00%`**. Thread caps: `OMP_NUM_THREADS=2`, `OPENBLAS_NUM_THREADS=1`, `RAYON_NUM_THREADS=2`. | [Dockerfile](file:///Users/yash/Desktop/Hackfusion4/services/rust-core/Dockerfile), [docker-compose.dev.yml](file:///Users/yash/Desktop/Hackfusion4/docker-compose.dev.yml) |

### Key Health Check
`GET /healthz` (unauthenticated internal Docker healthcheck) reports ML readiness without exposing secrets:
```json
{
  "status": "ok",
  "service": "civitas-rust-core",
  "version": "0.1.0",
  "ml": {
    "status": "ready",
    "engine": "pyo3-numpy-pickle-free",
    "categoryModelVersion": "category-tfidf-logreg-v1.0.0",
    "slaModelVersion": "sla-logreg-platt-v1.0.0",
    "dataOrigin": "SYNTHETIC_DEMO_BASELINE",
    "recommendedMode": "shadow"
  }
}
```

---

## 3. Model 1 — Grievance Category Classifier (`category-tfidf-logreg-v1.0.0`)

### Purpose & Integration
Classifies a citizen's grievance text into one of the **30 configured municipal categories** (`C001`–`C030` from [`grievance_category_master-BBrN-qEO.csv`](file:///Users/yash/Desktop/Hackfusion4/grievance_category_master-BBrN-qEO.csv)), returning a calibrated confidence score, top-3 ranked category candidates, and an out-of-distribution (OOD) abstention flag.

- **Rust endpoint:** `POST /v1/ml/category` (max body `64 KB`; text capped at `20,000` chars)
- **Inference code:** [category_model.py](file:///Users/yash/Desktop/Hackfusion4/services/rust-core/py_ml/civitas_ml/category_model.py)
- **Training code:** [train_category.py](file:///Users/yash/Desktop/Hackfusion4/services/rust-core/py_ml/training/train_category.py)
- **Next.js caller:** [`predictCategoryViaRust()` / `runCategoryShadowComparison()`](file:///Users/yash/Desktop/Hackfusion4/src/lib/rust/ml.ts) invoked from [`runIntakeAgent()`](file:///Users/yash/Desktop/Hackfusion4/src/lib/agents/intake.ts)

### Model Architecture & Mathematics

1. **Feature Extraction (Pure Python + NumPy, matching scikit-learn `TfidfVectorizer(sublinear_tf=True)`):**
   - **Word n-grams:** Lowercase tokens matching `(?u)\b\w\w+\b`, n-gram range `(1, 2)`, vocabulary size **`1,200`**.
   - **Character n-grams (`char_wb`):** Space-padded lowercase words, n-gram range `(3, 5)`, vocabulary size **`4,030`**.
   - **Total feature vector length:** `1,200 + 4,030 = 5,230` floats.
   - Each block independently applies sublinear term frequency, multiplies by precomputed IDF weights, and applies L2 normalization before concatenation:
     $$\text{tf\_sublinear}(t) = 1 + \ln(\text{count}(t)), \qquad v_i = \frac{\text{tf\_sublinear}(i) \cdot \text{idf}_i}{\|\mathbf{v}\|_2}$$
2. **Linear Classifier:**
   - **Algorithm:** L2-regularized Multinomial Logistic Regression (`C = 4.0`, `max_iter = 1000`, `class_weight = "balanced"`).
   - **Logits:** $\mathbf{z} = W \mathbf{x} + \mathbf{b}$ where $W \in \mathbb{R}^{30 \times 5230}$ and $\mathbf{b} \in \mathbb{R}^{30}$.
3. **Probability Calibration (Temperature Scaling):**
   - Temperature $T = 0.25$ fitted via NLL grid search over `[0.25, 2.5]` on out-of-fold validation logits:
     $$P(y = k \mid \mathbf{x}) = \frac{\exp(z_k / T)}{\sum_{j=1}^{30} \exp(z_j / T)}$$
4. **Out-of-Distribution (OOD) Abstention Gate:**
   - `vocabCoverage`: fraction of input word unigrams present in `word_vocab`.
   - `normEntropy`: Shannon entropy of $\mathbf{p}$ divided by $\ln(30)$.
   - `oodScore = round(clamp(0.5 * (1 - vocabCoverage) + 0.5 * normEntropy, 0, 1), 4)`
   - **`oodFlag = (vocabCoverage < 0.15) OR (max(p) < 0.20)`**
   - Verified behavior on gibberish (`"asdf qwer zxcv 12345"`): `vocabCoverage = 0.0`, `oodScore = 0.9203`, `oodFlag = true`.

### Artifacts & Checksums

| File | Size | SHA-256 (from [`manifest.json`](file:///Users/yash/Desktop/Hackfusion4/services/rust-core/models/manifest.json)) | Contents |
| :--- | ---: | :--- | :--- |
| [`category_tfidf_logreg_v1.json`](file:///Users/yash/Desktop/Hackfusion4/services/rust-core/models/category_tfidf_logreg_v1.json) | `99 KB` | `0d318a043987fec9c64de648be04168c4b64f4cecbb95ba3254d326a6a570a15` | `model_version`, `classes` (`30`), `word_vocab` (`1,200`), `char_vocab` (`4,030`), n-gram params, `temperature` (`0.25`), OOD thresholds, CV metrics |
| [`category_weights_v1.npz`](file:///Users/yash/Desktop/Hackfusion4/services/rust-core/models/category_weights_v1.npz) | `277 KB` | `9bb5eb6e9e921c420d1e85e778c2cd471d5b265e50e47d4cb20762973a306957` | Compressed `float32` arrays: `word_idf`, `char_idf`, `coef` (`30 × 5230`), `intercept` (`30`) |

### Training Dataset & Measured 5-Fold Cross-Validation

- **Source dataset:** [`mock_grievance_history-DQoWAPK0.csv`](file:///Users/yash/Desktop/Hackfusion4/mock_grievance_history-DQoWAPK0.csv) (`800` rows, `690` unique complaint texts, `0` non-ASCII/Indic rows, min class `C014` = `7` rows, max class `C016` = `35` rows).
- **Preprocessing & leakage prevention:** PII scrubbed via [`prepare_dataset.py`](file:///Users/yash/Desktop/Hackfusion4/services/rust-core/py_ml/training/prepare_dataset.py) (emails, Aadhaar-like 12-digit IDs, Indian 10-digit phones). Exact duplicate texts are hashed into groups and split using **`GroupKFold(n_splits=5)`** so duplicate phrasing never leaks across train and validation folds.

| Candidate Model | Accuracy | Macro-F1 | Weighted-F1 | Top-3 Accuracy | ECE *(lower = better)* | Sensitive Recall |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| **`tfidf_logreg_calibrated` (exported)** | `1.0000` | `1.0000` | `1.0000` | `1.0000` | **`0.0000`** | `1.0000` |
| `tfidf_linearsvc_calibrated` | `1.0000` | `1.0000` | `1.0000` | `1.0000` | `0.1282` | `1.0000` |

> **Critical Caveat:** The `1.0000` CV score reflects the templated English nature of `SYNTHETIC_DEMO` data where only city/locality names vary per category. `temperature = 0.25` also hit the lower bound of the tuning grid because of trivial linear separability. Real citizen speech (typos, code-mixed Hinglish, Hindi/Marathi/Tamil scripts) **will** score significantly lower until retrained on officer-verified multilingual data.

### HTTP API Contract (`POST /v1/ml/category`)

**Request:**
```json
{
  "text": "Large pothole on the main road causing traffic accident risk"
}
```

**Response (`200 OK`):**
```json
{
  "categoryId": "C001",
  "confidence": 0.9986,
  "top3": [
    { "categoryId": "C001", "probability": 0.9986 },
    { "categoryId": "C002", "probability": 0.0003 },
    { "categoryId": "C009", "probability": 0.0002 }
  ],
  "vocabCoverage": 0.4,
  "oodScore": 0.3022,
  "oodFlag": false,
  "modelVersion": "category-tfidf-logreg-v1.0.0",
  "cached": false
}
```

### Live Measured Latency (`n = 100` sequential HTTP calls from `civitas-lens` → `rust-core:4100`)
- **Uncached:** P50 = **`0.51 ms`**, P95 = **`1.22 ms`**, P99 = **`36.85 ms`**, Mean = **`0.97 ms`**
- **Cached:** P50 = **`0.24 ms`**, P95 = **`0.53 ms`**, P99 = **`1.04 ms`**, Mean = **`0.28 ms`**

### Feature Flag Modes (`ML_CATEGORY_MODE`)
- `off` *(default in `.env.example`)*: Model is not called.
- `shadow` *(current dev setting in `docker-compose.dev.yml`)*: Fires asynchronously after LLM extraction with a SHA-256-hashed `refHash` (zero PII logged). Never changes the live response or writes to the database.
- `hybrid`: Only consults ML when the LLM returned no sensitive category and either failed to resolve a category or had confidence `< 0.70`; accepts the ML prediction **only** if `oodFlag == false`, `confidence >= 0.85`, and the predicted category is **not** `sensitive`.

---

## 4. Model 2 — SLA Breach Risk Predictor (`sla-logreg-platt-v1.0.0`)

### Purpose & Integration
Predicts the calibrated probability `[0.0, 1.0]` that an open municipal grievance will **breach its SLA deadline** (`resolution_date > submission_date + sla_days`), scored in vectorized batches during SLA monitoring sweeps.

- **Rust endpoint:** `POST /v1/ml/sla` (max body `2 MB`; up to `2,000` items per batch)
- **Inference code:** [sla_model.py](file:///Users/yash/Desktop/Hackfusion4/services/rust-core/py_ml/civitas_ml/sla_model.py)
- **Training code:** [train_sla.py](file:///Users/yash/Desktop/Hackfusion4/services/rust-core/py_ml/training/train_sla.py)
- **Next.js caller:** [`predictSlaBatchViaRust()` / `runSlaShadowComparison()`](file:///Users/yash/Desktop/Hackfusion4/src/lib/rust/ml.ts) invoked from [`runSlaMonitoringSweep()`](file:///Users/yash/Desktop/Hackfusion4/src/lib/sla/cron-runner.ts)

### Input Feature Schema (Exact Order — 8 `float32` Features)

Rust constructs a contiguous row-major `ndarray::Array2<f32>` (`N × 8`) in [`build_sla_features_flat()`](file:///Users/yash/Desktop/Hackfusion4/services/rust-core/src/ml/schemas.rs), clamps every value to reject extremes/NaN/Inf, and transfers it to Python via `rust-numpy`.

| # | Feature Name | JSON Key | Rust Clamp Range | Definition |
|---:| :--- | :--- | :---: | :--- |
| 0 | `elapsed_ratio` | `elapsedRatio` | `[0.0, 2.0]` | Fraction of SLA window elapsed (`max(1 - remaining/window, age/window)`, `1.0` if breached) |
| 1 | `p90_ratio` | `p90Ratio` | `[0.0, 10.0]` | Historical category/taluka 90th-percentile resolution days divided by `sla_days` (`0.7` fallback if missing) |
| 2 | `backlog_norm` | `backlogNorm` | `[0.0, 1.0]` | Responsible department's open grievance count divided by `20.0`, clamped |
| 3 | `reopen_score` | `reopenScore` | `[0.0, 1.0]` | `min(1.0, disputeCount * 0.5 + (status == "REOPENED" ? 0.5 : 0.0))` |
| 4 | `sla_days` | `slaDays` | `[1.0, 365.0]` | Configured target resolution days for the grievance's category |
| 5 | `is_sensitive` | `isSensitive` | `{0.0, 1.0}` | `1.0` if `categoryMaster.sensitive == true`, else `0.0` |
| 6 | `is_high_or_critical` | `isHighOrCritical` | `{0.0, 1.0}` | `1.0` if `severity >= 4`, else `0.0` |
| 7 | `cat_breach_rate` | `catBreachRate` | `[0.0, 1.0]` | Historical SLA breach rate for the category (from `HistoricalSlaBenchmark.predicted_breach_rate`, fallback `0.5`) |

### Model Architecture & Mathematics

1. **Standardization:**
   $$\tilde{x}_i = \frac{x_i - \mu_i}{\max(\sigma_i, 10^{-9})}$$
   *(using training-set `scaler_mean` $\mu$ and `scaler_scale` $\sigma$ stored in `sla_weights_v1.npz`)*
2. **Regularized Binary Logistic Regression:**
   - L2 regularization `C = 0.5`, `max_iter = 1000`.
   - Raw logit: $z = \mathbf{w}^\top \tilde{\mathbf{x}} + b$.
3. **Platt Sigmoid Calibration:**
   - Fitted on the chronological calibration holdout fold (`60` rows) to align outputs with real breach probabilities:
     $$P(\text{breach} = 1 \mid \mathbf{x}) = \sigma(a \cdot z + b_0), \qquad a = 0.279818, \quad b_0 = 0.246758$$
     with $a \cdot z + b_0$ clipped to `[-35.0, 35.0]` for numerical stability and rounded to `4` decimals.

### Artifacts & Checksums

| File | Size | SHA-256 (from [`manifest.json`](file:///Users/yash/Desktop/Hackfusion4/services/rust-core/models/manifest.json)) | Contents |
| :--- | ---: | :--- | :--- |
| [`sla_meta_v1.json`](file:///Users/yash/Desktop/Hackfusion4/services/rust-core/models/sla_meta_v1.json) | `1.6 KB` | `3a00f84de3eb9c45d62c592d8917aa9363a267448977dff515f7e2d4bb1964ec` | `model_version`, `feature_names` (`8`), `platt_a`, `platt_b`, `split_counts`, `category_breach_rates` (`30`), temporal benchmark metrics |
| [`sla_weights_v1.npz`](file:///Users/yash/Desktop/Hackfusion4/services/rust-core/models/sla_weights_v1.npz) | `884 B` | `80c10f5d157d3a1fd6730c056555c4f09d0ece535d3455f011921b5e78991106` | Compressed `float32` arrays: `scaler_mean` (`8`), `scaler_scale` (`8`), `coef` (`8`), `intercept` (`1`) |

### Training Dataset & Measured Strict Temporal Holdout Comparison

- **Source & filtering:** Started from `800` rows in [`mock_grievance_history-DQoWAPK0.csv`](file:///Users/yash/Desktop/Hackfusion4/mock_grievance_history-DQoWAPK0.csv). Excluded `304` unresolved rows (`resolution_date` empty) and `93` `ai_auto_closed = True` demo rows → **`403` resolved non-AI rows**.
- **Leakage prevention:** Sorted strictly chronologically by `submission_date` (no random shuffling) — **`282` train (earliest 70%) / `60` calibration (next 15%) / `61` test (latest 15%)**. Category `p90` and `cat_breach_rate` statistics were computed strictly from the train split. Each row was expanded into 3 pre-deadline observation snapshots (`elapsed_ratio` ∈ `{0.25, 0.50, 0.75}`).

| Model | PR-AUC *(higher = better)* | ROC-AUC *(higher = better)* | Brier Score *(lower = better)* | ECE *(lower = better)* |
| :--- | :---: | :---: | :---: | :---: |
| `heuristic_baseline` (`predictBreachRisk` weights) | `0.6829` | `0.5557` | `0.2341` | `0.0752` |
| **`logreg_platt_calibrated` (exported)** | **`0.7318`** | **`0.5921`** | **`0.2235`** | `0.0803` |
| `hist_gradient_boosting` (scikit-learn GBDT) | `0.7273` | `0.5816` | `0.2416` | `0.1865` |

> **Why LogReg + Platt Won:** It beat both the hand-weighted heuristic (`+0.0489` PR-AUC, `+0.0364` ROC-AUC, `-0.0106` Brier) and `HistGradientBoostingClassifier` (which overfit on 282 rows, degrading ECE to `0.1865`). Note that `reopen_score` is `0.0` in historical training rows because the CSV lacks dispute history.

### HTTP API Contract (`POST /v1/ml/sla`)

**Request:**
```json
{
  "items": [
    {
      "reportId": "rep-101",
      "elapsedRatio": 0.75,
      "p90Ratio": 1.35,
      "backlogNorm": 0.6,
      "reopenScore": 0.0,
      "slaDays": 3,
      "isSensitive": true,
      "isHighOrCritical": true,
      "catBreachRate": 0.75
    }
  ]
}
```

**Response (`200 OK`):**
```json
{
  "results": [
    {
      "reportId": "rep-101",
      "breachProbability": 0.6722,
      "modelVersion": "sla-logreg-platt-v1.0.0"
    }
  ],
  "modelVersion": "sla-logreg-platt-v1.0.0"
}
```

### Live Measured Latency (`n = 100` sequential HTTP calls, batch of 10 reports)
- **P50:** **`0.31 ms`**, **P95:** **`0.59 ms`**, **P99:** **`1.62 ms`**, **Mean:** **`0.36 ms`** *(~2,700 batches/s single-client)*.

### Feature Flag Modes (`ML_SLA_MODE`)
- `off` *(default in `.env.example`)*: Model is not called.
- `shadow` *(current dev setting in `docker-compose.dev.yml`)*: Fires asynchronously during `runSlaMonitoringSweep()`, logging `meanAbsDiff` against deterministic `predictBreachRisk()` scores with zero DB or escalation side effects.
- `active`: Conservatively combines `max(basePrediction.breachRisk, mlProb)` for non-breached open reports so ML can only surface **earlier** risk warnings and can never mask an already-breached SLA.

---

## 5. Operations, Retraining & Promotion Checklist

### Feature Flags & Instant Rollback
All flags live in [`.env.example`](file:///Users/yash/Desktop/Hackfusion4/.env.example) (default `off`) and [`docker-compose.dev.yml`](file:///Users/yash/Desktop/Hackfusion4/docker-compose.dev.yml) (set to `shadow`):
- `ML_CATEGORY_MODE=off | shadow | hybrid`
- `ML_SLA_MODE=off | shadow | active`
- Master kill-switch: `RUST_CORE_ENABLED=false`

Setting either flag to `off` and restarting `civitas-lens` reverts instantly with **zero** code or database changes.

### Retraining & Integrity Update Commands
```bash
# 1. Retrain both baseline models (generates JSON + NPZ, zero pickle)
python3 services/rust-core/py_ml/training/train_category.py
python3 services/rust-core/py_ml/training/train_sla.py

# 2. Rebuild rust-core after updating manifest.json SHA-256 hashes
docker compose -f docker-compose.dev.yml up -d --build rust-core

# 3. Verify Rust unit tests, manifest integrity check & live PyO3 endpoints
cd services/rust-core && cargo test && cargo clippy --all-targets -- -D warnings
docker compose -f docker-compose.dev.yml exec -T civitas-lens npx tsx tests/ml-shadow-and-fallback.test.ts
```

### Required Gates Before Promoting Out of `shadow` Mode
- **Category Classifier (`category-tfidf-logreg-v1.0.0` → `hybrid`):**
  - Collect ≥ `3,000` real, `HUMAN_OFFICER`-verified complaints across English, Hindi, Marathi, and Hinglish (exclude `SYNTHETIC_DEMO` and `ai_auto_closed` rows).
  - Achieve Macro-F1 ≥ LLM baseline, Sensitive-Category Recall ≥ `0.98`, **0% false auto-resolve on sensitive cases**, and ECE ≤ `0.05`.
- **SLA Breach Predictor (`sla-logreg-platt-v1.0.0` → `active`):**
  - Collect ≥ `2,000` real resolved grievances spanning ≥ 3 months (including live `disputeCount` / `REOPENED` history).
  - Beat `predictBreachRisk()` on a strict temporal holdout in PR-AUC (`+0.05` min), Brier Score, and ECE (≤ `0.05`).

### Related Files & References
- Manifest: [manifest.json](file:///Users/yash/Desktop/Hackfusion4/services/rust-core/models/manifest.json)
- Dataset prep: [prepare_dataset.py](file:///Users/yash/Desktop/Hackfusion4/services/rust-core/py_ml/training/prepare_dataset.py)
- Live verification suite: [ml-shadow-and-fallback.test.ts](file:///Users/yash/Desktop/Hackfusion4/tests/ml-shadow-and-fallback.test.ts)
- Implementation report: [ml-implementation-report.md](file:///Users/yash/Desktop/Hackfusion4/docs/ml-implementation-report.md)
- Implementation checkpoint: [ml-implementation-checkpoint.json](file:///Users/yash/Desktop/Hackfusion4/docs/ml-implementation-checkpoint.json)
