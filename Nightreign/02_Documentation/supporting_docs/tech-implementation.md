# Civitas Lens — Tech Stack & Technical Implementation

This document explains **what technologies Civitas Lens uses** and **how each part works under the hood** in plain, practical language.

---

## 1. Tech Stack Overview

| Layer | Technology | Purpose |
| :--- | :--- | :--- |
| **Framework & UI** | **Next.js 15 (App Router)**, **React 19**, **TypeScript** | Full-stack web app (pages + server API routes in one repo) |
| **Styling & Icons** | **Tailwind CSS 3.4**, **Manrope** (`next/font/google`), **Lucide React** | Responsive Nordic civic-tech theme & unified rounded iconography |
| **Database & Vector Search** | **PostgreSQL (Supabase)**, **pgvector**, **Prisma 6** | Relational data + 768-dim vector similarity search |
| **Authentication** | **Supabase Auth** (`@supabase/ssr`, `@supabase/supabase-js`) | Email/password, 8-digit OTP, Google OAuth, phone verification |
| **File Storage** | **Supabase S3 Storage** (`@aws-sdk/client-s3`) | Evidence photo uploads (with local `public/uploads` fallback) |
| **LLM & Vision AI** | **Google Gemini** (`@google/genai`, default `gemini-2.0-flash`) | Structured extraction, follow-ups, cluster summary, status Q&A, image verification |
| **Embeddings** | **Google Gemini** (`gemini-embedding-001`, `768` dims) | Vector RAG & semantic duplicate detection |
| **Speech-to-Text (STT)** | **Groq Whisper** (`whisper-large-v3-turbo`) + Web Speech fallback | Multilingual voice transcription with hallucination filtering |
| **Local AI Fallback** | **Ollama** (`llama3.1` + `nomic-embed-text`) | Optional offline/local fallback provider |
| **Maps & Geospatial** | **Leaflet 1.9.4**, **React Leaflet 5**, **Esri / OSM tiles**, **Nominatim** | Incident map, clustering, heatmap, geocoding, search |
| **Traffic Intelligence** | **TomTom Traffic API** (free tier) | Live flow raster tiles, incidents v5, road segment speed data |
| **Ward Boundaries** | **GeoJSON** (`datta07/INDIAN-SHAPEFILES` + `datameet/Municipal_Spatial_Data`) | All-India states + 30 major cities (Nagpur bundled locally) |
| **Charts** | **Recharts** | 7d / 30d / 90d Incident vs Report trend chart |
| **Notifications** | **Nodemailer** (Gmail SMTP) + DB Outbox | Real citizen emails + simulated WhatsApp/webhook logs |
| **Observability** | **Langfuse v4** (OpenTelemetry) | End-to-end traces, spans & LLM generation logging |
| **Validation** | **Zod** | Strict request/response & AI JSON schema validation |
| **Testing** | **tsx** test suites + **Playwright** | Unit, policy, auth matrix, clustering & UI verification |

---

## 2. Exact AI / ML Models Currently Used

Civitas Lens uses **hosted API models** (not local Python model weights inside the app):

| Task | Provider | Exact Default Model | Where It Lives |
| :--- | :--- | :--- | :--- |
| Text extraction, follow-ups, tone rewrite, cluster summary, Q&A | Google Gemini | `gemini-2.0-flash` (`GEMINI_MODEL`) | [`src/lib/ai/llm.ts`](src/lib/ai/llm.ts) |
| Evidence photo verification (vision) | Google Gemini | `gemini-2.0-flash` (`GEMINI_MODEL`) | [`src/lib/ai/image-analysis.ts`](src/lib/ai/image-analysis.ts) |
| Embeddings (RAG & semantic clustering) | Google Gemini | `gemini-embedding-001` (`768` dims) | [`src/lib/ai/llm.ts`](src/lib/ai/llm.ts) |
| Speech-to-text (multilingual voice) | Groq | `whisper-large-v3-turbo` (`GROQ_STT_MODEL`) | [`src/lib/voice/groqStt.ts`](src/lib/voice/groqStt.ts) |
| Optional local LLM fallback | Ollama | `llama3.1` (`OLLAMA_MODEL`) | [`src/lib/ai/llm.ts`](src/lib/ai/llm.ts) |
| Optional local embeddings fallback | Ollama | `nomic-embed-text` (`EMBEDDING_MODEL`) | [`src/lib/ai/llm.ts`](src/lib/ai/llm.ts) |

> **Important:** The **Priority Score**, **SLA Breach Risk Score**, **Haversine Distance**, and **Cosine Similarity Clustering** are **deterministic TypeScript formulas**, not trained ML models.

---

