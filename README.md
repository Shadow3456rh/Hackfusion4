> **[Note: While reporting an issue, Civitas Lens automatically inspects uploaded photos using a two-layer authenticity gate (metadata/EXIF/C2PA forensics + Vision AI) and rejects most AI-generated, stock/watermarked, and downloaded/screenshot images to ensure real-world verification and platform security. Please upload genuine on-site photos when testing or submitting reports.]**

# Civitas Lens — Team NIGHTREIGN

> **Where every voice shapes the city.**

**Civitas Lens** is a multilingual, voice-first civic grievance reporting and municipal operations platform built for **HackFusion 4**. Citizens report urban issues naturally by voice or text (via the **Next.js 15 web portal** or the **citizen-only Telegram bot `@civitaslens_bot`**) in any Indian language or code-mixed Hinglish. The platform preserves verbatim citizen emotion while generating calm, structured, deduplicated, SLA-scored action briefs for field officers, admins, and superadmins — backed by a **Rust Axum + PyO3 CPU-only ML sidecar**, a **dynamic `V1–V4` policy engine**, **DAG work-order orchestration**, **anti-spoofing image verification**, and **full Supabase Auth/RBAC**.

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
4. **Anonymity, Spoofing & Trust Gaps:** Citizens hesitate to report sensitive civic failures without guaranteed PII masking, while fake/AI-generated uploads and unverified closures erode public trust.

---

## Features

### 1. Citizen Web Portal (`/`, `/report`, `/my-reports`, `/profile`, `/onboarding/phone`, `/auth/reset-password`)
- **Voice-First Multilingual Intake:** Supports 12+ Indian languages and code-mixed speech (Hindi, Marathi, Tamil, Telugu, Kannada, Malayalam, Bengali, Odia, Hinglish, etc.) via **Groq Whisper (`whisper-large-v3-turbo`)** STT (`/api/transcribe`) and Web Speech API.
- **Dual-Layer Brief Engine:** Preserves verbatim citizen voice and emotional urgency alongside an objective, profanity-scrubbed authority brief, civic taxonomy, severity (`1–5`), and tracking ID (`CL-YYYY-CITY-NNNNN`).
- **Adaptive Follow-Up & Read-Aloud:** Prompts for targeted missing details (`/api/followup`) before dispatch and offers browser audio playback verification.
- **Phone OTP Onboarding & Account Security:** Guided phone verification flow (`/onboarding/phone`, `/api/onboarding/phone/{send,verify,skip,status}`) and secure password reset (`/auth/reset-password`).
- **`Keep Me Anonymous` Mode:** Opt-in checkbox in `/report` that masks citizen identity (name, email, phone, and profile details) across officers, admins, superadmins, notifications, and `AuditLog`.
- **Closed-Loop Tracking & Public Feed:** Citizens track progress on `/my-reports`, respond to policy-triggered missing-info prompts, reply to officer clarification requests (`/api/grievances/[id]/reply`), print A4 official summaries, confirm resolved issues (`/api/grievances/[id]/confirm`), or dispute/reopen them (`/api/grievances/[id]/dispute`). Includes a sanitized public reports feed (`/api/public/reports`).

### 2. Two-Layer Image Authenticity & Field Repair Anti-Spoofing
- **Citizen Upload Authenticity Gate (`src/lib/storage/aiImageDetector.ts`):**
  - *Layer 1 (Local Forensics):* Scans PNG `tEXt`, `zTXt`, `iTXt`, `eXIf`, `caBX`, and `c2pa` chunks (with zip-bomb bounds), EXIF/XMP/C2PA markers, camera/GPS presence, and typical AI canvas dimensions.
  - *Layer 2 (Vision AI Classification):* Classifies images as `REAL_PHOTO`, `AI_GENERATED`, `STOCK_OR_WATERMARKED`, `SCREENSHOT_OR_MEME`, or `UNCERTAIN` to reject most AI-generated, watermarked/stock, and downloaded/screenshot uploads.
