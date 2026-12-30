# Civitas Lens — Team NIGHTREIGN (HackFusion 4)

> **Where every voice shapes the city.**

Civitas Lens is a multilingual, voice-first civic grievance reporting and municipal operations platform built with **Next.js 15**, **Supabase (PostgreSQL + pgvector + Auth + S3)**, **Prisma ORM**, a **Rust Axum + PyO3 CPU-only ML microservice**, **Leaflet + TomTom Traffic**, **Gemini / Groq / Ollama**, and a **citizen-only Telegram Bot (`@civitaslens_bot`)**.

Citizens speak or type naturally in any Indian language or code-mixed Hinglish (or use the Telegram bot). The platform preserves verbatim emotion while producing calm, structured, deduplicated, SLA-scored action briefs for municipal authorities — with full optional **anonymity (`Keep Me Anonymous`)** and **category-specific policy versioning (`V1–V4`)**.

---

## Repository Structure (`NIGHTREIGN/`)

```text
NIGHTREIGN/
├── 01_Source_Code/
│   ├── Frontend/               # Complete Next.js 15 App Router web app (UI + /api routes + Telegram bot + Prisma + Tests)
│   ├── Backend/                # Rust Axum + PyO3 CPU-only ML microservice (port 4100)
│   ├── Database/               # Supabase SQL configs + canonical Prisma schema, seed & manual migrations
│   └── Other_Files/            # .env.example, AGENTS.md, and official V2–V4 policy CSV bundles
├── 02_Documentation/
│   ├── README.md               # Comprehensive project documentation
│   ├── Project_Overview.pdf    # Executive & technical overview PDF (with embedded architecture diagram)
│   ├── Architecture_Diagram.png# High-resolution system architecture diagram
│   └── supporting_docs/        # Detailed technical specs, ML/Rust reports, auth docs & pitch deck markdown
├── 03_Demo/
│   └── Screenshots/            # 9 application UI screenshots (citizen & authority flows)
├── 04_Test_Cases/
│   ├── Test_Cases.pdf          # Catalog of all 30 automated test suites & manual QA checks
│   └── Sample_Test_Data/       # Department, category, grievance history CSVs & sample V2 policy bundle
├── 05_Presentation/
│   └── Project_Presentation.pptx # 13-slide widescreen presentation deck
├── 06_Setup_Instructions/
│   ├── Installation_Guide.md   # Docker & local setup, seeding, Telegram bot & troubleshooting
│   ├── Requirements.txt        # System runtimes, Python ML packages & key npm/Cargo deps
│   └── Environment_Configuration.md # Complete reference of every environment variable (no secrets)
├── Dockerfile                  # Production multi-stage Dockerfile (Next.js standalone)
├── Dockerfile.dev              # Development Dockerfile (hot reload + Prisma)
├── docker-compose.yml          # Production Compose stack (DB + Rust Core + Web App)
├── docker-compose.dev.yml      # Development Compose stack (Rust Core + ML shadow + Web App)
└── netlify.toml                # Netlify build config (base = 01_Source_Code/Frontend)
```

> **Note on Next.js App Router layout:** Next.js requires UI pages (`src/app/**/page.tsx`), REST API routes (`src/app/api/**`), shared libraries (`src/lib/`), `prisma/`, and `package.json` to reside together in `01_Source_Code/Frontend/` so path aliases, Prisma generation, and `npm run build` remain 100% functional.

---

## Core Features

- **Voice-First Multilingual Intake:** Automatic detection across 12+ Indian languages & Hinglish via Groq Whisper STT + Web Speech API, read-aloud verification, and targeted follow-up questions.
- **Dual-Layer Brief Engine:** Stores verbatim citizen emotion alongside an objective, profanity-scrubbed authority brief with category, severity (`1–5`), and tracking ID (`CL-YYYY-CITY-NNNNN`).
- **150m Geo-Semantic Clustering:** Combines Haversine 150m radius, 14-day temporal decay, and `pgvector` semantic similarity to group duplicate complaints under Master Incidents.
- **Dynamic Policy Engine (`V1–V4`):** Imports official CSV bundles (departments, categories, taluka local rules, custom schema fields), supports **category-specific version switching & rollback**, recalculates SLA from the original submission date, and automatically marks stale `PENDING` missing-info requests as `SUPERSEDED`.
- **Keep Me Anonymous (Full PII Masking):** Opt-in toggle on both web `/report` and Telegram bot that masks citizen names, emails, phones, and identities across officer, admin, superadmin views, notifications, and `AuditLog`.
- **Citizen Telegram Bot (`@civitaslens_bot`):** Citizen-only addon (zero DB schema changes) with Supabase GoTrue Login/Sign Up, structured wizard, photo upload, anonymous toggle, status tracking, and confirm-fixed/reopen flows.
- **Interactive Incident Map:** Leaflet + React-Leaflet with OSM/Esri base styles, India state & 30-city ward boundary GeoJSON (dedicated pane `z-index: 350`), and clickable **TomTom Live Traffic** flow & incidents even when ward boundaries are enabled.
- **Rust Core + PyO3 ML Sidecar:** Memory-safe Axum service (`port 4100`) handling EXIF-free image sanitization, permission checks, rate limiting, deterministic summaries, and CPU-only NumPy/SciPy ML shadow scoring (no `pickle`/`joblib`).

---

## Quick Start (Docker Compose)

1. Copy the env template to the repository root and fill in your credentials (never commit `.env`):
   ```bash
   cp 01_Source_Code/Other_Files/.env.example .env
   ```
2. Start the full stack (**Development mode with hot reload**):
   ```bash
   docker compose -f docker-compose.dev.yml up --build
   ```
   Or **Production mode (includes local PostgreSQL)**:
   ```bash
   docker compose up --build
   ```
3. Open `http://localhost:3000`.

For full step-by-step local/Docker setup, database seeding, Telegram bot setup, and verification commands, see:
- [`06_Setup_Instructions/Installation_Guide.md`](06_Setup_Instructions/Installation_Guide.md)
- [`06_Setup_Instructions/Environment_Configuration.md`](06_Setup_Instructions/Environment_Configuration.md)
- [`06_Setup_Instructions/Requirements.txt`](06_Setup_Instructions/Requirements.txt)
- [`02_Documentation/Project_Overview.pdf`](02_Documentation/Project_Overview.pdf)

---

## Architecture Overview

![Civitas Lens System Architecture](02_Documentation/Architecture_Diagram.png)

---

## Security & Privacy Rules

- **Verified Identity:** Server routes call `supabase.auth.getUser()` (never `getSession()` or unverified client cookies).
- **Server-Side RBAC:** Roles come strictly from `app_metadata.role` (`citizen`, `officer`, `admin`, `superadmin`).
- **No Committed Secrets:** `.env`, `.env*.local`, and database backups are gitignored. All keys are documented as placeholders in `01_Source_Code/Other_Files/.env.example` and `06_Setup_Instructions/Environment_Configuration.md`.
- **Supabase `auth` Schema Protection:** Prisma never modifies the Supabase `auth` schema; users are referenced by UUID only.
