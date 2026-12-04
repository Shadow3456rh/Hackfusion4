<p align="center">
  <img src="./public/images/civitas-icon.svg" alt="Civitas Lens Icon" width="96" />
</p>

# Civitas Lens

> **Speak naturally. Be understood better.**

<p align="center">
  <img src="./public/images/hero-civic.webp" alt="Civitas Lens Overview" width="460" />
</p>

Civitas Lens is a voice-first, multilingual civic incident reporting assistant built for the **Scaler x Wispr Hackathon**. Citizens speak or type naturally in **any Indian language** (Hindi, Marathi, Tamil, Telugu, Kannada, Malayalam, Bengali, Gujarati, Punjabi, Odia, Urdu, Hinglish/code-mixed speech, or English)—and Civitas Lens **automatically detects the language** and transforms raw, emotional speech into a structured, authority-ready civic report **without erasing the citizen's original voice, emotion, or urgency**.

**Core Principle:** The citizen wants to be heard; the authority needs to act. Every report stores **both** the verbatim citizen utterance (with emotion and urgency preserved as metadata) and the calm, factual authority version.

---

## Visual Walkthrough & Screenshots

Below is a complete tour of the web application workflows and their corresponding screens:

### 1. Landing Page & Civic Intelligence Overview
![Landing Page](docs/screenshots/01-home-landing.webp)

**What is happening:**
The homepage introduces the citizen and administrative experience with a modern editorial layout. It highlights Civitas Lens's three fundamental pillars:
- **Emotion Preserved:** Voice tone and citizen distress are converted into actionable metadata, not silenced.
- **150m Smart Clustering:** Duplicate complaints within 150 meters and 14 days automatically merge into single actionable incidents.
- **Auto-Detect Ready:** Handles any Indian language and code-mixed Hinglish naturally.

It also features an interactive, auto-advancing showcase comparing traditional complaint portals against Civitas Lens's real-time AI resolution workflow.

---

### 2. Step 1 — Voice Capture with Auto Indian Language Detection
![Report Step 1](docs/screenshots/02-report-voice-autodetect.webp)

**What is happening:**
Step 1 of the 6-step citizen reporting journey (`/report`). Citizens tap the prominent microphone orb to speak or type in their everyday language. 
- The system automatically detects the spoken or typed language in real time (e.g. `Detected: Hindi (हिन्दी)`), removing the friction of manual language pickers.
- Interim speech recognition transcripts are displayed dynamically with pause/stop controls.

---

### 3. Step 5 — Final Review: Original Citizen Voice vs. Authority Brief
![Report Step 5](docs/screenshots/03-report-review.webp)

**What is happening:**
Step 5 of the reporting journey before submission. This screen exemplifies Civitas Lens's two-layer tone translation:
- **Left Panel (Original Citizen Voice):** Shows the citizen's exact emotional words preserved verbatim with masked profanity (and reveal toggle) alongside detected urgency.
- **Right Panel (Professional Authority Version):** Displays the objective, calm, structured summary formatted for government departments.
- Includes category, severity level, location summary, and a built-in **Read Aloud** audio playback (`speechSynthesis`) so citizens can verify before submitting.

---

### 4. Citizen My Reports Hub
![My Reports](docs/screenshots/04-citizen-my-reports.webp)

**What is happening:**
The `/my-reports` portal provides citizens with a consolidated dashboard of all civic reports they have submitted from their device, with an option to explore community reports.
- Each report card displays category icons, severity rating, location, and an inline **4-stage visual progress bar** (`Submitted → Acknowledged → In Progress → Resolved`).
- Instant status filters (`All`, `Pending`, `In Progress`, `Resolved`) and date filters enable quick triage.
- Clicking any report opens an interactive slide-over drawer with the full history and 1-click tracking.

---

### 5. Live Report Tracking & Status Assistant
![Track Report](docs/screenshots/05-track-report.webp)

**What is happening:**
The `/track` page gives citizens real-time visibility into complaint resolution.
- Shows tracking reference `CL-2026-NGP-00001`, current status badge, department assignment, and a 5-stage progress timeline with official municipal update timestamps.
- Features an AI-powered conversational status assistant at the bottom where citizens can ask questions naturally in their own language (e.g., *"Mere Sitabuldi wale pothole report ka kya hua?"*) backed strictly by database records.

---