- **AI Evidence-to-Complaint Matching (`/api/grievances/[id]/analyze-images`):** Evaluates uploaded photos against the complaint description, returning per-image findings, visible objects, confidence scores, and mismatch notes.
- **Field Repair Anti-Spoofing (`/api/repair-verifications`, Rust `POST /v1/media/verify-repair`):** Exact SHA-256 reuse detection, 64-bit perceptual hash (`pHash`) + 5-region cropped reuse detection, Haversine GPS consistency (`> 300m` flagged as `LOCATION_MISMATCH`), blur/blank quality checks, missing EXIF treated strictly as uncertainty (never auto-fraud), interactive before/after comparison slider (`RepairVerificationSection.tsx`), and Rust-enforced anti-self-approval (`403`).

### 3. Offline-First Drafts & Silent Citizen Handling
- **Account-Isolated Offline Storage (`src/lib/offline/draft-store.ts`):** IndexedDB (`civitas_lens_offline_v1`) auto-saves unfinished report drafts per user with **Resume Draft**, live offline indicator, pending submission queue with auto/manual retry, and `AUTH_EXPIRED` recovery.
- **Idempotent Submission:** Database-enforced unique `Report.idempotencyKey` prevents duplicate grievances during network retries.
- **Silent-Citizen Reminders & Safety Guard (`/api/reminders/run`):** Automated 24h/72h reminders (`CitizenReminder`) that auto-cancel when a citizen replies or submits missing info. Urgent silent cases (`severity >= 4 || safetyRisk`) route to Human Review after 48h — **never auto-closed due to citizen silence**.

### 4. Field Officer Portal (`/officer`)
- **Unified Nordic Civic Dashboard Shell:** Collapsible dark-slate sidebar (`#0F172A`), sticky top bar with live search and `Sync`, and a 4-segment interactive queue filter strip (`All`, `Active`, `Awaiting Review`, `Resolved`).
- **Table & Card Views:** Displays evidence thumbnails (with `+N` counts and full-size in-page lightbox), smart SLA/deadline urgency indicators (`Overdue`, `Due in Xh`, formatted dates), work-order and blocked-dependency tags, and sorting (`Due soonest`, `Highest priority`, `Newest first`).
- **Slide-Over Detail Drawer & Deep Links:** Opens cases from the queue, notifications, or `?ref=` email links in a right-hand drawer with hairline-divided sections, admin assignment notes, OpenStreetMap links, and citizen evidence previews.
- **Streamlined Field Actions:** Segmented action tabs (`Update Progress`, `Request Info`, `Submit Completion`), status pills, removable after-repair photo uploads, policy `evidence_mode` enforcement, and one-click GPS coordinate capture.
- **Strict Officer Scoping:** Officers can only view and update grievances and work orders explicitly assigned to their account (`/api/officer/assigned`).

### 5. Authority Command Console (`/dashboard`) & 4-Tier RBAC
- **Server-Verified 4-Tier RBAC:** `citizen`, `officer`, `admin`, and `super_admin` (legacy `superadmin` normalized) resolved strictly from `supabase.auth.getUser()` → `app_metadata.role` and double-checked via Rust `POST /v1/authz/check`. Deactivated accounts fail closed with `403`.
- **Real-Time Live Updates (SSE):** Streams operational changes over `/api/overview/stream` and `/api/overview/version` without manual polling.
- **Operational Workflows:** Full grievance registry with backend `Rejected` filter, Human Review queue, Supervisor SLA console (superadmin-only), assignment/revocation (`/api/admin/assign`), repair verification review, and System Activity/Outbox panel (`/api/outbox`) with sanitized **Security Events** view.
- **Admin & Officer Account Management (`/api/admin/accounts`):** Superadmins can invite staff via Supabase Auth, activate/deactivate accounts, and trigger secure password resets. Last active `super_admin` cannot be deactivated or demoted, and users cannot change their own role.
- **Local Demo Support (`/api/demo`):** Superadmin-only isolated demo fixture seeder and reset (`isDemoFixture=true`) for live walkthroughs.

