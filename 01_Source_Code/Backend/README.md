# Backend — Rust Core + Python ML Microservice

This directory contains the high-performance **`civitas-rust-core`** microservice (Axum + Tokio + PyO3 CPU-only ML worker) running on internal port **`4100`**.

> **Note:** The web-facing REST API endpoints live in `../Frontend/src/app/api/**` (Next.js App Router). This service executes latency-sensitive, memory-safe civic intelligence and ML inference called by the Next.js server over `RUST_CORE_URL`.

## Key Components
- `src/` — Rust Axum HTTP server, internal auth middleware, deterministic status/cluster summaries, geo-spatial Haversine helpers, SLA & breach prediction, policy rule evaluation, and PyO3 bridge.
- `models/` — Pre-trained CPU-only ML model artifacts (`category`, `sla`, etc.) loaded safely without `pickle`/`joblib` deserialization.
- `py_ml/` — Lightweight NumPy/SciPy inference helpers (`requirements.txt`).
- `Cargo.toml` / `Cargo.lock` — Rust dependencies and reproducible lockfile.
- `Dockerfile` — Multi-stage container build for production and development.

## Health Check
```bash
curl http://localhost:4100/healthz
```