## 3. How the Core System Works

### A. 5-Stage Agentic Grievance Pipeline
Implemented in [`src/lib/agents/pipeline.ts`](src/lib/agents/pipeline.ts):
1. **Intake (`intake.ts`):** Calls Gemini/Ollama with dynamic DB categories to extract structured fields (`category_id`, `description` + Hindi/Marathi, `urgency`, `severity`, `confidence`, `missing_details[]`, `emotionTags`, `citizenVoiceSummary`) validated by Zod.
2. **RAG (`rag.ts`):** Embeds the complaint (`768` dims) and runs nearest-neighbor search in PostgreSQL `pgvector` against `HistoricalGrievance` rows to fetch top-k past resolutions (flagging historical sensitive auto-closed rows strictly as warnings).
3. **Policy Gate (`policy.ts`):** Pure TypeScript rules evaluated in order — unknown/low-confidence → `HUMAN_REVIEW`; `sensitive = true` → mandatory `HUMAN_REVIEW`; `identity_hiding = true` → enable PII masking; `auto_resolution_allowed + high confidence + RAG support` → `AUTO_RESOLVE` (still disputable).
4. **Decision (`decision.ts`):** Computes `slaDueAt`, initial `breachRiskScore` (`0–1`), and target status.
5. **Action (`action.ts` + `agents/tools/*`):** Runs inside a PostgreSQL transaction to persist `Report`, `CitizenIdentity`, `StatusUpdate`, `AuditLog`, assign `Department`, run 3-factor clustering into `Incident`, queue `Notification` + internal loopback `WebhookEvent`, and trigger `Escalation` if risk is high.

### B. Voice & Photo Processing
- **Voice (`useSpeechRecognition.ts` + `/api/transcribe`):** Captures audio with `MediaRecorder`, sends it to Groq Whisper (`whisper-large-v3-turbo`), filters silence/outro hallucinations (`no_speech_prob`, `avg_logprob`, regex list), normalizes Indian language codes, and falls back to browser Web Speech if needed.
- **Photos (`/api/upload` + `/api/grievances/[id]/analyze-images`):** Validates MIME type from file magic bytes, uploads to Supabase S3 (or local `public/uploads`), and passes up to 5 base64 images to Gemini Vision to verify whether the photo matches the complaint.

### C. Duplicate Clustering (3-Factor Agreement)
Implemented in [`src/lib/geo/cluster.ts`](src/lib/geo/cluster.ts):
Two reports merge into one `Incident` **only when all 3 conditions match** (configurable per category in `ClusterConfig`):
1. **Semantic similarity** (embedding cosine similarity ≥ threshold)
2. **Geographic proximity** (Haversine distance ≤ `radiusMeters`, default `150m`)
3. **Time window** (≤ `timeWindowDays`, default `14 days`)

### D. Predictive SLA & Priority Formulas
- **Priority Score (`src/lib/grievances/priority.ts`):**
  `(severity × 10) × urgency (1.0–2.2) × affected-population (1.0–2.0)` (report count is a tiebreaker only).
- **SLA Breach Risk (`src/lib/sla/predictor.ts`):**
  `0.45 × elapsedRatioVsSLA + 0.30 × historicalP90Pressure + 0.15 × deptBacklogPressure + 0.10 × reopenPenalty`.
- **Historical Benchmarks (`src/lib/sla/benchmarks.ts`):** Precomputes p50/p90 resolution days per category and taluka into `HistoricalSlaBenchmark`.

### E. Auth, Security & Privacy
- **Identity:** Supabase Auth verified server-side via `supabase.auth.getUser()` (never `getSession()` or unverified cookies).
- **Roles:** Read strictly from `app_metadata.role` (`"citizen"` | `"admin"`).
- **Route Protection:** Every data API calls `requireUser()` or `requireRole("admin")` first, plus server-side ownership checks so citizens only access their own reports.
- **Sensitive Non-Auto-Close Guard (`src/lib/grievances/status-transition.ts`):** Hard-blocks `AI_SYSTEM` from setting `RESOLVED` or `CLOSED` on any `sensitive = true` category (`HTTP 403`).
- **PII Masking (`src/lib/privacy/identity.ts`):** Contact details live in `CitizenIdentity`. When `identityHidden` is true, names, phones, and emails are scrubbed from officer responses, free text, cluster summaries, logs, webhooks, and notifications.
- **Database Safety:** Prisma manages 14 `public` models (`Profile`, `Report`, `Incident`, `StatusUpdate`, `Department`, `Category`, `HistoricalGrievance`, `CitizenIdentity`, `AuditLog`, `Notification`, `WebhookEvent`, `Escalation`, `HistoricalSlaBenchmark`, `ClusterConfig`) and never modifies Supabase's `auth` schema.