### 6. Interactive Geospatial Incident Map & Live Traffic
- **Multi-Layer Leaflet Map:** OSM/Esri base style switcher, dynamic legend, layers panel, and heatmap layer.
- **India State & 30-City Ward Boundaries (`/api/boundaries`):** GeoJSON boundaries rendered in a dedicated pane at `z-index: 350`.
- **TomTom Live Traffic Proxy (`/api/traffic/flow`, `/api/traffic/incidents`):** Clickable live traffic flow speeds and road incident overlays that remain interactive even while ward boundaries are enabled.
- **Reverse Geocoding & Cluster Controls:** Nominatim reverse geocoding (`/api/geocode`), visual cluster rings/counts, and outlier unlinking (`/api/incidents/[id]/unlink`).

### 7. Citizen Telegram Bot (`@civitaslens_bot`)
- **Zero Database Schema Changes:** Citizen-only addon reusing existing tables, workflows, and APIs (`/api/telegram/webhook`).
- **Supabase GoTrue Auth:** In-chat Login and Sign Up using direct GoTrue REST calls.
- **Guided Intake & Status UX:** Crisp icon navigation (`✓`, `✕`, `▸`), bold focused prompts, photo upload step, inline field review/editing, **`Keep Me Anonymous`** toggle, live tracking, and confirm-fixed/reopen actions.
- **Dual Runners:** Long polling (`scripts/telegram-poll.ts`) for local development and webhooks (`scripts/telegram-set-webhook.ts`) for production.

### 8. Dynamic Policy Engine (`V1–V4`) & Safe Rollback
- **Official CSV Bundle Support (`/api/policies/import-csv`):** Imports departments, categories, taluka-level local rules, and dynamic schema fields (`policy_cases.csv` is strictly test-only and never imported).
- **Category-Specific Version Switching & Dry-Run Validation:** Validate changes (`/api/policies/validate`), publish atomic migrations (`/api/policies/publish`), switch individual categories between `V1–V4`, and view full audit trails (`/api/policies/audit`, `/api/policies/versions`).
- **Dynamic Form Schema Fields:** Supports `text`, `number`, `date`, `dropdown`, `location`, and `boolean` fields served via `/api/policies/schema`.
- **Verified Live Progression:**

  | Version | Departments | Categories | Local Rules | Schema Field Links | Key Additions |
  |---|---:|---:|---:|---:|---|
  | `V1` (baseline) | 20 | 30 | 0 | 0 | Initial master catalog |
  | `V2` | 28 | 40 | 160 | 40 | Taluka overrides & dynamic fields |
  | `V3` | 28 | 50 | 200 | 100 | Adds `evidence_mode` |
  | `V4` | 28 | 60 | 240 | 121 | Adds `escalation_hours` |

- **Original-Date SLA Math & Hygiene:** Deadlines always recalculate from the report's original `createdAt` timestamp (never the publish date). Automatically marks stale `PENDING` `MissingInfoRequest` rows as `SUPERSEDED` (359 cleaned in live data), revokes stale `ReportAssignment`s on department reassignment, and supports immutable rollback (`/api/policies/rollback`) plus snapshot/restore scripts in `01_Source_Code/Frontend/scripts/`.

### 9. 5-Stage Agentic Pipeline & Geo-Semantic Clustering
Every grievance runs through a traced pipeline (`Intake → RAG → Policy Gate → Decision → Action`) instrumented with **Langfuse v4 OpenTelemetry**:
- **Intake Agent:** Language detection, structured extraction, emotion/urgency scoring, and profanity scrubbing.
- **RAG Agent:** `pgvector` similarity retrieval (`768`-dim `gemini-embedding-001` embeddings) over historical grievances.
- **Policy Gate:** Enforces `POLICY_CONFIDENCE_THRESHOLD` (`0.85`), sensitive-category human review, anonymity rules, and active `V1–V4` master/local rules.
- **Decision Agent:** SLA due date calculation, breach risk scoring (`SLA_HIGH_RISK_THRESHOLD` `0.70`), and escalation rank.
- **Action Tools & Clustering:** Idempotent PostgreSQL transaction, `AuditLog`, `StatusUpdate`, webhooks, masked email/in-app notifications, and **150m Haversine + 14-day temporal + `0.87` cosine semantic** clustering with configurable thresholds (`/api/clusters/config`).

