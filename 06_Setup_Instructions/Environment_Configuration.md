# Environment Configuration Guide — Civitas Lens (Team Nightreign)

Copy [`../01_Source_Code/Other_Files/.env.example`](../01_Source_Code/Other_Files/.env.example) to `.env` and replace placeholder values with your own credentials.

> **Security Rule:** Never commit `.env`, `.env.local`, or real secrets to Git. Server-only secrets must **never** use the `NEXT_PUBLIC_` prefix.

---

## 1. Database (Supabase PostgreSQL + pgvector)

| Variable | Required | Scope | Description |
|---|---|---|---|
| `DATABASE_URL` | Yes | Server | Transaction-mode connection pooler URL (Supabase port `6543`, `?pgbouncer=true`). |
| `DIRECT_URL` | Yes | Server | Direct PostgreSQL connection URL (port `5432`) used by Prisma migrations & scripts. |

---

## 2. Supabase Authentication & Demo Accounts

| Variable | Required | Scope | Description |
|---|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Yes | Client + Server | Supabase project URL (`https://<project-ref>.supabase.co`). |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Yes | Client + Server | Supabase publishable/anon API key. |
| `SUPABASE_SERVICE_ROLE_KEY` | Yes | **Server-only** | Privileged key for admin auth ops & seeding (`auth:seed`). Never expose publicly. |
| `ENABLE_PHONE_ONBOARDING` | No | Server | Enable/disable skippable phone verification onboarding (`true` / `false`). |
| `PHONE_VERIFICATION_MODE` | No | Server | `mock` (default) or `supabase` (Twilio Verify). |
| `PHONE_MOCK_OTP` | No | Server | OTP accepted when `PHONE_VERIFICATION_MODE=mock` (default `123456`). |
| `DEMO_CITIZEN_EMAIL` / `DEMO_CITIZEN_PASSWORD` | No | Server (Seed) | Credentials used by `npm run auth:seed` for the demo citizen account. |
| `DEMO_ADMIN_EMAIL` / `DEMO_ADMIN_PASSWORD` | No | Server (Seed) | Credentials used by `npm run auth:seed` for the demo admin/superadmin account. |
| `DEMO_OFFICER_EMAIL` / `DEMO_OFFICER_PASSWORD` | No | Server (Seed) | Optional demo field officer account credentials. |
| `NEXT_PUBLIC_SHOW_DEMO_HINT` | No | Client | Shows collapsible demo account hint on `/login` (`true` / `false`). |

---

## 3. Supabase S3 Storage (Evidence Photo Uploads)

| Variable | Required | Scope | Description |
|---|---|---|---|
| `SUPABASE_S3_ACCESS_KEY_ID` | No* | **Server-only** | Supabase Storage S3 Access Key ID (*required in production if `SUPABASE_S3_REQUIRED=true`). |
| `SUPABASE_S3_SECRET_ACCESS_KEY` | No* | **Server-only** | Supabase Storage S3 Secret Key. |
| `SUPABASE_S3_BUCKET` | No | Server | Target public bucket name (default `grievance-uploads`). |
| `SUPABASE_S3_REGION` | No | Server | Storage region (e.g., `ap-south-1`). |
| `SUPABASE_S3_ENDPOINT` | No | Server | S3 endpoint (`https://<project-ref>.storage.supabase.co/storage/v1/s3`). |
| `SUPABASE_S3_PUBLIC_BASE_URL` | No | Server | Optional override for public uploaded image URL base. |
| `SUPABASE_S3_REQUIRED` | No | Server | If `true`, uploads fail fast instead of falling back to local `public/uploads`. |

---

## 4. AI / LLM & Speech-to-Text Providers

| Variable | Required | Scope | Description |
|---|---|---|---|
| `LLM_PROVIDER` | No | Server | Primary provider: `gemini` (default) or `ollama`. |
| `LLM_FALLBACK_PROVIDER` | No | Server | Optional fallback provider (`gemini` or `ollama`). |
| `GEMINI_API_KEY` | Yes (for AI) | **Server-only** | Google AI Studio API key for extraction, briefs, and embeddings. |
| `GEMINI_MODEL` | No | Server | Gemini model name (e.g., `gemini-2.0-flash`). |
| `EMBEDDING_MODEL` | No | Server | Embedding model (default `gemini-embedding-001`). |
| `EMBEDDING_DIM` | No | Server | Vector dimension (default `768`). |
| `GROQ_API_KEY` | No | **Server-only** | Enables Groq Whisper multilingual voice transcription (STT). |
| `GROQ_STT_MODEL` | No | Server | STT model (default `whisper-large-v3-turbo`). |
| `OLLAMA_BASE_URL` | No | Server | Local Ollama endpoint (default `http://localhost:11434`). |
| `OLLAMA_MODEL` | No | Server | Local Ollama model (default `llama3.1`). |

---

## 5. Maps, Geocoding, Region & Policy Thresholds

