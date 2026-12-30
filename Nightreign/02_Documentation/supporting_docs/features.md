# Civitas Lens — Project Features

> **Where every voice shapes the city.**

Civitas Lens is a multilingual, voice-first civic grievance reporting and municipal operations platform. Citizens can report local problems by **speaking naturally** in any Indian language, and municipal officers get clean, prioritized, verified, and map-ready tickets.

This guide lists **every feature** in the project in simple, easy-to-understand language.

---

## 1. Citizen Features (Public & Logged-In Users)

### Landing Page (`/`)
- **Editorial Civic Hero:** Clean introduction with the tagline *"Where every voice shapes the city"*, 3D isometric city diorama, language strip (`हिन्दी / मराठी / English / বাংলা / + more`), and direct CTA to report an issue or see how it works.
- **Radial Orbit Section Navigator (Desktop):** Minimal floating left-side dot dial aligned on a curved orbit line that smoothly rotates as you scroll through **Overview**, **Highlights**, **How It Works**, **Compare**, **Impact**, and **Vision**. Active dot pulses in orange with subtle hover tooltips.
- **Highlights & Built-In Safeguards:** Quick-action cards, tappable issue category examples (*Waste & Garbage*, *Roads & Potholes*, *Water & Drains*, *More*), and accurate safeguard statements (protected-category masking + sensitive human review, two-way officer clarifications, dispute & reopen).
- **Interactive Process Walkthrough:** Scroll-locked desktop 3-step showcase (*Speak Naturally → AI Structures It → Verified Action*) with custom illustrations.
- **Comparison Table:** Side-by-side comparison showing how Civitas Lens improves over traditional government grievance portals.
- **Ripple Effect Impact Simulator:** Auto-animating visual explaining how nearby neighbour reports combine (`150m` clustering) to boost issue priority.
- **Vision Section & Footer:** Single-line vision banner, interactive hover-reactive audio waveform visualizer, creative scroll-to-top button, and full-width city skyline footer.

### Authentication & Onboarding (`/login`, `/auth`, `/onboarding/phone`)
- **Supabase Auth Only:** Single source of identity with **Email + Password**, **Sign Up with 8-digit Email OTP verification**, **Forgot Password / Reset**, and **Continue with Google (OAuth)**.
- **Role-Based Access:** Server-verified `citizen` and `admin` roles stored securely in Supabase `app_metadata.role`.
- **Optional Phone Verification:** Skippable onboarding step to verify a phone number (`123456` in mock mode, or live Twilio Verify when configured) for future SMS updates.
- **Multi-Tab Session Sync:** Signing out in one browser tab logs out other tabs automatically; expired sessions prompt re-login and return you to where you left off.

### 6-Step Voice-First Reporting Wizard (`/report`)
- **Speak or Type in Any Indian Language:** Record voice using a microphone (backed by **Groq Whisper** with smart silence/hallucination filtering and browser Web Speech fallback) or type in Hindi, Marathi, English, Hinglish, and other Indian languages.
- **Automatic Language & Emotion Detection:** Detects the language automatically and keeps the citizen's original tone and urgency as a priority signal.
- **Smart Follow-Up Questions:** If important context (like exact landmark or severity) is missing from the initial message, the AI asks a short follow-up question instead of skipping ahead.
- **Side-by-Side Brief Generation:** Shows the citizen's **original words** alongside the clean, polite, structured **authority brief** (including Hindi/Marathi translations).
- **GPS Pin & Photo Evidence:** Drop a pin via GPS or address search (reverse-geocoded with Nominatim) and upload up to 5 photo attachments (stored in Supabase S3 storage or local `public/uploads` fallback).
- **Profanity Masking & Citizen Confirmation:** Masks abusive words politely for official records while keeping raw intent intact, and requires explicit citizen review before submission.
- **Instant Tracking ID:** Issues a unique reference like `CL-2026-CIV-00001`.

### My Reports Portal (`/my-reports`)
- **Strictly Private to Owner:** Citizens only see reports linked to their own account (enforced server-side).
- **Search, Filter & Modern Cards:** Filter by status/date/search with clean status badges, progress indicators, and detail popups.
- **SLA / Expected Resolution Countdown:** Shows clear target response countdowns (e.g., remaining hours or *"SLA Met"*) on active tickets.
- **Two-Way Officer Clarifications:** If a municipal officer asks for more information, citizens get a notification indicator + popup and can reply right inside the report thread.
- **Resolution Feedback Loop (Confirm / Dispute):**
  - **Confirm:** Marks a resolved report as `CLOSED` (blocked from auto-closing on sensitive categories).
  - **Dispute:** Opens a quick reason form to reopen the report (`REOPENED`) and send it straight back into the **Human Review** queue.
- **Printable Official A4 Report:** One-click print-friendly official summary modal with photo evidence, GPS details, and full status timeline.

### Profile & Preferences (`/profile`)
- Manage display name, view verified phone status, update language/notification preferences, and change password securely.

---

## 2. Authority / Admin Command Dashboard (`/dashboard`)

### Executive Overview
- **KPI Summary Cards:** Total reports, active incidents, open escalations, resolution metrics, and tagline header with civic campus illustration.
- **Incident Trend Graph:** Interactive 7d / 30d / 90d chart accurately comparing individual **Reports** vs grouped **Incidents**.
- **Needs Immediate Attention:** Highlights high-priority, unassigned, ageing, chronic-recurrence, and high SLA-breach-risk tickets.
- **Notification Bell Drawer:** Polls in the background for **New Reports**, **Citizen Clarification Replies**, and **Priority Alerts**.
- **Resizable Sidebar:** Drag the edge of the sidebar smoothly to adjust width within safe bounds.