### 10. Department Work-Order DAG & Hand-Off Loop Prevention
- **Parallel Multi-Department Work Orders (`/api/work-orders`):** Break complex civic failures into required or optional departmental tasks with explicit dependencies (`WorkOrder`, `WorkOrderDependency`).
- **Cycle Detection & Auto-Unlocking (Rust `POST /v1/workflow/dag-evaluate`):** Uses Kahn's algorithm to reject dependency cycles, blocks premature starts, automatically transitions `BLOCKED → READY` when prerequisites finish, and blocks parent grievance closure (`409`) while required tasks remain incomplete.
- **Hand-Off Ping-Pong Prevention (`/api/work-orders/[id]/transfer`, Rust `POST /v1/workflow/loop-detect`):** Detects zero-progress ping-pong or cyclic department transfers (`DepartmentTransfer`), halts loops, and escalates directly to a senior officer.

### 11. Reopening, 4-Level Escalation Ladder & Simulated Clock
- **4-Level Escalation Ladder:** `1 Duty Officer → 2 Supervisor → 3 Senior Officer → 4 Human Intervention Required` with exactly-once triggers (`EscalationEvent.triggerKey`) on citizen dispute and missed SLA deadlines (`/api/cron/sla`, `/api/incidents/[id]/escalate`).
- **Reliability Guards:** Stale-deadline protection, infinite-escalation cap, prior deadline preservation, and immediate old-officer assignment revocation on escalation.
- **OS-Safe Simulated Clock (`/api/clock`, Rust `/v1/clock/*`):** Superadmin-only `SimulatedClockControls` (`+1h`, `+24h`, custom jump, `Jump Next Deadline`, `Reset`) inside `SupervisorPanel` for deterministic SLA testing.

### 12. Recurring Hotspots & Preventive Root-Cause Intelligence
- **Recurrence Engine (`/api/intelligence/recurrence`, `RecurrenceInsightsPanel`):** Separates ongoing duplicate reports inside a single cluster from independent recurring post-repair failures and detects cross-category infrastructure correlations.
- **Grounded Actionability (`/api/admin/inspections`):** Cites real database report IDs only (never fabricated), surfaces explicit uncertainty notes, and converts approved recommendations into linked preventive `WorkOrder`s (`RecurrencePattern`, `PreventiveInspection`).

### 13. Adversarial Input & Prompt Injection Defense
- **Dual Rust/TS Security Guard (Rust `POST /v1/security/analyze`, `src/lib/security/prompt-guard.ts`):** Detects English and Hinglish prompt injection, privilege escalation, delimiter breakout, SQL-like payloads, and PII exfiltration attempts.
- **Preserves Civic Intent:** Strips adversarial segments while keeping genuine complaint content intact, fences untrusted citizen/RAG inputs inside prompts, scrubs PII from logs and Langfuse traces, blocks unauthorized AI-proposed actions server-side, and logs sanitized `SecurityEvent`s (`/api/security/events`).