### 6. Citizen Profile & Reporting Preferences
![Citizen Profile](docs/screenshots/06-citizen-profile.webp)

**What is happening:**
The `/profile` page enables citizens to manage their account and reporting experience.
- Shows personal contact details (name, email, phone) synced with the citizen portal.
- Displays the active **Indian Language Auto-Detection** status.
- Allows citizens to toggle automated GPS location detection and voice summary read-back preferences.
- Provides session security controls and password management.

---

### 7. Authority Command Dashboard — Executive Overview
![Admin Overview](docs/screenshots/07-admin-dashboard-overview.webp)

**What is happening:**
The `/dashboard` overview designed for municipal commissioners, ward officers, and department heads.
- **5 Key KPI Cards:** Instant metrics on Total Reports, Pending, In Progress, Resolved, and High Priority incidents.
- **Needs Immediate Attention Panel:** Highlights critical-severity, unassigned, and ageing reports (5+ days open) requiring urgent intervention.
- **Compact Incident Map:** Live spatial clustering map centered on Nagpur with severity-coded pins.
- **Incident Trends:** 7-day, 30-day, and 90-day volume trends comparing raw reports against clustered incidents.

---

### 8. Multi-Filter Reports Registry
![Admin Filters](docs/screenshots/08-admin-reports-filters.webp)

**What is happening:**
The Reports Registry tab on the authority console.
- Powerful multi-parameter filtering toolbar: Status (`Submitted`, `Acknowledged`, `In Progress`, `Resolved`), Priority (`Critical`, `High`, `Medium`, `Low`), Department (`Roads`, `Sanitation`, `Water Supply`, `Lighting`, etc.), Subcategories, Date Ranges, Area/Locality search, and Incident Type (`Individual` vs. `Clustered`).
- Dynamic active filter chips with one-click clearing and multi-column sorting.

---

### 9. Incident Detail Drawer & Community Impact Analysis
![Incident Drawer](docs/screenshots/09-admin-incident-drawer.webp)

**What is happening:**
The slide-over incident inspection drawer opened from any cluster or report row.
- **Community Impact Score:** Calculated from report density, severity, and active duration (e.g. 10 reports × 4 severity × 21 days = High Priority Impact).
- **AI Cluster Summary:** Synthesizes multiple citizen reports into one concise authority action plan.
- **Why It Matters:** Side-by-side comparison of citizen emotional quotes versus neutral professional briefing.
- **Collapsible Deep Dives:** Expandable panels for Location & Evidence Photos, Linked Citizen Reports, and the Activity Timeline.
- **Official Update Controls:** Allows officials to transition status (`Acknowledged`, `In Progress`, `Resolved`) and post public notes to citizen tracking pages.

---

## Architecture

```mermaid
flowchart TD
    Citizen["Citizen (Voice / Text / GPS / Photo)"] -->|Web Speech API / Wispr Flow| UI["Next.js Citizen UI (/, /report, /my-reports, /track, /profile)"]
    UI -->|Auto-Detect| Lang["Indian Language Detector (/lib/ai/detectLanguage.ts)"]
    UI -->|POST /api/extract| Extract["AI Extraction + Tone Translation (/lib/ai/extract.ts)"]
    UI -->|POST /api/followup| FollowUp["Follow-Up Engine (/lib/ai/followup.ts)"]
    UI -->|GET /api/geocode| Geo["Nominatim Geocode & Locality Lookup (/lib/geo/geocode.ts)"]
    UI -->|POST /api/upload| Upload["Local Photo Storage (/public/uploads)"]
    UI -->|POST /api/report| ReportAPI["Report Submission (/api/report)"]

    Extract & FollowUp --> LLM["Provider-Agnostic LLM Layer (/lib/ai/llm.ts)"]
    LLM -->|LLM_PROVIDER=gemini| Gemini["Google GenAI SDK (JSON Mode)"]
    LLM -->|LLM_PROVIDER=ollama| Ollama["Local Ollama REST API"]

    ReportAPI --> DB[(PostgreSQL / Supabase via Prisma)]
    ReportAPI --> Cluster["Geo-Temporal Clustering (/lib/geo/cluster.ts)\n150m Haversine · 14 Days · All Reports Clustered"]
    Cluster --> LLM
    Cluster --> DB

    Authority["Authority Ops Console (/dashboard)"] -->|GET /api/clusters & /api/report| DB
    Authority -->|PATCH /api/incidents/:id| DB
    UI -->|POST /api/status| StatusAPI["Multilingual Status Chat (/lib/ai/status.ts)"]
    StatusAPI --> DB
```

