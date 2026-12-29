# ── Stage 1: Build Python ML venv + Rust release binary with PyO3 ──
FROM rust:1-slim-bookworm AS builder

RUN apt-get update && \
    apt-get install -y --no-install-recommends python3 python3-dev python3-venv libgomp1 && \
    rm -rf /var/lib/apt/lists/*

# Isolated lightweight Python runtime venv (numpy + scipy only; zero PyTorch / pickle)
COPY py_ml/requirements.txt /tmp/requirements.txt
RUN python3 -m venv /opt/rust-core-venv && \
    /opt/rust-core-venv/bin/pip install --no-cache-dir --upgrade pip && \
    /opt/rust-core-venv/bin/pip install --no-cache-dir -r /tmp/requirements.txt

WORKDIR /build

COPY Cargo.toml Cargo.lock ./
COPY src ./src

ENV PYO3_PYTHON=/opt/rust-core-venv/bin/python
RUN cargo build --release --locked --features pyo3-ml

# ── Stage 2: Minimal non-root runtime ──
FROM debian:bookworm-slim AS runner

RUN apt-get update && \
    apt-get install -y --no-install-recommends ca-certificates curl python3 libpython3.11 libgomp1 && \
    rm -rf /var/lib/apt/lists/* && \
    groupadd --system --gid 1001 rustcore && \
    useradd --system --uid 1001 --gid rustcore --no-create-home rustcore

WORKDIR /app

COPY --from=builder /opt/rust-core-venv /opt/rust-core-venv
COPY --from=builder /build/target/release/civitas-rust-core /usr/local/bin/civitas-rust-core
COPY py_ml/civitas_ml ./py_ml/civitas_ml
COPY models ./models

# Read-only ownership for model artifacts
RUN chown -R root:rustcore /app/models /app/py_ml && \
    chmod -R a+rX /app/models /app/py_ml

ENV RUST_CORE_PORT=4100
ENV RUST_LOG=info
ENV ML_MODELS_DIR=/app/models
ENV PY_ML_DIR=/app/py_ml
ENV VIRTUAL_ENV=/opt/rust-core-venv
ENV PYTHONPATH=/opt/rust-core-venv/lib/python3.11/site-packages:/app/py_ml
ENV OMP_NUM_THREADS=2
ENV OPENBLAS_NUM_THREADS=1
ENV RAYON_NUM_THREADS=2

USER rustcore
EXPOSE 4100

CMD ["/usr/local/bin/civitas-rust-core"]