### 14. Rust Core + PyO3 CPU-Only ML Microservice (`port 4100`)
- **High-Performance Internal Sidecar (`01_Source_Code/Backend/`, `civitas-rust-core`):** Built with **Axum 0.8 + Tokio + PyO3** covering `authz`, `security`, `workflow`, `media`, `clock`, `geo`, `boundaries`, `intake_rules`, `priority`, `privacy`, `ratelimit`, `sla`, `status`, and `math`.
- **Internal Hardening:** Constant-time internal secret auth (`RUST_INTERNAL_SECRET`), EXIF-free image sanitization, rate limiting, and circuit-breaker fallbacks.
- **Lightweight CPU-Only ML (`py_ml/`):** Runs NumPy/SciPy models in shadow mode (`ML_CATEGORY_MODE=shadow`, `ML_SLA_MODE=shadow`) with **zero PyTorch bloat and zero `pickle`/`joblib` deserialization**.

---

## Technologies Used

| Category | Technologies |
|---|---|
| **Frontend & Web API** | Next.js 15 (App Router), React 19, TypeScript 5.6, Tailwind CSS 3.4, Lucide Icons, Recharts, Zod |
| **Maps & Geospatial** | Leaflet 1.9, React-Leaflet 5, OpenStreetMap/Esri tiles, TomTom Traffic API, Nominatim, GeoJSON |
| **Performance & ML Service** | Rust 1.80+ (Axum 0.8, Tokio, `tower-http`, `dashmap`, `rayon`, `image`, `aho-corasick`), PyO3 0.24, Python 3.11+, NumPy `>=1.26,<3.0`, SciPy `>=1.11,<2.0` |
| **Database, Auth & Storage** | Supabase (PostgreSQL 16 + `pgvector`, GoTrue Auth, S3 Storage), Prisma ORM 6, IndexedDB (offline drafts) |
| **AI, Voice & Verification** | Google Gemini 2.x + `gemini-embedding-001`, Vision AI image authenticity gate, Groq Whisper (`whisper-large-v3-turbo`), Ollama fallback, Langfuse v4 OTel |
| **Messaging & Deployment** | Telegram Bot API, Nodemailer (Gmail SMTP), Docker & Docker Compose, Netlify |

---

## Architecture

### Full System Architecture Diagram