---

## Core Features

### Citizen Experience
1. **6-Step Conversational Reporting Journey (`/report`)**
   - **Step 1 – Start Reporting:** Voice microphone orb + natural text input with live **Auto-Detect** across all Indian languages (`Detected: Hindi (हिन्दी)`, `Tamil (தமிழ்)`, etc.).
   - **Step 2 – Understanding the Issue:** Live transcript view while AI extracts category, subcategory, severity, emotion tags, and urgency.
   - **Step 3 – Complete Missing Details:** Conversational, one-question-at-a-time follow-ups supporting voice or text replies.
   - **Step 4 – Location & Evidence:** One-click GPS detection with Nominatim reverse geocoding and optional photo evidence upload.
   - **Step 5 – Review Report:** Side-by-side comparison of original citizen statement and authority-ready brief, inline editing, and audio read-back (`speechSynthesis`).
   - **Step 6 – Submission Success:** Instant tracking ID (`CL-YYYY-NGP-NNNNN`), summary, 1-page printable report, and quick links to track or view in My Reports.
2. **Automatic Indian Language Detection (`/lib/ai/detectLanguage.ts`)**
   - Automatically detects Hindi, Marathi, Tamil, Telugu, Kannada, Malayalam, Bengali, Gujarati, Punjabi, Odia, Urdu, Hinglish/code-mixed speech, and English without requiring manual language selection.
3. **Two-Layer Tone Translation**
   - **Layer 1 (Citizen Voice):** Preserved verbatim in the database; profanity is masked in the UI by default with a **Show original** toggle.
   - **Layer 2 (Authority Brief):** Calm, factual English summary with `emotionTags`, `emotionIntensity`, `urgencyReason`, `safetyRisk`, `abusiveLanguage`, and `escalationFlag` stored as structured metadata.
4. **Citizen My Reports Portal (`/my-reports`)**
   - Minimal editorial view of submitted reports with **My Reports** vs. **Community** toggle, status summary cards, search, status/date filters, Grid/List toggle, inline 4-stage progress bars, and a slide-over detail drawer.
5. **Live Tracking & Natural-Language Status Chat (`/track`)**
   - Direct tracking reference lookup (`CL-YYYY-NGP-NNNNN`) with a 5-stage timeline plus natural-language status chat in any Indian language backed strictly by database records.
6. **Citizen Profile & Settings (`/profile`)**
   - Grouped settings for personal info, automatic Indian language detection status, GPS & voice read-back defaults, password update, and sign-out confirmation.

### Authority Operations & Intelligence
7. **Full Geo-Temporal Clustering (`/lib/geo/cluster.ts`)**
   - Automatically resolves missing coordinates via locality lookup, Nominatim forward geocoding, or city-center fallback so **every report is assigned to a cluster**.
   - Groups incoming reports within **150 meters** (Haversine) and **14 days** for compatible categories, updating cluster centroids and generating AI incident summaries.
8. **Authority Command Dashboard (`/dashboard`)**
   - **Overview & Mobile-Responsive UI:** 5 KPI cards, **Needs Immediate Attention** section, 7d/30d/90d incident trend chart, mobile card list for reports, and a slide-over **Notification Center** with **New Reports** and **Priority Alerts** tabs + 30s background polling.
   - **Interactive Incident Map & Cluster Filters:** Plots **all individual report locations as points**, highlights multi-report hotspots (`2+`) with cluster halos and white count badges, displays topic-based labels instead of generic `"Other"`, hides empty clusters, and includes filters for search, category, status, severity, and cluster size.
   - **Multi-Filter Reports Registry:** Combined filtering by Status, Priority, Category & Subcategory, Department, Date Range (Today, 7d, 30d, Custom), Area/Location, Assignment, and Incident Type (Individual/Clustered), plus sorting and active filter chips.
   - **Organized Incident Detail Drawer:** Community Impact Score, AI Cluster Summary, **Why It Matters** side-by-side comparison, collapsible secondary sections (**Location & Evidence**, **Linked Citizen Reports**, **Activity Timeline**), and live status update controls.
9. **1-Page Official Print / PDF Report (`/report`, `/track`, `/my-reports`, `/dashboard`)**
   - Generates a single-page A4 formatted official report with metadata, authority brief, citizen voice & urgency signal, timeline, and evidence photos.