### F. Enhanced Incident Map, Traffic & India Boundaries
- **Modular Map Components (`src/components/dashboard/map/`):**
  - `MapStyleSwitcher.tsx` — Standard (OSM), Minimal (Esri Light Gray), Dark (Esri Dark Gray), Satellite (Esri World Imagery) — all keyless.
  - `MapLayersPanel.tsx` — Independent toggles + refresh controls + status notices.
  - `HeatmapLayer.tsx` — Canvas radial Gaussian splats weighted by severity in Leaflet's `overlayPane`.
  - `MapControlsBar.tsx` — Debounced Nominatim search, Zoom, Reset, Geolocation, Fullscreen.
  - `MapDynamicLegend.tsx` — Adapts dynamically to enabled layers.
  - `MapController.tsx` — Debounced bounds emitter (`500ms`) + road click handler.
  - `TrafficFlowCard.tsx` — Floating road speed & delay panel.
  - `WardBoundariesLayer.tsx` — Viewport-aware boundary loader (`zoom < 10`: India states; `zoom ≥ 10`: lazy-loaded wards for 30 major cities, Nagpur local).
  - `MapHoverAnchor.tsx` — Projects hovered marker coords into pixels for rich side-by-side preview cards with evidence images.
- **Server Proxy Routes:**
  - `/api/traffic/incidents` (`requireRole("admin")`) — TomTom Incidents v5 with 120s TTL cache, in-flight dedup, and spherical area clamp (`≤ 9,000 km²`, keeping safely under TomTom's `10,000 km²` limit).
  - `/api/traffic/flow` (`requireRole("admin")`) — TomTom Flow Segment Data API with 60s TTL cache.
  - `/api/boundaries` (`requireRole("admin")`) — Allowlisted GeoJSON proxy (zero SSRF) with 24h in-memory + browser caching.

### G. Observability & Notifications
- **Langfuse v4 (`src/lib/observability/langfuse.ts`):** One root trace per grievance with child spans and LLM generation logs; gracefully no-ops when keys are missing.
- **Live Email (`src/lib/notifications/smtp.ts`, `citizenEmail.ts`):** Optional Gmail SMTP dispatch alongside simulated database outbox records.

---

## 4. API Surface Summary

All routes under `src/app/api/` use Next.js App Router:
- **Intake & AI:** `/api/report`, `/api/extract`, `/api/followup`, `/api/transcribe`, `/api/upload`, `/api/geocode`, `/api/status`
- **Grievance Actions:** `/api/grievances/[id]/confirm`, `/dispute`, `/reply`, `/override`, `/evidence`, `/analyze-images`
- **Clusters & Incidents:** `/api/clusters`, `/api/clusters/config`, `/api/incidents/[id]`, `/escalate`, `/unlink`
- **Officer & SLA:** `/api/officer/queue`, `/api/officer/review`, `/api/sla/bottlenecks`, `/api/cron/sla`, `/api/outbox`
- **Map Intelligence:** `/api/traffic/incidents`, `/api/traffic/flow`, `/api/boundaries`
- **Auth & Profile:** `/api/profile`, `/api/onboarding/phone/{send,verify,skip,status}`, `/api/public/reports`
- **Mock Catalog & Receiver:** `/api/mock/{categories,departments,history/search,catalog/invalidate,grievances,grievances/[id],webhook/[mock_webhook_id]}`

---

## 5. Rust Migration Assessment (Quick Reference)

- **Biggest bottlenecks right now:** External API latency (Gemini, Groq Whisper, TomTom, Nominatim, Supabase DB) — **not** Node.js CPU.
- **Migration risks:** Losing Prisma + `pgvector` ergonomics, duplicating Zod DTOs across TS and Rust, rebuilding `@supabase/ssr` cookie verification & middleware, hand-writing HTTP clients for Gemini/Langfuse, slower iteration speed, and risking subtle regressions in security/privacy/status-transition guards.
- **PyO3 necessity:** **Not needed right now.** Because every AI/ML model runs over HTTP APIs (Gemini, Groq, Ollama), Rust can call them directly with `reqwest` + `serde`. Only introduce PyO3 if you later run local Python-only ML weights (PyTorch/scikit-learn/spaCy), which adds GIL contention, heavier container images, and complex FFI debugging.
- **Practical recommendation:** Keep Next.js + TypeScript for the main app; only extract a small Rust microservice if a specific CPU-heavy task (e.g., high-volume spatial indexing, batch audio/image processing, or massive concurrent ingestion) ever becomes a proven bottleneck.