```mermaid
flowchart TB
  subgraph CLIENTS["1. Clients and Channels"]
    CITIZEN["Citizen Web Portal (/ , /report , /my-reports , /profile)"]
    IDB["Offline Draft Store (IndexedDB civitas_lens_offline_v1)"]
    TGUSER["Citizen Telegram App (@civitaslens_bot)"]
    OFFICER["Field Officer Portal (/officer)"]
    ADMIN["Admin and Superadmin Console (/dashboard)"]
  end

  subgraph NEXT["2. Next.js 15 App Core (:3000)"]
    MW["Auth and RBAC Middleware (supabase.auth.getUser + app_metadata.role)"]
    IMG_GATE["2-Layer Image Authenticity Gate (EXIF/C2PA/PNG + Vision AI)"]
    PROMPT_GUARD["Prompt Injection Guard (prompt-guard.ts + PII Scrubber)"]
    PIPE["5-Stage Agentic Pipeline (Intake -> RAG -> Policy -> Decision -> Action)"]
    POLICY["Dynamic Policy Engine (V1-V4 CSV, SLA from createdAt, Rollback)"]
    WF["Work-Order DAG, Transfers, Reminders and Escalation Ladder"]
    RECURRENCE["Recurrence Intelligence and Geo-Semantic Clustering (150m / 14d / 0.87)"]
    SSE["Live Overview SSE Bus (/api/overview/stream)"]
    API["REST API Layer (67 Route Handlers + Telegram Webhook + Cron SLA)"]
  end

  subgraph RUST["3. Rust Core + PyO3 ML Sidecar (:4100)"]
    RAUTH["Internal Auth and Rate Limit (RUST_INTERNAL_SECRET + /v1/authz/check)"]
    RSEC["Security Analyzer (/v1/security/analyze)"]
    RWF["DAG and Loop Engine (/v1/workflow/dag-evaluate , loop-detect)"]
    RMEDIA["Repair Anti-Spoof (/v1/media/verify-repair SHA-256 + pHash + GPS)"]
    RCLOCK["Simulated Clock (/v1/clock/now , advance , reset)"]
    RGEO["Geo, Boundaries, Priority, SLA, Privacy and Status Modules"]
    PYML["PyO3 CPU-Only ML Shadow Worker (NumPy + SciPy Category and SLA)"]
  end

  subgraph EXT["4. External AI, Geo, Messaging and Observability"]
    GEMINI["Google Gemini 2.x + Vision AI + gemini-embedding-001"]
    GROQ["Groq Whisper STT (whisper-large-v3-turbo)"]
    OLLAMA["Ollama Local LLM Fallback"]
    TOMTOM["TomTom Live Traffic API + Tiles"]
    OSM["OSM / Esri Tiles + Nominatim Geocoding"]
    LANGFUSE["Langfuse v4 OpenTelemetry Traces"]
    SMTP["Gmail SMTP (Nodemailer)"]
    TGAPI["Telegram Bot API"]
  end

  subgraph DATA["5. Data, Auth and Storage Layer"]
    PG["Supabase PostgreSQL 16 + pgvector (Prisma ORM 6)"]
    AUTH["Supabase GoTrue Auth (UUID + app_metadata.role)"]
    S3["Supabase S3 Storage (Evidence and Repair Photos)"]
  end

  CITIZEN <--> IDB
  CITIZEN -->|"HTTPS"| MW
  OFFICER -->|"HTTPS"| MW
  ADMIN -->|"HTTPS / SSE"| MW
  TGUSER <--> TGAPI
  TGAPI <-->|"Webhook / Polling"| API

  MW --> API
  MW --> SSE
  API --> IMG_GATE
  API --> PROMPT_GUARD
  API --> PIPE
  API --> POLICY
  API --> WF
  API --> RECURRENCE

  IMG_GATE --> GEMINI
  PIPE --> GEMINI
  PIPE --> GROQ
  PIPE -.->|"Fallback"| OLLAMA
  PIPE --> LANGFUSE
  API --> TOMTOM
  API --> OSM
  API --> SMTP

  API -->|"x-internal-secret"| RAUTH
  PROMPT_GUARD --> RSEC
  WF --> RWF
  WF --> RCLOCK
  API --> RMEDIA
  RECURRENCE --> RGEO
  RAUTH --> PYML

  MW -->|"Verify JWT"| AUTH
  API -->|"Prisma Pooler/Direct"| PG
  PIPE -->|"768-dim Vector RAG"| PG
  API -->|"Upload / Read"| S3
  SSE -->|"Push Updates"| ADMIN
```

### 5-Stage Agentic Pipeline Flow

```mermaid
flowchart LR
  IN["1. Intake Agent (Whisper STT + Extract + Scrub)"]
  RAG["2. RAG Agent (pgvector 768-dim History)"]
  POL["3. Policy Gate (Confidence 0.85 + V1-V4 Rules)"]
  DEC["4. Decision Agent (SLA + Breach Risk 0.70 + Rank)"]
  ACT["5. Action Tools (DB Tx + Cluster + Audit + Notify)"]
  IN --> RAG --> POL --> DEC --> ACT
```

### Layer Summary

| Layer | Responsibility |
|---|---|
| **1. Clients & Channels** | Citizen Web Portal (with IndexedDB offline drafts), Telegram Bot (`@civitaslens_bot`), Field Officer Portal (`/officer`), Admin/Superadmin Console (`/dashboard`) |
| **2. Next.js 15 App Core** | Verified Supabase Auth/RBAC middleware, 2-Layer Image Authenticity Gate, Prompt Injection Guard, 5-Stage Agentic Pipeline, Policy Engine (`V1–V4`), Work-Order DAG, Escalation Ladder, Recurrence Engine, SSE Bus |
| **3. Rust Core + PyO3 ML (`:4100`)** | Internal Axum 0.8 + Tokio sidecar (`authz`, `security`, `workflow`, `media`, `clock`, `geo`, `boundaries`, `privacy`, `sla`, `ratelimit`) + NumPy/SciPy shadow ML |
| **4. External Services** | Gemini 2.x / Vision AI / Embeddings, Groq Whisper STT, Ollama fallback, TomTom Live Traffic, OSM/Esri + Nominatim, Langfuse v4 OTel, Gmail SMTP, Telegram Bot API |
| **5. Data, Auth & Storage** | Supabase PostgreSQL 16 + `pgvector` (Prisma ORM 6), Supabase GoTrue Auth, Supabase S3 Storage |