10. **Responsive Mobile Experience**
   - Full-screen themed mobile citizen navigation drawer (`Header.tsx`) with smooth transitions, plus a zero-horizontal-scroll mobile landing page (`/`).

---

## Agentic Grievance Pipeline Architecture

```mermaid
flowchart TD
  Citizen["Citizen Portal (/report wizard or /chat voice)"] -->|"POST /api/report"| Trace["Langfuse Root Trace (grievance-pipeline)"]
  Trace --> Intake["1. Intake Agent (DB Category Master injected, Zod validated)"]
  Intake --> Rag["2. RAG Agent (pgvector / Gemini 768d over 800 HistoricalGrievance)"]
  Rag --> Policy["3. Deterministic Policy Gate (sensitive, confidence threshold, identity_hiding)"]
  Policy --> Decision["4. Decision Agent (SLA due date, numeric breachRisk 0-1, targetStatus)"]
  Decision --> Action["5. Action Tools (atomic DB transaction + AuditLog)"]
  Action --> T1["assign_department (DB jurisdiction check)"]
  Action --> T2["send_webhook (internal /api/mock/webhook/*, PII masked if hidden)"]
  Action --> T3["send_notification (Mock Email & WhatsApp Outbox, is_real_contact respected)"]
  Action --> T4["raise_escalation (if high risk / chronic recurrence)"]
  Action --> Cluster["3-Factor Clustering (Semantic + Haversine Geo + Time Window per category)"]
  Cron["Scheduled / Manual SLA Sweep (POST /api/cron/sla)"] --> Escalate["Pre-deadline High Breach Risk Escalation & Outbox Alert"]
  Officer["Authority Dashboard (/dashboard: Queue, Human Review, Supervisor, Outbox)"] -->|"Approve / Override / Reassign / Unlink"| Audit["PostgreSQL AuditLog (HUMAN_OFFICER + userId)"]
  Track["Citizen Loop (/track & /my-reports)"] -->|"Confirm (CLOSED) / Dispute (REOPENED -> Human Queue)"| Audit
```

---

## Project Structure