### Reports Registry
- **Multi-Parameter Filtering:** Filter by status, severity, category, subcategory, department, date range, locality, assignment, and clustered vs single report.
- **Evidence Thumbnails:** Shows a clean rectangular photo thumbnail at the start of each table row (click to zoom in lightbox).
- **Rich AI Columns:** Displays AI summary (*marked `"AI-generated, unverified"`*), sentiment & confidence, policy rule decision, duplicate cluster group, SLA breach risk, and status.
- **Report Detail Popup / Drawer:** Priority score breakdown, side-by-side original voice vs structured brief, AI photo verification findings, linked reports, RAG precedent evidence, Langfuse trace link, collapsible decision audit history, status updater, and escalation trigger.

### Human Review Queue
- Lists sensitive, low-confidence, reopened, disputed, escalated, and citizen-replied reports inside focused popup cards.
- Officers can **Approve**, **Override** (requires a written reason logged as `HUMAN_OFFICER`), **Request More Info** (asks citizen directly in-thread), or **Reassign** to another department.

### Supervisor SLA & Bottleneck Console
- **Live Metrics & Manual Sweep:** Refresh cached benchmarks or trigger the SLA escalation cron check (`/api/cron/sla`) on demand.
- **Department Bottlenecks:** Ranks departments by predicted breach risk, active backlog, and median (p50) / p90 resolution time vs configured SLA days.
- **Chronic Recurrence Hotspots:** Flags repeat street issues (`>= 3` reports sharing category + locality within 30 days).

### Enhanced Incident Map (React Leaflet)
- **4 Keyless Map Styles:** Floating bottom-left switcher with visual preview thumbnails for **Standard** (OpenStreetMap), **Minimal** (Esri Light Gray Canvas), **Dark** (Esri Dark Gray Canvas), and **Satellite** (Esri World Imagery).
- **Hover Preview Cards:** Hover over any dot or cluster to see a clean card right beside it with evidence photo banner, tracking ID / cluster count, category, severity, summary, location, and status (without breaking click popups or cluster count badges).
- **Collapsible Layers Panel:** Independent toggles for:
  - **Civic Reports**
  - **Marker Clustering** (150m grouped rings with count badges vs individual dots)
  - **Complaint Density Heatmap** (severity-weighted HTML5 canvas overlay)
  - **Live Traffic** (TomTom Traffic Flow raster tiles)
  - **Traffic Incidents & Road Closures** (TomTom Incidents v5 polylines & markers)
  - **Ward Boundaries** (all-India state boundaries at zoom `< 10`, lazy-loaded municipal ward polygons for **30 real Indian cities** at zoom `≥ 10`, with **Nagpur** bundled locally)
- **Click-a-Road Live Flow Inspector:** When Live Traffic is on, clicking any road highlights the segment and shows current speed, free-flow speed, speed reduction %, estimated delay, closure status, and data confidence.
- **Map Controls & Dynamic Legend:** Debounced Nominatim location search, Zoom In/Out, Reset View, Current Location, Fullscreen mode, auto-refresh every 3 minutes while traffic is active, and a legend that adapts to enabled layers.
- **Active Clusters Sidebar:** Quick list of multi-report (`2+`) hotspots for rapid triage.

### Outbox & Audit Inspection
- Live viewer for simulated **Webhook Events** (with request/response JSON payloads), **Notifications** (`MOCK_EMAIL` / `MOCK_WHATSAPP`), and **Escalations** (plus real Gmail SMTP notifications when SMTP env vars are configured).

---

## 3. Core AI, Safety & Intelligence Features

1. **5-Stage Agentic Pipeline:** `Intake → RAG → Policy Gate → Decision → Action`, every step traced with Langfuse OpenTelemetry spans.
2. **Multimodal Photo Verification:** Gemini checks uploaded photos against the complaint description and flags `MATCH`, `PARTIAL_MATCH`, `MISMATCH`, or `UNABLE_TO_VERIFY` with confidence and mismatch reasons.
3. **Case Memory (Vector RAG):** Embeds historical resolved grievances (`768`-dim vectors in PostgreSQL `pgvector`) to retrieve similar past cases as supporting evidence for officers and the policy gate.
4. **3-Factor Duplicate Clustering:** Groups reports into an `Incident` only when **semantic similarity**, **Haversine distance** (default `150m`), and **time window** (default `14 days`) all agree — configurable per category in the DB. Officers can unlink any report with an audited reason.
5. **Deterministic Policy Gatekeeper:**
   - Sensitive categories **always** go to `HUMAN_REVIEW` and **can never be auto-closed by AI** (`HTTP 403` guard).
   - Low-confidence or unknown categories always go to `HUMAN_REVIEW`.
   - No automated rejection branch exists.
6. **Holistic Priority Score:** Combines severity, urgency, and affected population; duplicate count acts only as a tiebreaker so a single critical danger outranks many minor complaints.
7. **Predictive SLA Breach Risk:** Computes a `0–1` risk score from elapsed SLA time, historical p90 resolution pressure, department backlog, and reopen count.
8. **Privacy & Identity Masking:** Contact info lives in a dedicated `CitizenIdentity` table; protected (`identity_hiding`) categories automatically scrub names, emails, and phone numbers across officer views, summaries, logs, webhooks, and notifications.
9. **Atomic Audit Trail:** Every AI decision and officer action writes an `AuditLog` record inside the same PostgreSQL transaction as the data change.
10. **Responsible AI Labelling:** AI summaries, priority scores, breach predictions, RAG matches, and photo analyses are clearly labeled `"AI-generated, unverified"`.