### Architecture & Design Diagrams

#### 1. Full System Architecture

![NIGHTREIGN — Full System Architecture](02_Documentation/diagrams/NIGHTREIGN_Full_System_Architecture.png)

#### 2. Pipeline Flow

![NIGHTREIGN — Pipeline Flow](02_Documentation/diagrams/NIGHTREIGN_Pipeline_Flow.png)

#### 3. High-Level Design (HLD)

![NIGHTREIGN — High-Level Design](02_Documentation/diagrams/NIGHTREIGN_High_Level_Design.png)

#### 4. Low-Level Design (LLD)

![NIGHTREIGN — Low-Level Design](02_Documentation/diagrams/NIGHTREIGN_Low_Level_Design.png)

### Repository Structure

```text
NIGHTREIGN/
├── 01_Source_Code/
│   ├── Frontend/               # Next.js 15 App Router app (9 pages + 67 API routes + Telegram bot + Prisma + 30 tests)
│   ├── Backend/                # Rust Axum + PyO3 CPU-only ML microservice (port 4100)
│   ├── Database/               # Supabase SQL configs + canonical Prisma schema, seed & migrations
│   └── Other_Files/            # .env.example, AGENTS.md, and official V2–V4 CSV policy bundles
├── 02_Documentation/
│   ├── README.md               # Project documentation summary
│   ├── Project_Overview.pdf    # Multi-page technical & executive overview PDF
│   ├── diagrams/               # Cleaned architecture & design PNG diagrams
│   │   ├── NIGHTREIGN_Full_System_Architecture.png
│   │   ├── NIGHTREIGN_Pipeline_Flow.png
│   │   ├── NIGHTREIGN_High_Level_Design.png
│   │   └── NIGHTREIGN_Low_Level_Design.png
│   └── supporting_docs/        # Extensions guide, status matrix, ML/Rust reports & auth notes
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

# Run database push & seeds inside the running dev container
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

30 automated test suites reside in `01_Source_Code/Frontend/tests/` covering Auth/RBAC, Policy Engine `V1–V4`, geo-semantic clustering, SLA breach prediction, Rust parity (29 Rust unit tests), ML shadow fallback, Supabase S3, SMTP, image authenticity, Telegram bot, and Extensions 01–07 integration.

```bash
# Validate Docker Compose files
docker compose -f docker-compose.yml config --quiet
docker compose -f docker-compose.dev.yml config --quiet

# Rust unit tests (29 tests)
cd 01_Source_Code/Backend && cargo test --no-default-features

# TypeScript static check inside Docker
docker compose -f docker-compose.dev.yml exec -T civitas-lens npx tsc --noEmit