```text
civitas-2.0/
├── docs/
│   └── screenshots/                 # Showcase screenshots referenced in README
├── prisma/
│   ├── schema.prisma                # PostgreSQL (Supabase) models: Report, Incident, StatusUpdate
│   └── seed.ts                      # Seeds realistic Nagpur-area reports & clusters
├── public/
│   ├── images/
│   │   ├── civitas-icon.svg         # Standalone Civitas brand emblem mark
│   │   ├── civitas-logo.svg         # Civitas Lens emblem + wordmark
│   │   └── hero-civic.webp          # Isometric voice-first civic illustration
│   └── uploads/                     # Uploaded citizen evidence photos
├── src/
│   ├── middleware.ts                # Edge Middleware for role-based route protection
│   ├── app/
│   │   ├── page.tsx                 # Landing page (Hero, interactive stages, comparison, impact)
│   │   ├── login/page.tsx           # Role-aware login page with 1-click demo access
│   │   ├── report/page.tsx          # 6-step conversational reporting journey
│   │   ├── my-reports/page.tsx      # Citizen submitted reports portal
│   │   ├── track/page.tsx           # Report ID tracker, timeline & status chat
│   │   ├── profile/page.tsx         # Citizen profile, voice & location preferences
│   │   ├── dashboard/page.tsx       # Authority Command Dashboard & multi-filter registry
│   │   └── api/
│   │       ├── extract/route.ts     # POST: AI extraction + two-layer tone translation
│   │       ├── followup/route.ts    # POST: Conversational follow-up engine
│   │       ├── report/route.ts      # POST/GET: Submit & list reports + geo-clustering
│   │       ├── status/route.ts      # POST: Natural-language / ref status lookup
│   │       ├── clusters/route.ts    # GET: Fetch clustered Incidents with linked reports
│   │       ├── incidents/[id]/route.ts # GET/PATCH: Inspect & update status
│   │       ├── geocode/route.ts     # GET: Nominatim reverse geocoding with fallback
│   │       └── upload/route.ts      # POST: Validated image upload to /public/uploads
│   ├── components/
│   │   ├── layout/Header.tsx        # Role-aware top navigation, scroll pill & account menu
│   │   └── ui/
│   │       ├── CategoryIcon.tsx     # Vector category icons (lucide-react)
│   │       ├── CivicWatermark.tsx   # Subtle SVG background decors
│   │       ├── CivitasLogo.tsx      # Civitas Lens brand emblem & wordmark
│   │       ├── GlobalPageLoader.tsx # Full-screen voice-wave transition loader
│   │       ├── PrintableReport.tsx  # Direct 1-page A4 print / PDF report modal
│   │       ├── SignOutConfirmModal.tsx # Confirmation dialog before signing out
│   │       └── VoiceLoader.tsx      # Animated voice visualizer loader
│   └── lib/
│       ├── ai/
│       │   ├── detectLanguage.ts    # Auto-detection for all Indian languages & scripts
│       │   ├── llm.ts               # Provider-agnostic generateJson<T> (Gemini + Ollama)
│       │   ├── schemas.ts           # Zod schemas, category labels & department mappings
│       │   ├── extract.ts           # Extraction + tone translation prompts
│       │   ├── followup.ts          # 1-question-at-a-time follow-up engine
│       │   ├── status.ts            # Status query parser & DB-grounded response generator
│       │   └── cluster-summary.ts   # Multi-report incident summary generator
│       ├── auth/auth.ts             # Demo credentials, preferences & session helpers
│       ├── db/prisma.ts             # Singleton Prisma client
│       ├── geo/                     # Haversine distance, 150m clustering & geocoding
│       ├── utils/                   # Profanity masking, rate limiter & tracking IDs
│       └── voice/useSpeechRecognition.ts # Web Speech API hook with auto-detect
├── tests/
│   ├── geo-cluster.test.ts          # Unit tests for clustering & profanity masking
│   └── ai-extract.test.ts           # Integration tests for extraction & follow-ups
├── .env.example                     # Environment variable template (Supabase + LLM)
├── Dockerfile                       # Multi-stage Next.js standalone production image
├── docker-compose.yml               # One-command app + Postgres 16 setup on port 3000
├── docker-entrypoint.sh             # Auto prisma db push + conditional demo seed
├── tailwind.config.ts               # Brand (#F97316) & cream (#FFFBF5) palette
└── package.json                     # Scripts & dependencies
```

---

## Setup Instructions

### Quick Start with Docker Compose

Run the entire stack (Next.js app + PostgreSQL 16) on port `3000` with one command — no API keys required to start and view the UI:

```bash
docker compose up --build
```

Open `http://localhost:3000`. The entrypoint automatically pushes the Prisma schema and seeds demo reports if the database is empty.

---

### Local / Vercel Setup (Supabase PostgreSQL)

### 1. Install Dependencies & Configure Environment

```bash
npm install
cp .env.example .env
```

Edit `.env` to configure your **Supabase PostgreSQL** connection strings (`DATABASE_URL` transaction pooler on port `6543` with `?pgbouncer=true`, and `DIRECT_URL` session pooler on port `5432`) and your LLM provider:

#### Option A: Google Gemini (Recommended)
```env
LLM_PROVIDER=gemini
GEMINI_API_KEY=your-gemini-api-key-here
GEMINI_MODEL=gemini-3.8-flash
```

#### Option B: Local Ollama
```env
LLM_PROVIDER=ollama
OLLAMA_BASE_URL=http://localhost:11434
OLLAMA_MODEL=llama3.1
```
*(Optional: set `LLM_FALLBACK_PROVIDER=ollama` or `gemini` for automatic fallback.)*

#### Observability (Langfuse) & Public Trace Link
```env
LANGFUSE_PUBLIC_KEY=pk-lf-...
LANGFUSE_SECRET_KEY=sk-lf-...
LANGFUSE_BASE_URL=https://us.cloud.langfuse.com
# Optional alias: LANGFUSE_HOST=https://cloud.langfuse.com
# Optional: LANGFUSE_PROJECT_ID=<your-langfuse-project-id>
# LANGFUSE_PUBLIC_TRACES=true
```
- **Public Langfuse Trace / Project Link (Placeholder):** `https://us.cloud.langfuse.com/project/<LANGFUSE_PROJECT_ID>/traces/<TRACE_ID>` (see [`../docs/hackfusion/OBSERVABILITY.md`](../docs/hackfusion/OBSERVABILITY.md) to enable public read-only sharing for incognito review).
- *(If keys are omitted, tracing safely runs as a no-op with a startup warning.)*

