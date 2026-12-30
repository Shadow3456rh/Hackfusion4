> **[Note: While reporting an issue, Civitas Lens automatically inspects uploaded photos using a two-layer authenticity gate (metadata/EXIF/C2PA forensics + Vision AI) and rejects most AI-generated, stock/watermarked, and downloaded/screenshot images to ensure real-world verification and platform security. Please upload genuine on-site photos when testing or submitting reports.]**

# Civitas Lens — Team NIGHTREIGN

> **Where every voice shapes the city.**

**Civitas Lens** is a multilingual, voice-first civic grievance reporting and municipal operations platform built for **HackFusion 4**. Citizens report urban issues naturally by voice or text (via the **Next.js 15 web portal** or the **citizen-only Telegram bot `@civitaslens_bot`**) in any Indian language or code-mixed Hinglish. The platform preserves verbatim citizen emotion while generating calm, structured, deduplicated, SLA-scored action briefs for field officers, admins, and superadmins.

---

## Table of Contents

1. [Problem Statement](#problem-statement)
2. [Features](#features)
3. [Technologies Used](#technologies-used)
4. [Architecture](#architecture)
5. [Setup Instructions](#setup-instructions)
6. [Environment Variables](#environment-variables)
7. [Optional Addons](#optional-addons)
8. [Testing & Verification](#testing--verification)
9. [Security & Privacy](#security--privacy)
10. [Documentation & Submission Artifacts](#documentation--submission-artifacts)

---

## Problem Statement

Municipal grievance systems across Indian Urban Local Bodies face four recurring operational failures:

1. **Linguistic & Form Friction:** Over 70% of urban residents prefer regional languages or code-mixed speech, yet existing portals require formal English/Hindi typing alongside ward numbers, category codes, and multi-step forms.
2. **Duplicate Ticket Overload:** A single major pothole or burst water pipe generates dozens of disconnected reports across portals and chat apps, wasting field crew dispatch capacity.
3. **Policy Drift on Open Cases:** When municipal rules change (SLA windows, responsible departments, local taluka overrides, mandatory evidence fields), legacy portals cannot dynamically migrate open tickets while preserving original submission dates.
4. **Anonymity & Trust Gaps:** Citizens hesitate to report sensitive civic failures without guaranteed PII masking across officer, admin, and audit views.

---

## Features

### 1. Citizen Web Portal (`/`, `/report`, `/my-reports`, `/profile`)
- **Voice-First Multilingual Intake:** Supports 12+ Indian languages and code-mixed speech (Hindi, Marathi, Tamil, Telugu, Kannada, Malayalam, Bengali, Odia, Hinglish, etc.) via **Groq Whisper (`whisper-large-v3-turbo`)** STT and Web Speech API.
- **Two-Layer Image Authenticity & Anti-Spoofing Gate (`aiImageDetector.ts`):** Every uploaded photo passes through local metadata/EXIF/C2PA/PNG-chunk forensics followed by Vision AI verification, rejecting most AI-generated, stock/watermarked, and downloaded/screenshot images so field evidence stays authentic and secure.
- **Dual-Layer Brief Engine:** Stores verbatim citizen voice and emotional urgency alongside an objective, profanity-scrubbed authority brief, civic taxonomy, severity (`1–5`), and tracking ID (`CL-YYYY-CITY-NNNNN`).
- **Adaptive Follow-Up & Read-Aloud:** Prompts for targeted missing details before dispatch and offers browser audio playback verification.
- **`Keep Me Anonymous` Mode:** Opt-in checkbox in `/report` that masks citizen identity (name, email, phone, and profile details) across officers, admins, superadmins, notifications, and `AuditLog`.
- **Resilient Submission & Offline Drafts:** Idempotency keys, bounded AI timeouts, local unfinished-draft recovery, and Next.js post-commit async hooks prevent first-submit failures.
- **Closed-Loop Feedback:** Citizens track progress, respond to policy-triggered missing-info prompts, print A4 summaries, confirm resolved issues, or reopen/dispute them.

### 2. Field Officer Portal (`/officer`)
- **Unified Nordic Civic Dashboard Shell:** Matches the Admin Dashboard and Citizen Portal with a collapsible dark-slate sidebar (`#0F172A`), sticky top bar with live search and `Sync`, and a 4-segment interactive queue filter strip (`All`, `Active`, `Awaiting Review`, `Resolved`).
- **Table & Card Views:** Displays evidence thumbnails (with `+N` counts and full-size in-page lightbox), smart SLA/deadline urgency indicators (`Overdue`, `Due in Xh`, formatted dates), work-order and blocked-dependency tags, and sort options (`Due soonest`, `Highest priority`, `Newest first`).
- **Slide-Over Detail Drawer & Deep Links:** Opens cases from the queue, notifications, or `?ref=` email links in a right-hand drawer with hairline-divided sections, admin assignment notes, OpenStreetMap links, and citizen evidence previews.
- **Streamlined Field Actions:** Segmented action tabs (`Update Progress`, `Request Info`, `Submit Completion`), status pills, removable after-repair photo uploads, policy `evidence_mode` enforcement, and one-click GPS coordinate capture.
- **Strict Officer Scoping:** Officers only view and update grievances and work orders explicitly assigned to their account.

### 3. Authority Command Console (`/dashboard`)
- **4-Tier Role-Based Access Control:** `citizen`, `officer`, `admin`, and `superadmin` enforced server-side from Supabase `app_metadata.role`.
- **Interactive Incident Map:** Leaflet + React-Leaflet with OSM/Esri base styles, **India state & 30-city ward boundary GeoJSON** (rendered in a dedicated pane at `z-index: 350`), and clickable **TomTom Live Traffic** flow speeds & incidents even while ward boundaries are enabled.
- **Human Review & Supervisor SLA:** Sensitive or low-confidence cases never auto-close; admins inspect AI reasoning, override routing, manage work orders, review repair verifications, inspect recurrence insights, unlink cluster outliers, and trigger SLA escalation sweeps.

### 4. Citizen Telegram Bot (`@civitaslens_bot`)
- **Zero Database Schema Changes:** Citizen-only addon reusing existing tables, workflows, and APIs (officers/admins operate via web).
- **Supabase GoTrue Auth:** In-chat Login and Sign Up using direct GoTrue REST calls.
- **Structured Guided Flow:** Minimal crisp icon UX (`✓`, `✕`, `▸`), bold focused input prompts, dedicated photo upload section, inline field review/editing, **`Keep Me Anonymous`** toggle, live status tracking, and confirm-fixed/reopen actions.
- **Dual Runners:** Supports long polling (`scripts/telegram-poll.ts`) for local development and webhooks (`scripts/telegram-set-webhook.ts`) for production.

### 5. Dynamic Policy Engine (`V1–V4`) & Safe Rollback
- **Official CSV Bundle Support:** Imports departments, categories, taluka-level local rules, and dynamic schema fields (`policy_cases.csv` is strictly test-only and never imported).
- **Category-Specific Version Switching:** Switch or roll back individual categories (e.g., `C004` Water Supply) between `V1–V4` without altering unrelated categories.
- **Verified Live Progression:**

  | Version | Departments | Categories | Local Rules | Schema Field Links | Key Additions |
  |---|---:|---:|---:|---:|---|
  | `V1` (baseline) | 20 | 30 | 0 | 0 | Initial master catalog |
  | `V2` | 28 | 40 | 160 | 40 | Taluka overrides & dynamic fields |
  | `V3` | 28 | 50 | 200 | 100 | Adds `evidence_mode` |
  | `V4` | 28 | 60 | 240 | 121 | Adds `escalation_hours` |

- **Original Date SLA Math:** Deadlines always recalculate from the report's original `createdAt` submission timestamp — never the policy publish date.
- **Automatic Stale Prompt Cleanup:** Marks older `PENDING` `MissingInfoRequest` rows as `SUPERSEDED` on policy switch/import (359 stale rows cleaned across live data), plus UI deduplication by `fieldName`.
- **100% Revertable Backup:** Snapshot and one-command restore scripts live in `01_Source_Code/Frontend/scripts/` (backed up under `backups/`).

### 6. 5-Stage Agentic Pipeline & Geo-Semantic Clustering
Every grievance runs through a traced pipeline (`Intake → RAG → Policy Gate → Decision → Action`) instrumented with **Langfuse v4 OpenTelemetry**:
1. **Intake Agent:** Language detection, structured extraction, emotion & urgency scoring, profanity scrubbing.
2. **RAG Agent:** `pgvector` similarity retrieval (`768`-dim embeddings) over historical grievances.
3. **Policy Gate:** Enforces `POLICY_CONFIDENCE_THRESHOLD` (`0.85`), sensitive-category human review, identity-hiding rules, and active `V1–V4` master/local rules.
4. **Decision Agent:** SLA due date calculation, breach risk score (`SLA_HIGH_RISK_THRESHOLD` `0.70`), and escalation rank.
5. **Action Tools:** Idempotent PostgreSQL transaction, `AuditLog`, `StatusUpdate`, webhooks, masked email/in-app notifications, and **150m Haversine + 14-day temporal + `0.87` cosine semantic** clustering.

### 7. Rust Core + PyO3 CPU-Only ML Microservice (`port 4100`)
- Located in `01_Source_Code/Backend/` (`civitas-rust-core`), built with **Axum 0.8 + Tokio + PyO3**.
- Enforces internal secret authentication (`RUST_INTERNAL_SECRET`), EXIF-free image sanitization, permission checks, and rate limiting.
- Runs lightweight **NumPy / SciPy** CPU-only ML models in shadow mode (`ML_CATEGORY_MODE=shadow`, `ML_SLA_MODE=shadow`) with **zero PyTorch bloat and zero `pickle`/`joblib` deserialization**, protected by circuit-breaker fallbacks.

---

## Technologies Used

| Category | Technologies |
|---|---|
| **Frontend & Web API** | Next.js 15 (App Router), React 19, TypeScript 5.6, Tailwind CSS 3.4, Lucide Icons, Recharts |
| **Maps & Geospatial** | Leaflet 1.9, React-Leaflet 5, OpenStreetMap/Esri tiles, TomTom Traffic API, Nominatim, GeoJSON |
| **Performance & ML Service** | Rust 1.80+ (Axum 0.8, Tokio), PyO3, Python 3.11+, NumPy `>=1.26,<3.0`, SciPy `>=1.11,<2.0` |
| **Database, Auth & Storage** | Supabase (PostgreSQL 16 + `pgvector`, GoTrue Auth, S3 Storage), Prisma ORM 6 |
| **AI, Voice & Verification** | Google Gemini 2.x + `gemini-embedding-001`, Vision AI image authenticity check, Groq Whisper (`whisper-large-v3-turbo`), Ollama fallback, Langfuse v4 OTel |
| **Messaging & Deployment** | Telegram Bot API, Nodemailer (Gmail SMTP), Docker & Docker Compose, Netlify |

---

## Architecture

![Civitas Lens System Architecture](02_Documentation/Architecture_Diagram.png)

| Layer | Responsibility |
|---|---|
| **Layer 1 — Clients** | Citizen Web Portal (Next.js 15), Citizen Telegram Bot (`@civitaslens_bot`), Field Officer Portal (`/officer`), Admin/Superadmin Console (`/dashboard`) |
| **Layer 2 — App Core** | Verified Supabase Auth/RBAC middleware, Two-Layer Image Authenticity Gate, 5-stage Agentic Pipeline, Dynamic Policy Engine (`V1–V4`), PII Scrubbing & Audit Layer |
| **Layer 3 — Compute & Geo** | Rust Axum + PyO3 ML sidecar (`:4100`), TomTom Traffic proxy, Nominatim reverse geocoding, GeoJSON ward boundaries, Langfuse OTel |
| **Layer 4 — Data & Providers** | Supabase PostgreSQL 16 + `pgvector` (Prisma ORM), Supabase Auth & S3 Storage, Gemini / Groq Whisper / Ollama, Gmail SMTP |

### Repository Structure

```text
NIGHTREIGN/
├── 01_Source_Code/
│   ├── Frontend/               # Next.js 15 App Router app (UI + /api + Telegram bot + Prisma + 30 tests)
│   ├── Backend/                # Rust Axum + PyO3 CPU-only ML microservice (port 4100)
│   ├── Database/               # Supabase SQL configs + canonical Prisma schema, seed & migrations
│   └── Other_Files/            # .env.example, AGENTS.md, and official V2–V4 CSV policy bundles
├── 02_Documentation/
│   ├── README.md               # Project documentation summary
│   ├── Project_Overview.pdf    # Multi-page technical & executive overview PDF
│   ├── Architecture_Diagram.png# High-resolution 4-layer architecture diagram
│   └── supporting_docs/        # ML/Rust reports, auth notes, feature specs & pitch deck markdown
├── 03_Demo/
│   └── Screenshots/            # Product UI screenshots (citizen & admin views)
├── 04_Test_Cases/
│   ├── Test_Cases.pdf          # Catalog of all 30 automated test suites & manual QA checks
│   └── Sample_Test_Data/       # Baseline CSVs & sample V2 policy bundle
├── 05_Presentation/
│   └── Project_Presentation.pptx # 12-slide widescreen deck with real data & product screenshots
├── 06_Setup_Instructions/
│   ├── Installation_Guide.md   # Detailed Docker & local setup instructions
│   ├── Requirements.txt        # System runtimes, Python ML packages & key dependencies
│   └── Environment_Configuration.md # Complete environment variable reference
├── backups/                    # Policy backup snapshots (referenced by backup/restore scripts)
├── Dockerfile                  # Root multi-stage production Dockerfile
├── Dockerfile.dev              # Root development Dockerfile (hot reload + Prisma)
├── docker-compose.yml          # Production Compose stack (Postgres + Rust Core + Web App)
├── docker-compose.dev.yml      # Dev Compose stack (Rust Core + ML shadow + Web App)
├── .dockerignore
├── netlify.toml                # Netlify config (base = "01_Source_Code/Frontend")
└── README.md                   # This file
```

> **Note:** Next.js App Router requires UI pages (`src/app/**/page.tsx`), REST API routes (`src/app/api/**`), shared libraries (`src/lib/`), `prisma/`, and `package.json` to share a single project root (`01_Source_Code/Frontend/`) so `@/` path aliases, Prisma generation, and `npm run build` remain 100% functional.

---

## Setup Instructions

### Docker Compose (Recommended)

The entire stack is Dockerized. You only need **Docker Desktop** (or Docker Engine + Compose plugin) installed.

#### 1. Clone & Configure Environment
```bash
git clone https://github.com/Shadow3456rh/NIGHTREIGN.git
cd NIGHTREIGN
cp 01_Source_Code/Other_Files/.env.example .env
# Edit .env with your Supabase, Gemini, Groq, TomTom, etc. credentials (never commit .env)
```

#### 2. Run Development Stack (Hot Reload + Rust Core + ML Shadow Mode)
```bash
docker compose -f docker-compose.dev.yml up --build
```
- Web App: `http://localhost:3000`
- Rust Core health check (internal): `http://rust-core:4100/healthz`
- Optional local `pgvector/pgvector:pg16` database on port `5432`:
  ```bash
  docker compose -f docker-compose.dev.yml --profile local-db up --build
  ```

#### 3. Run Production Stack (Standalone Next.js + Local Postgres + Rust Core)
```bash
docker compose up --build
```
- Web App: `http://localhost:3000`
- PostgreSQL 16: `localhost:5432`
- Rust Core: internal `http://rust-core:4100`

#### 4. Useful Docker Commands
```bash
# View logs
docker compose -f docker-compose.dev.yml logs -f

# Run database seed & auth seed inside the running dev container
docker compose -f docker-compose.dev.yml exec -T civitas-lens npx prisma db push
docker compose -f docker-compose.dev.yml exec -T civitas-lens npm run db:seed
docker compose -f docker-compose.dev.yml exec -T civitas-lens npm run auth:seed

# Stop and remove containers
docker compose -f docker-compose.dev.yml down
docker compose down
```

### Local Setup (Without Docker)

```bash
cd 01_Source_Code/Frontend
cp ../Other_Files/.env.example .env.local
# Fill in required credentials in .env.local

npm ci
npx prisma generate
npx prisma db push
npm run db:seed      # Loads departments, categories, and historical grievances
npm run auth:seed    # Creates demo citizen, officer, and admin Supabase accounts
npm run dev          # Starts Next.js on http://localhost:3000
```

*(First-time Supabase setup: execute the SQL scripts in `01_Source_Code/Database/supabase/` inside the Supabase SQL Editor.)*

To run the Rust Core microservice locally:
```bash
cd 01_Source_Code/Backend
RUST_CORE_PORT=4100 RUST_INTERNAL_SECRET=dev-rust-internal-secret-change-in-prod cargo run --release
```

---

## Environment Variables

Copy [`01_Source_Code/Other_Files/.env.example`](01_Source_Code/Other_Files/.env.example) to `.env`. Never commit real credentials. Full documentation is in [`06_Setup_Instructions/Environment_Configuration.md`](06_Setup_Instructions/Environment_Configuration.md).

| Group | Variables | Required | Purpose |
|---|---|---|---|
| **Database** | `DATABASE_URL`, `DIRECT_URL` | Yes | Supabase pooler (`:6543`) and direct Postgres (`:5432`) URLs |
| **Supabase Auth** | `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` | Yes | Auth client/server keys (`SERVICE_ROLE_KEY` is **server-only**) |
| **Demo Accounts** | `DEMO_CITIZEN_*`, `DEMO_ADMIN_*`, `DEMO_OFFICER_*`, `NEXT_PUBLIC_SHOW_DEMO_HINT` | Optional | Used by `npm run auth:seed` and login hint |
| **S3 Storage** | `SUPABASE_S3_ACCESS_KEY_ID`, `SUPABASE_S3_SECRET_ACCESS_KEY`, `SUPABASE_S3_BUCKET`, `SUPABASE_S3_REGION`, `SUPABASE_S3_ENDPOINT`, `SUPABASE_S3_REQUIRED` | Optional | Evidence photo uploads to Supabase S3 |
| **AI & Voice** | `LLM_PROVIDER`, `LLM_FALLBACK_PROVIDER`, `GEMINI_API_KEY`, `GEMINI_MODEL`, `EMBEDDING_MODEL`, `EMBEDDING_DIM`, `GROQ_API_KEY`, `GROQ_STT_MODEL`, `OLLAMA_BASE_URL`, `OLLAMA_MODEL` | `GEMINI_API_KEY` (for AI) | Intake extraction, briefs, image authenticity check, embeddings, Whisper STT, Ollama fallback |
| **Maps & Traffic** | `TOMTOM_API_KEY`, `NEXT_PUBLIC_TOMTOM_API_KEY`, `NOMINATIM_USER_AGENT`, `CITY_CODE`, `NEXT_PUBLIC_DEFAULT_LAT`, `NEXT_PUBLIC_DEFAULT_LNG` | Optional | TomTom live traffic proxy/tiles, reverse geocoding, tracking prefix |
| **Thresholds** | `POLICY_CONFIDENCE_THRESHOLD`, `SLA_HIGH_RISK_THRESHOLD`, `CLUSTER_RADIUS_METERS`, `CLUSTER_TIME_WINDOW_DAYS`, `CLUSTER_SEMANTIC_THRESHOLD` | Optional | Defaults: `0.85`, `0.70`, `150`, `14`, `0.87` |
| **Observability** | `LANGFUSE_PUBLIC_KEY`, `LANGFUSE_SECRET_KEY`, `LANGFUSE_BASE_URL`, `LANGFUSE_PROJECT_ID` | Optional | Langfuse v4 OpenTelemetry pipeline traces |
| **Email (SMTP)** | `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`, `NEXT_PUBLIC_APP_URL` | Optional | Live citizen & officer email notifications |
| **Telegram Bot** | `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET` | Optional | Enables citizen-only `@civitaslens_bot` addon |
| **Rust Core & ML** | `RUST_CORE_ENABLED`, `RUST_CORE_URL`, `RUST_CORE_TIMEOUT_MS`, `RUST_INTERNAL_SECRET`, `RUST_MEDIA_REQUIRED`, `ML_CATEGORY_MODE`, `ML_SLA_MODE`, `ML_*` | If Rust enabled | Internal `:4100` microservice auth and ML shadow/rule flags |

---

## Optional Addons

### Citizen Telegram Bot (`@civitaslens_bot`)
```bash
# Long polling inside Docker dev container
docker compose -f docker-compose.dev.yml exec -T -e NODE_OPTIONS="--conditions=react-server" civitas-lens npx tsx scripts/telegram-poll.ts

# Webhook mode (production HTTPS URL)
NODE_OPTIONS="--conditions=react-server" npx tsx scripts/telegram-set-webhook.ts
```

### Official Policy Bundles (`V2`, `V3`, `V4`)
Stored in `01_Source_Code/Other_Files/HackFusion_Policy_Updates 2/`. Import through **Superadmin Dashboard → Policy & Configuration**. Never import `policy_cases.csv` (benchmark/test data only).

---

## Testing & Verification

30 automated test suites reside in `01_Source_Code/Frontend/tests/` covering Auth/RBAC, Policy Engine `V1–V4`, geo-semantic clustering, SLA breach prediction, Rust parity, ML shadow fallback, Supabase S3, SMTP, image authenticity, Telegram bot, and cross-feature integration.

```bash
# Validate Docker Compose files
docker compose -f docker-compose.yml config --quiet
docker compose -f docker-compose.dev.yml config --quiet

# TypeScript static check inside Docker
docker compose -f docker-compose.dev.yml exec -T civitas-lens npx tsc --noEmit

# Sample test runs (from 01_Source_Code/Frontend/)
npx tsx tests/geo-cluster.test.ts
npx tsx tests/policy-csv-bundle.test.ts
npx tsx tests/image-and-smtp.test.ts
NODE_OPTIONS="--conditions=react-server" npx tsx tests/telegram-bot.test.ts
```

See [`04_Test_Cases/Test_Cases.pdf`](04_Test_Cases/Test_Cases.pdf) for the complete catalog.

---

## Security & Privacy

- **Image Authenticity Verification:** Rejects most AI-generated, watermarked/stock, and downloaded/screenshot images using metadata/EXIF/C2PA forensics and Vision AI checks before accepting report evidence.
- **Single Source of Identity:** Every server route verifies identity using `supabase.auth.getUser()` — never `getSession()` or untrusted client cookies.
- **Role Authority:** RBAC roles originate strictly from Supabase `app_metadata.role`.
- **Full Anonymity Enforcement:** When `identityHidden` is active (citizen checkbox or category rule), citizen PII is masked across officer, admin, superadmin APIs, UI, notifications, and `AuditLog`.
- **Schema Isolation:** Prisma never modifies Supabase's `auth` schema; users are referenced by UUID only.
- **Zero Committed Secrets:** `.env`, `.env*.local`, and database backups are excluded by `.gitignore`.

---

## Documentation & Submission Artifacts

- **Project Overview PDF:** [`02_Documentation/Project_Overview.pdf`](02_Documentation/Project_Overview.pdf)
- **Architecture Diagram:** [`02_Documentation/Architecture_Diagram.png`](02_Documentation/Architecture_Diagram.png)
- **Demo Screenshots:** [`03_Demo/Screenshots/`](03_Demo/Screenshots/)
- **Test Cases Report:** [`04_Test_Cases/Test_Cases.pdf`](04_Test_Cases/Test_Cases.pdf)
- **Presentation Deck:** [`05_Presentation/Project_Presentation.pptx`](05_Presentation/Project_Presentation.pptx)
- **Setup & Env Guides:** [`06_Setup_Instructions/`](06_Setup_Instructions/)