# Sample test runs (from 01_Source_Code/Frontend/)
npx tsx tests/geo-cluster.test.ts
npx tsx tests/policy-csv-bundle.test.ts
npx tsx tests/image-and-smtp.test.ts
NODE_OPTIONS="--conditions=react-server" npx tsx tests/telegram-bot.test.ts
```

### Measured Rust Core Benchmarks (`tests/phase11-perf-benchmark.ts`)

| Endpoint | Requests | Concurrency | Throughput | Avg Latency | P95 Latency | Errors |
|---|---:|---:|---:|---:|---:|---:|
| `POST /v1/authz/check` | 100 | 10 | **1,164.1 RPS** | 6.99 ms | 25.54 ms | 0 |
| `POST /v1/security/analyze` | 100 | 10 | **2,474.3 RPS** | 3.92 ms | 8.11 ms | 0 |
| `POST /v1/workflow/dag-evaluate` | 100 | 10 | **3,042.2 RPS** | 3.21 ms | 5.51 ms | 0 |
| `POST /api/policies/publish` (401 guard) | 40 | 10 | **236.7 RPS** | 40.06 ms | 53.38 ms | 0 |

See [`04_Test_Cases/Test_Cases.pdf`](04_Test_Cases/Test_Cases.pdf) for the complete catalog and [`02_Documentation/supporting_docs/IMPLEMENTATION_STATUS.md`](02_Documentation/supporting_docs/IMPLEMENTATION_STATUS.md) for phase-by-phase verification results.

---

## Security & Privacy

- **Two-Layer Image Authenticity Verification:** Rejects most AI-generated, watermarked/stock, and downloaded/screenshot images using metadata/EXIF/C2PA forensics and Vision AI checks before accepting report evidence.
- **Anti-Spoofing & Anti-Self-Approval:** Rust checks SHA-256 reuse, pHash/5-region crops, and GPS delta (`> 300m`) on repair photos, and blocks officers from approving their own work (`403`).
- **Prompt Injection Defense:** Sanitizes English/Hinglish adversarial inputs, fences untrusted citizen/RAG text, scrubs PII from logs/Langfuse traces, and logs `SecurityEvent`s.
- **Single Source of Identity & Role Authority:** Every server route verifies identity using `supabase.auth.getUser()` and `app_metadata.role`, cross-checked against Rust `/v1/authz/check`.
- **Full Anonymity Enforcement:** When `identityHidden` is active (citizen checkbox or category rule), citizen PII is masked across officer, admin, superadmin APIs, UI, notifications, and `AuditLog`.
- **Schema Isolation & Zero Committed Secrets:** Prisma never modifies Supabase's `auth` schema; `.env`, `.env*.local`, and local DB backups are excluded by `.gitignore`.

---

## Documentation & Submission Artifacts

- **Project Overview PDF:** [`02_Documentation/Project_Overview.pdf`](02_Documentation/Project_Overview.pdf)
- **Extensions Guide (01–07 & 4-Role RBAC):** [`02_Documentation/supporting_docs/EXTENSIONS.md`](02_Documentation/supporting_docs/EXTENSIONS.md)
- **Implementation Status & Benchmarks:** [`02_Documentation/supporting_docs/IMPLEMENTATION_STATUS.md`](02_Documentation/supporting_docs/IMPLEMENTATION_STATUS.md)
- **Architecture & Design Diagrams:**
  - Full System Architecture: [`02_Documentation/diagrams/NIGHTREIGN_Full_System_Architecture.png`](02_Documentation/diagrams/NIGHTREIGN_Full_System_Architecture.png)
  - Pipeline Flow: [`02_Documentation/diagrams/NIGHTREIGN_Pipeline_Flow.png`](02_Documentation/diagrams/NIGHTREIGN_Pipeline_Flow.png)
  - High-Level Design (HLD): [`02_Documentation/diagrams/NIGHTREIGN_High_Level_Design.png`](02_Documentation/diagrams/NIGHTREIGN_High_Level_Design.png)
  - Low-Level Design (LLD): [`02_Documentation/diagrams/NIGHTREIGN_Low_Level_Design.png`](02_Documentation/diagrams/NIGHTREIGN_Low_Level_Design.png)
- **Demo Screenshots:** [`03_Demo/Screenshots/`](03_Demo/Screenshots/)
- **Test Cases Report:** [`04_Test_Cases/Test_Cases.pdf`](04_Test_Cases/Test_Cases.pdf)
- **Presentation Deck:** [`05_Presentation/Project_Presentation.pptx`](05_Presentation/Project_Presentation.pptx)
- **Setup & Env Guides:** [`06_Setup_Instructions/`](06_Setup_Instructions/)