| Variable | Required | Scope | Description |
|---|---|---|---|
| `TOMTOM_API_KEY` | No | **Server-only** | Used by `/api/traffic/incidents` and `/api/traffic/flow` proxy routes. |
| `NEXT_PUBLIC_TOMTOM_API_KEY` | No | Client | Domain-restricted browser key for TomTom live traffic flow raster tiles. |
| `NEXT_PUBLIC_WARD_BOUNDARIES_URL` | No | Client | Optional custom GeoJSON URL for ward boundaries. |
| `NOMINATIM_USER_AGENT` | No | Server | User-Agent header for OpenStreetMap Nominatim reverse geocoding. |
| `CITY_CODE` | No | Server | Tracking ID city code prefix (e.g., `CIV`, `NGP`). |
| `GEOCODE_DEFAULT_LAT` / `GEOCODE_DEFAULT_LNG` | No | Server | Default center coordinates for geocoding fallback. |
| `GEOCODE_SEARCH_SUFFIX` | No | Server | Region suffix appended to geocoding queries (e.g., `India`). |
| `NEXT_PUBLIC_DEFAULT_LAT` / `NEXT_PUBLIC_DEFAULT_LNG` | No | Client | Initial map center coordinates. |
| `DATA_DIR` / `*_CSV` | No | Server | Optional overrides for CSV dataset paths. |
| `POLICY_CONFIDENCE_THRESHOLD` | No | Server | Minimum confidence for auto-routing (default `0.85`). |
| `SLA_HIGH_RISK_THRESHOLD` | No | Server | Score threshold for high SLA breach risk (default `0.70`). |
| `CLUSTER_RADIUS_METERS` | No | Server | Geo-clustering radius in meters (default `150`). |
| `CLUSTER_TIME_WINDOW_DAYS` | No | Server | Temporal window for clustering (default `14`). |
| `CLUSTER_SEMANTIC_THRESHOLD` | No | Server | Cosine similarity threshold for clustering (default `0.87`). |

---

## 6. Observability (Langfuse v4 OpenTelemetry)

| Variable | Required | Scope | Description |
|---|---|---|---|
| `LANGFUSE_PUBLIC_KEY` | No | Server | Langfuse project public key (`pk-lf-...`). |
| `LANGFUSE_SECRET_KEY` | No | **Server-only** | Langfuse project secret key (`sk-lf-...`). |
| `LANGFUSE_BASE_URL` / `LANGFUSE_HOST` | No | Server | Langfuse endpoint (default `https://us.cloud.langfuse.com`). |
| `LANGFUSE_PROJECT_ID` | No | Server | Optional Langfuse project identifier. |
| `LANGFUSE_PUBLIC_TRACES` | No | Server | Mark traces public (`true` / `false`). |

---

## 7. Email Notifications (SMTP) & Citizen Telegram Bot

| Variable | Required | Scope | Description |
|---|---|---|---|
| `SMTP_HOST` / `SMTP_PORT` / `SMTP_SECURE` | No | Server | SMTP server settings (e.g., `smtp.gmail.com`, `465`, `true`). |
| `SMTP_USER` / `SMTP_PASS` | No | **Server-only** | SMTP account and 16-char Gmail App Password. |
| `SMTP_FROM` | No | Server | Sender display name and email address. |
| `NEXT_PUBLIC_APP_URL` | No | Client + Server | Base URL for tracking links inside notification emails. |
| `TELEGRAM_BOT_TOKEN` | No | **Server-only** | Bot token from `@BotFather` for the optional `@civitaslens_bot` citizen addon. |
| `TELEGRAM_WEBHOOK_SECRET` | No | **Server-only** | Optional secret token validating incoming Telegram webhook requests. |

---

## 8. Rust Core Microservice & ML Feature Flags

| Variable | Required | Scope | Description |
|---|---|---|---|
| `RUST_CORE_ENABLED` | No | Server | Enables calls to `civitas-rust-core` (`true` / `false`). |
| `RUST_CORE_URL` | No | Server | Internal URL (Docker: `http://rust-core:4100`). |
| `RUST_CORE_TIMEOUT_MS` | No | Server | HTTP timeout in ms (default `3000`). |
| `RUST_INTERNAL_SECRET` | Yes (if enabled) | **Server-only** | Shared internal auth secret between Next.js and `rust-core`. |
| `RUST_MEDIA_REQUIRED` | No | Server | Fail closed if the Rust EXIF-free image sanitizer is unreachable (`true` / `false`). |
| `ML_DETERMINISTIC_STATUS_ENABLED` | No | Server | Deterministic status rule helper flag. |
| `ML_DETERMINISTIC_CLUSTER_SUMMARY_ENABLED` | No | Server | Deterministic cluster summary helper flag. |
| `ML_FOLLOWUP_FSM_ENABLED` | No | Server | Finite-state follow-up prompt helper flag. |
| `ML_MEDIA_QUALITY_PRECHECK_ENABLED` | No | Server | Lightweight image quality precheck flag. |
| `ML_CATEGORY_MODE` | No | Server | `off` \| `shadow` \| `hybrid` (keep `shadow` until real labeled data exists). |
| `ML_SLA_MODE` | No | Server | `off` \| `shadow` \| `active`. |
