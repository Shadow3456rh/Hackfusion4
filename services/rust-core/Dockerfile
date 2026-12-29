# ── Stage 1: Build release binary ──
FROM rust:1-slim-bookworm AS builder

WORKDIR /build

COPY Cargo.toml Cargo.lock ./
COPY src ./src

RUN cargo build --release --locked

# ── Stage 2: Minimal non-root runtime ──
FROM debian:bookworm-slim AS runner

RUN apt-get update && \
    apt-get install -y --no-install-recommends ca-certificates curl && \
    rm -rf /var/lib/apt/lists/* && \
    groupadd --system --gid 1001 rustcore && \
    useradd --system --uid 1001 --gid rustcore --no-create-home rustcore

COPY --from=builder /build/target/release/civitas-rust-core /usr/local/bin/civitas-rust-core

ENV RUST_CORE_PORT=4100
ENV RUST_LOG=info

USER rustcore
EXPOSE 4100

CMD ["/usr/local/bin/civitas-rust-core"]