#### Embeddings, CSV Catalog, Policy & SLA Tuning (Optional)
```env
DATA_DIR=.                           # Folder containing department/category/history CSVs
# DEPARTMENT_DIRECTORY_CSV=...
# CATEGORY_MASTER_CSV=...
# GRIEVANCE_HISTORY_CSV=...
EMBEDDING_MODEL=gemini-embedding-001
EMBEDDING_DIM=768
POLICY_CONFIDENCE_THRESHOLD=0.85
SLA_HIGH_RISK_THRESHOLD=0.70
CLUSTER_RADIUS_METERS=150
CLUSTER_TIME_WINDOW_DAYS=14
CLUSTER_SEMANTIC_THRESHOLD=0.87
```

### 2. Initialize & Seed Database

```bash
npx prisma db push
npm run db:seed
```

This seeds 36 realistic Nagpur-area reports across 32 clusters (Sitabuldi, Dharampeth, Manish Nagar, Sadar, Civil Lines, etc.), including Hindi, Marathi, Hinglish, English, angry/profane complaints, and an escalation-flagged report.

### 3. Run the App

```bash
npm run dev
```

Open `http://localhost:3000` in Chrome or Edge (microphone access requires `localhost` or HTTPS).

---

## Demo Credentials & Route Protection

Routes are protected both server-side (via `src/middleware.ts` cookies) and client-side. Visit `/login` (or click **Sign In** in the header) to sign in with the demo accounts:

| Role | Email / Username | Password | Access |
| :--- | :--- | :--- | :--- |
| **User (Citizen)** | `citizen@civitas.in` | `citizen123` | Home (`/`), Report Issue (`/report`), My Reports (`/my-reports`), Track Report (`/track`), Profile (`/profile`). Dashboard is hidden and blocked. |
| **Admin (Authority)** | `admin@civitas.in` | `admin123` | Authority Command Dashboard (`/dashboard`) only. |

---

## Verification & Tests

```bash
npx tsc --noEmit
npm run lint
npm run build

# Core unit & policy/rule verification
npx tsx tests/audit-transaction.test.ts
npx tsx tests/catalog-and-policy.test.ts
npx tsx tests/geo-cluster.test.ts
npx tsx tests/priority-and-labels.test.ts
npx tsx tests/policy.test.ts
npx tsx tests/sensitive-paths.test.ts

# Live server end-to-end suites (with production server running & TEST_BASE_URL set)
npx tsx tests/tools-action.test.ts
npx tsx tests/dispute-queue-evidence.test.ts
npx tsx tests/sla-breach.test.ts
npx tsx tests/semantic-clustering.test.ts
npx tsx tests/demo-scenarios.test.ts

# Optional live LLM extraction suite
npx tsx tests/ai-extract.test.ts
```

---

## Scripted Demo Path

1. Sign in on `/login` as **User** (`citizen@civitas.in` / `citizen123`).
2. Open `/report` and speak or type in any Indian language (auto-detected live), e.g.:
   > *"Ye saala road ban chuka hai kabaad, Sitabuldi Square ke paas 3 hafte se bada gaddha hai, kisi ka accident ho jayega!"*
3. Answer any follow-up question, optionally attach a photo or click **Use Current Location**, review the side-by-side summary, and click **Confirm** to receive a tracking reference (e.g., `CL-2026-NGP-00037`).
4. Check `/my-reports` to inspect your submitted report, or open `/track` and ask naturally: *"Mere Sitabuldi wale pothole report ka kya hua?"*
5. Sign out and sign in as **Admin** (`admin@civitas.in` / `admin123`) to open `/dashboard`, check **Needs Immediate Attention** and the **Compact Incident Map**, filter reports in the Registry, and click any incident to inspect its collapsible drawer sections.

---

## Known Limitations

- **Web Speech API:** Works best in Chrome or Edge and requires an active internet connection.
- **Regional & Code-Mixed ASR:** Browser speech recognition accuracy varies for code-mixed Hinglish and regional Indian accents; users can always edit the transcript or use OS dictation (Wispr Flow).
- **Small Local Ollama Models:** Smaller quantized models may struggle with strict JSON schema adherence compared to Gemini.
- **Nominatim Rate Limits:** Reverse geocoding uses public OpenStreetMap Nominatim with graceful coordinate fallback if rate-limited or offline.
