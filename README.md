<p align="center">
  <img src="./public/images/civitas-icon.svg" alt="Civitas Lens Icon" width="84" />
</p>

# Civitas Lens

> **Speak naturally. Be understood better.**

Civitas Lens is a multilingual, voice-first civic grievance reporting and municipal operations platform built with Next.js, Supabase, Prisma, and Gemini/Ollama.

Citizens speak or type naturally in any Indian language or code-mixed Hinglish. The platform preserves their verbatim voice, emotion, and urgency while generating a calm, structured, authority-ready grievance brief for municipal teams.

---

## How It Works

### For Citizens (`/`, `/report`, `/my-reports`, `/profile`)
Citizens sign in via **Supabase Auth** (Email + 8-digit Email OTP, **Continue with Google**, or seeded demo login) and can optionally verify a mobile number for SMS updates (`123456` in mock mode).

In `/report`, citizens capture complaints via voice or text with automatic Indian language detection, answer a targeted follow-up question if details are missing, attach GPS coordinates and photos, review the side-by-side **Original Voice vs. Authority Brief**, and submit to receive a tracking ID (`CL-YYYY-CIV-NNNNN`).

Submitted grievances appear in `/my-reports` (strictly scoped to the signed-in user's account), where citizens can inspect progress timelines, look up reports by tracking ID, print an A4 official summary, or confirm/dispute a resolved issue.

### For Authorities (`/dashboard`)
Authority admins access the command console (`/dashboard`) to triage reports, inspect spatial hotspots, review AI-flagged sensitive cases, and monitor SLA breach risk.

- **Overview & Priority Alerts:** Highlights overdue and high-risk complaints alongside KPI cards, trend charts, and a live notification drawer.
- **Incident Map & Spatial Clustering:** Plots every report as an individual marker and highlights multi-report hotspots (`2+` reports) using category-aware geo, temporal, and semantic similarity rules.
- **Human Review, Supervisor & Outbox:** Lets officers approve, reassign, override policy decisions, unlink reports from clusters, trigger SLA escalation sweeps, and inspect masked webhooks/notifications.

---

## Agentic Pipeline & Privacy

Every submission runs through a 5-stage traced pipeline (`Intake → RAG → Policy Gate → Decision → Action`) instrumented with Langfuse OpenTelemetry spans:

```mermaid
flowchart TD
  Citizen["Citizen (/report)"] -->|"POST /api/report"| Intake["1. Intake Agent (Language, Category, Tone & Urgency)"]
  Intake --> RAG["2. RAG Agent (Historical Grievance Similarity)"]
  RAG --> Policy["3. Policy Gate (Sensitive, Confidence & Identity-Hiding Rules)"]
  Policy --> Decision["4. Decision Agent (SLA Due Date & Breach Risk Score)"]
  Decision --> Action["5. Action Tools (DB Transaction, AuditLog, Outbox & Clustering)"]
  Officer["Authority Console (/dashboard)"] -->|"Review / Override / Unlink / Escalate"| Audit["PostgreSQL AuditLog (HUMAN_OFFICER + Supabase UUID)"]
  Owner["Citizen (/my-reports)"] -->|"Confirm / Dispute"| Audit
```

- **Sensitive Categories:** Reports marked `sensitive` or low-confidence never auto-close via `AI_SYSTEM` and always route to human officer review.
- **Identity Masking:** Reports in `identity_hiding` categories scrub citizen names, emails, and phone numbers across officer APIs, cluster summaries, webhooks, and outbox notifications.

---

## Authentication & Security

Authentication uses **Supabase Auth** exclusively (`supabase.auth.getUser()` verified in [`src/middleware.ts`](src/middleware.ts) and [`src/lib/auth/session.ts`](src/lib/auth/session.ts)). Roles are stored in `app_metadata.role` (`"citizen"` or `"admin"`), never in `user_metadata` or client cookies.

Every API route enforces `requireUser()` or `requireRole("admin")` along with server-side ownership checks on citizen reports. Multi-tab sign-out is synchronized via `onAuthStateChange` ([`SessionMonitor.tsx`](src/components/auth/SessionMonitor.tsx)), and mid-use session expiration prompts the user to sign in again and returns them to their previous page.

---

## Project Structure

```text
├── prisma/
│   ├── schema.prisma             # PostgreSQL models (Report, Incident, Profile, AuditLog, etc.)
│   └── seed.ts                   # Seeds demo Nagpur grievance data & clusters
├── scripts/
│   └── seed-auth.ts              # Idempotently seeds demo citizen & admin Supabase accounts
├── supabase/
│   └── auth_setup.sql            # Creates public.profiles, signup trigger & RLS policies
├── src/
│   ├── middleware.ts             # Verified session refresh, role routing & phone onboarding check
│   ├── app/
│   │   ├── page.tsx              # Public landing page & sanitized recent reports feed
│   │   ├── login/page.tsx        # Sign In, Sign Up (8-digit OTP), Forgot Password & Google OAuth
│   │   ├── auth/                 # OAuth callback (/auth/callback) & password reset
│   │   ├── onboarding/phone/     # Skippable phone verification (mock or Supabase phone provider)
│   │   ├── report/page.tsx       # 6-step voice-first reporting wizard
│   │   ├── my-reports/page.tsx   # User-owned report portal, timeline & feedback bar
│   │   ├── profile/page.tsx      # Citizen profile, verified phone, preferences & password
│   │   ├── dashboard/page.tsx    # Admin command dashboard, incident map & review tools
│   │   └── api/                  # Authenticated Next.js App Router API endpoints
│   ├── components/               # Header, auth widgets, dashboard panels & UI components
│   └── lib/
│       ├── agents/               # Intake, RAG, Policy, Decision & Action pipeline
│       ├── auth/                 # Session verification, phone helpers & redirect validation
│       ├── supabase/             # Browser, server, middleware & server-only admin clients
│       ├── grievances/           # Priority scoring, officer review & status transitions
│       ├── privacy/              # PII masking & text scrubbing helpers
│       └── sla/                  # SLA breach prediction & cron monitoring
├── tests/                        # Unit, policy, auth matrix & security verification suites
├── .env.example                  # Environment variable template
└── package.json
```

---

## Setup Instructions

### 1. Install Dependencies & Configure `.env`

```bash
npm install
cp .env.example .env
```

Fill in the required variables in `.env`:

- **Database:** `DATABASE_URL` (Supabase transaction pooler, port `6543`, `?pgbouncer=true`) and `DIRECT_URL` (port `5432`).
- **Supabase Auth:** `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY` (server-only).
- **LLM Provider:** Set `LLM_PROVIDER=gemini` with `GEMINI_API_KEY` (or `LLM_PROVIDER=ollama` with `OLLAMA_BASE_URL` / `OLLAMA_MODEL`), plus optional `GROQ_API_KEY` for Whisper STT and `LANGFUSE_*` keys for tracing.
- **Phone Verification & Demo Seed:** Defaults to `PHONE_VERIFICATION_MODE=mock` (`PHONE_MOCK_OTP=123456`). Set `DEMO_CITIZEN_*` and `DEMO_ADMIN_*` (see [`.env.example`](.env.example)).

### 2. Initialize Database & Seed Auth Accounts

1. Run [`supabase/auth_setup.sql`](supabase/auth_setup.sql) in **Supabase Dashboard → SQL Editor** to create `public.profiles`, the signup trigger, and RLS policies.
2. Push the Prisma schema and run both seeders:

```bash
npx prisma db push
npm run db:seed
npm run auth:seed
```

### 3. Run the App

```bash
npm run dev
```

Open `http://localhost:3000` in Chrome or Edge.

---

## Enhanced Incident Map & TomTom Traffic Setup

The admin **Incident Map** (`/dashboard`) retains React Leaflet and adds:

- **Map Styles:** Floating style switcher with preview thumbnails for **Standard** (OpenStreetMap), **Minimal** (CARTO Positron), **Dark** (CARTO Dark Matter), and **Satellite** (Esri World Imagery).
- **Collapsible Layers Panel:** Independent toggles for **Civic Reports**, **Marker Clustering**, **Complaint Heatmap** (severity-weighted canvas overlay), **Live Traffic**, **Traffic Incidents & Road Closures**, and optional **Ward Boundaries** (`/data/ward-boundaries.geojson`).
- **Map Controls:** Debounced Nominatim location search, Zoom In/Out, Reset View, Current Location, Fullscreen mode, and dynamic legends.
- **TomTom Traffic Integration (Free Tier):**
  1. Create a free API key at [developer.tomtom.com](https://developer.tomtom.com/).
  2. Add these variables to `.env`:
     - `TOMTOM_API_KEY` — server-only key used by authenticated admin proxy routes (`/api/traffic/incidents` and `/api/traffic/flow`) with in-memory TTL caching and bbox clamping.
     - `NEXT_PUBLIC_TOMTOM_API_KEY` — browser key (restrict it to your allowed domains in the TomTom portal) used exclusively for Traffic Flow raster tiles.
     - `NEXT_PUBLIC_WARD_BOUNDARIES_URL` (optional) — GeoJSON URL for ward boundaries (defaults to `/data/ward-boundaries.geojson`).
  3. Enable **Live Traffic** to view real-time color-coded road flow and click any road to inspect current speed, free-flow speed, speed reduction %, estimated delay, closure status, and confidence. Traffic auto-refreshes every 3 minutes only while active and visible. If keys are omitted or TomTom is unreachable, the map remains fully functional with a graceful notice.

---

## Hackathon Demo Accounts

Demo credentials are provisioned via `npm run auth:seed` (there is no admin signup UI). Configure your own credentials in `.env` (`DEMO_CITIZEN_EMAIL` / `DEMO_CITIZEN_PASSWORD` and `DEMO_ADMIN_EMAIL` / `DEMO_ADMIN_PASSWORD`):

| Role | Env Variables | Access |
| :--- | :--- | :--- |
| **Citizen** | `DEMO_CITIZEN_EMAIL` / `DEMO_CITIZEN_PASSWORD` | Home (`/`), Report Issue (`/report`), My Reports (`/my-reports`), Profile (`/profile`). |
| **Admin** | `DEMO_ADMIN_EMAIL` / `DEMO_ADMIN_PASSWORD` | Authority Command Dashboard (`/dashboard`) and officer/SLA/cluster APIs. |

---

## Verification & Tests

```bash
npx tsc --noEmit
npm run lint

# Auth & security suites (run auth.test.ts and auth-roles-matrix.test.ts with dev/prod server running)
npx tsx tests/auth-validation.test.ts
npx tsx tests/auth-callback.test.ts
npx tsx --conditions=react-server tests/auth-phone.test.ts
npx tsx tests/auth.test.ts
npx tsx tests/auth-roles-matrix.test.ts

# Core HackFusion policy, clustering & transaction suites
npx tsx tests/audit-transaction.test.ts
npx tsx tests/catalog-and-policy.test.ts
npx tsx tests/geo-cluster.test.ts
npx tsx tests/priority-and-labels.test.ts
npx tsx tests/policy.test.ts
npx tsx tests/sensitive-paths.test.ts
```
