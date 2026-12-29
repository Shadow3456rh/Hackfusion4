# Civitas Lens — Rust Security & Performance Sidecar Migration Report

**Date:** 2026-12-29  
**Branch / Base Commit:** `main` @ `80094cd`  
**Status:** Completed & Verified (live Docker dev stack healthy, parity & security tests passing)

---

## 1. Executive Summary

High-risk security boundaries and CPU-bound backend workloads in **Civitas Lens** have been migrated to an internal-only **Rust sidecar service** (`services/rust-core/`, image size `172MB`, running as non-root user `rustcore`) while keeping **Next.js 15**, **Supabase Auth (`getUser()`)**, **`app_metadata.role`**, **Prisma**, and all existing UI/API contracts completely unchanged.

All integrations route through a single typed adapter ([src/lib/rust/client.ts](file:///Users/yash/Desktop/Hackfusion4/src/lib/rust/client.ts)) gated by `RUST_CORE_ENABLED`, with a built-in circuit breaker (5 failures → 15s open) and automatic fallback to the original TypeScript implementations.

```mermaid
flowchart LR
  Browser["Citizen / Admin Browser"] -->|"HTTPS / Cookie"| Next["Next.js 15 App (civitas-lens:3000)"]
  Next -->|"Supabase Auth getUser() / Prisma"| DB["Supabase PostgreSQL + pgvector"]
  Next -->|"Private Docker network + Bearer token"| Rust["civitas-rust-core (rust-core:4100)"]
  Rust --> Media["/v1/media/sanitize (EXIF/polyglot strip)"]
  Rust --> Privacy["/v1/privacy/scrub (ReDoS-proof PII)"]
  Rust --> RL["/v1/ratelimit/check (Bounded DashMap)"]
  Rust --> Geo["/v1/geo/cluster-match (Parallel rayon)"]
  Rust --> SLA["/v1/sla/batch-predict (Parallel rayon)"]
  Rust --> Prio["/v1/priority/batch-score (Parallel rayon)"]
  Rust --> Bounds["/v1/boundaries/fetch (Allowlisted LRU)"]
  Next -.->|"Fallback if disabled/unreachable"| TS["Existing TS implementations"]
```

---

## 2. Phases Completed

| Phase | Capability | Rust Implementation | Next.js Integration | Security / Optimization Benefit |
| :--- | :--- | :--- | :--- | :--- |
| **1. Foundation** | Sidecar server, constant-time bearer auth, circuit-breaker TS client | `services/rust-core/src/main.rs`, `src/lib.rs`, `src/auth.rs`, `src/math.rs` | `src/lib/rust/client.ts`, `docker-compose.dev.yml`, `docker-compose.yml`, `.env.example` | Fixed-length SHA-256 + `subtle::ConstantTimeEq` auth; empty secret fails closed (`HTTP 503`); port `4100` never bound on host |
| **2. Media Sanitizer** | Evidence photo decoding & re-encoding | `services/rust-core/src/media.rs` (`POST /v1/media/sanitize`) | `src/lib/storage/supabaseS3.ts` (`uploadEvidenceImage`) | Strips EXIF/GPS/IPTC/XMP/tEXt metadata & trailing polyglot bytes; enforces `8192x8192` & `64MB` decode-alloc limits; returns SHA-256 hash; fails closed on `RustValidationError` |
| **3. Privacy Scrubber** | Batch PII masking & optional incidental redaction | `services/rust-core/src/privacy.rs` (`POST /v1/privacy/scrub`) | `src/lib/privacy/identity.ts`, `src/app/api/officer/queue/route.ts`, `src/app/api/outbox/route.ts`, `src/app/api/sla/bottlenecks/route.ts` | Replaces dynamic JS `RegExp` with `aho-corasick` + linear-time Rust `regex` (ReDoS-proof); exact mask parity (`******10`, `a***@domain`, `A***`); optional incidental email/phone/Aadhaar scrubbing |
| **4. Rate Limiter** | Bounded shared sliding-window limiter | `services/rust-core/src/ratelimit.rs` (`POST /v1/ratelimit/check`) | `src/lib/utils/rateLimit.ts`, `/api/extract`, `/api/followup`, `/api/status`, `/api/transcribe`, `/api/upload` | Eliminates unbounded memory growth (`MAX_KEYS = 50_000` in Rust + `10_000` in local fallback + 60s TTL sweep); adds `60/min` limit to `/api/upload` |
| **5. Compute Engine** | Vectorized clustering, SLA & priority scoring | `src/geo.rs`, `src/sla.rs`, `src/priority.rs` | `src/lib/geo/cluster.ts`, `src/lib/sla/cron-runner.ts`, `src/lib/grievances/priority.ts` | Parallel `rayon` execution with JS-exact rounding (`js_round = (x + 0.5).floor()`); offloads CPU-heavy batch math from the Node.js event loop |
| **6. Boundaries Cache** | Allowlisted GeoJSON proxy cache | `services/rust-core/src/boundaries.rs` (`POST /v1/boundaries/fetch`) | `src/app/api/boundaries/route.ts` | Strict HTTPS prefix allowlist, rejects `..`/`@`/whitespace, `redirect::Policy::none()` (prevents SSRF redirect bypass), bounded LRU (`16` entries, 24h TTL, `25MB` max) |

### Bug Caught & Fixed During Verification
- **DashMap shard deadlock (`services/rust-core/src/ratelimit.rs`):** The capacity-eviction branch held a shard read lock from `self.entries.iter().next()` inside an `if let` block while calling `self.entries.remove(...)` on the same shard. Fixed by dropping the iterator before removal, verified immediately by `ratelimit::tests::enforces_hard_capacity_bound`.

### Invariants Preserved (`AGENTS.md`)
- Supabase Auth remains the single source of identity (`supabase.auth.getUser()` untouched).
- Roles continue to come strictly from `app_metadata.role` (`"citizen" | "admin"`).
- Every existing API route retains `requireUser()` / `requireRole("admin")` and server-side ownership checks.
- No Prisma schema changes or `auth` schema touches.
- No `.env` secret values modified or printed; `RUST_INTERNAL_SECRET` is server-only.
- Every synchronous TypeScript export signature was preserved unchanged.

---

## 3. Verification Results

| Check | Command / Target | Result |
| :--- | :--- | :--- |
| Rust Unit & Handler Tests | `cd services/rust-core && cargo test` | **PASS** — `16 passed; 0 failed` in `0.02s` |
| Rust Clippy (strict) | `cd services/rust-core && cargo clippy --all-targets -- -D warnings` | **PASS** — 0 warnings, 0 errors |
| Cargo Audit | `cargo-audit` | **SKIPPED** — `cargo-audit` binary not installed in host environment |
| TypeScript Typecheck | `docker compose -f docker-compose.dev.yml exec -T civitas-lens npx tsc --noEmit` | **PASS** — 0 errors |
| ESLint | `docker compose -f docker-compose.dev.yml exec -T civitas-lens npm run lint` | **PASS** — `No ESLint warnings or errors` |
| Rust Parity & Security Suite | `npx tsx tests/rust-parity.test.ts` (against live `http://rust-core:4100`) | **PASS** — healthz, 401 auth, EXIF/tEXt/polyglot strip, corrupt PNG fail-closed, PII parity + incidental scrub, officer batch serialization, rate limit allow/block, cluster parity, SLA parity (RESOLVED/LOW/HIGH/BREACHED), priority parity, SSRF 400 rejection, fail-open fallback |
| Regression (`RUST_CORE_ENABLED=false`) | `geo-cluster`, `priority-and-labels`, `supabase-s3`, `auth-validation`, `auth-callback` | **PASS** — all 5 suites passed |
| Regression (`RUST_CORE_ENABLED=true`) | `geo-cluster`, `priority-and-labels`, `supabase-s3` | **PASS** — all 3 suites passed |
| Docker Live Stack | `docker compose -f docker-compose.dev.yml up -d --build` | **PASS** — `hackfusion4-rust-core-1` `healthy` (`4100/tcp` internal only), `hackfusion4-civitas-lens-1` `HTTP 200` on `http://localhost:3000` |
| External DB / Node-22-only Suites | `policy.test.ts`, `auth-phone.test.ts` | **ENV-BLOCKED** — `policy.test.ts` could not reach remote Supabase pooler (`aws-1-ap-northeast-1.pooler.supabase.com:6543`); `auth-phone.test.ts` passed middleware redirect sequence checks, then hit Node 20 missing native `WebSocket` in `@supabase/realtime-js` |

> **Recommendation:** Install `cargo-audit` in CI (`cargo install cargo-audit` or `rustsec/audit-check` GitHub Action) and run the DB-backed suites (`policy`, `catalog-and-policy`, `audit-transaction`, `sensitive-paths`, `auth`, `auth-roles-matrix`) against a reachable Supabase instance before production rollout.

---

## 4. Operations & Rollback Guide

### Environment Variables (`.env.example`)
- `RUST_CORE_ENABLED` (`false` in `.env.example`, `true` in `docker-compose.dev.yml`) — master toggle.
- `RUST_CORE_URL` (`http://rust-core:4100`) — internal sidecar URL.
- `RUST_CORE_TIMEOUT_MS` (`3000`) — per-request timeout before circuit breaker fallback.
- `RUST_INTERNAL_SECRET` — shared server-only Bearer secret (never use `NEXT_PUBLIC_`). Generate a random 32+ byte secret for production.
- `RUST_MEDIA_REQUIRED` (`false`) — set `true` in production to fail closed if the Rust image sanitizer is unreachable.

### Instant Zero-Downtime Rollback
Set `RUST_CORE_ENABLED=false` (and `RUST_MEDIA_REQUIRED=false`) in the runtime environment and restart `civitas-lens`. Every migrated path immediately reverts to its original TypeScript implementation without code changes or database migrations.

### Useful Commands
```bash
# Run Rust dev stack with hot reload + rust-core sidecar
docker compose -f docker-compose.dev.yml up -d --build

# Check Rust sidecar logs
docker compose -f docker-compose.dev.yml logs -f rust-core

# Re-run live parity suite inside the dev container
docker compose -f docker-compose.dev.yml exec -T civitas-lens npx tsx tests/rust-parity.test.ts
```
