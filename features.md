# Civitas Lens — Project Features

Civitas Lens is an **Agentic AI Grievance Redressal System** built with Next.js (App Router), TypeScript, Tailwind CSS, Prisma + PostgreSQL (`pgvector`), Google Gemini (with Ollama fallback), and Langfuse OpenTelemetry tracing.

---

## Part 1: The 6 Core Agentic Capabilities

Each inbound grievance executes a traced multi-agent pipeline (`Intake -> RAG -> Policy -> Decision -> Action`) implemented in [`src/lib/agents/pipeline.ts`](src/lib/agents/pipeline.ts).

### 01. Conversational Intake (Multimodal & Multilingual)
- **Voice & Text Input:** Web Speech API hook ([`src/lib/voice/useSpeechRecognition.ts`](src/lib/voice/useSpeechRecognition.ts)) and auto-detection ([`src/lib/ai/detectLanguage.ts`](src/lib/ai/detectLanguage.ts)) supporting Marathi (`mr-IN`), Hindi (`hi-IN`), English (`en-IN`), Hinglish/code-mixed speech, and other Indian languages.
- **Structured Extraction & Tone Preservation:** [`src/lib/agents/intake.ts`](src/lib/agents/intake.ts), [`src/lib/ai/extract.ts`](src/lib/ai/extract.ts), and [`src/lib/ai/followup.ts`](src/lib/ai/followup.ts) extract `category_id` (injected dynamically from the DB `Category` catalog at runtime), `description` (plus Hindi/Marathi versions), `location` (taluka + coordinates + Nominatim geocoding fallback), `urgency`, `missing_details[]`, `confidence`, and emotion metadata while preserving the citizen's verbatim voice (`citizenVoiceSummary`).
- **One-at-a-Time Clarification & Citizen Confirmation Gate:** Asks targeted follow-up questions only for missing details and requires explicit citizen review and confirmation before final submission in both [`/report`](src/app/report/page.tsx) and [`/chat`](src/app/chat/page.tsx).

### 02. Safety & Policy Enforcement Gatekeeper
- **DB Category Master as Source of Truth:** All categories, SLAs, responsible departments, default assignees, `sensitive`, `identity_hiding`, `auto_resolution_allowed`, and `policy_note` flags come from PostgreSQL ([`src/lib/catalog/categories.ts`](src/lib/catalog/categories.ts)) — zero data-specific hardcoding.
- **Deterministic Policy Gate:** [`src/lib/agents/policy.ts`](src/lib/agents/policy.ts) and [`src/lib/grievances/policy.ts`](src/lib/grievances/policy.ts) evaluate category flags + `POLICY_CONFIDENCE_THRESHOLD` in code (LLM only supplies confidence and rationale):
  - Unknown category or confidence below threshold -> `HUMAN_REVIEW`
  - `sensitive = true` -> mandatory `HUMAN_REVIEW` (`RULE_SENSITIVE`)
  - `identity_hiding = true` -> enables `identityHidden` PII masking across all surfaces
  - `auto_resolution_allowed = true` + high confidence + RAG precedent support -> `AUTO_RESOLVE` (still disputable by citizen)
  - No automated rejection branch (`REJECTED` throws an error; worst outcome is `HUMAN_REVIEW`).
- **Hard Sensitive Non-Auto-Close Guard:** [`src/lib/grievances/status-transition.ts`](src/lib/grievances/status-transition.ts) (`transitionStatus`) enforces across every API route, tool, and script that `AI_SYSTEM` can **never** set `RESOLVED` or `CLOSED` on any report whose category has `sensitive = true` (`HTTP 403`).

### 03. Case Memory (Vector RAG over Historical Grievances)
- **Dense Embeddings + `pgvector` Retrieval:** [`scripts/embed-history.ts`](scripts/embed-history.ts) embeds all `800` `HistoricalGrievance` rows using `gemini-embedding-001` (`768` dimensions) into PostgreSQL `pgvector` (with cosine similarity fallback over JSON vectors).
- **Top-k Precedent Retrieval:** [`src/lib/agents/rag.ts`](src/lib/agents/rag.ts) retrieves top-k similar past cases (`grievance_id`, `similarity`, `category`, `resolution_text`, `resolution_actor`, `ai_auto_closed`, `days_to_resolve`, `citizen_feedback`).
- **Supporting Evidence Only:** Precedents inform the Policy Agent and Officer Evidence Panel ([`/api/grievances/[id]/evidence`](src/app/api/grievances/%5Bid%5D/evidence/route.ts)), never auto-applied. Historical `ai_auto_closed = true && sensitive = true` cases are surfaced strictly as do-not-copy warnings.

### 04. Duplicate Detection & Multi-Factor Grouping (Zero Silent Drops)
- **Configurable 3-Factor Agreement:** [`src/lib/geo/cluster.ts`](src/lib/geo/cluster.ts) and [`src/lib/geo/cluster-config.ts`](src/lib/geo/cluster-config.ts) group reports into an `Incident` cluster **only when all 3 agree**:
  1. **Semantic similarity:** cosine similarity of report embeddings (`textEmbedding`) >= threshold
  2. **Geographic proximity:** Haversine distance (`src/lib/geo/distance.ts`) <= `radiusMeters`
  3. **Temporal proximity:** timestamp difference <= `timeWindowDays`
- **Per-Category Runtime Configuration:** `ClusterConfig` table + [`/api/clusters/config`](src/app/api/clusters/config/route.ts) allows tuning radius, time window, and semantic similarity per category without code edits.
- **Explainable Links, Audited Unlink & Fan-Out:** Stores `clusterSemanticScore`, `clusterGeoScore` (`clusterGeoDistanceMeters`), `clusterTimeScore` (`clusterTimeHoursGap`), and `clusterLinkReason` per report; officers can **Unlink** reports ([`/api/incidents/[id]/unlink`](src/app/api/incidents/%5Bid%5D/unlink/route.ts)) with an audited `HUMAN_OFFICER` log; every grievance keeps its own `trackingRef` and receives individual notifications on cluster status fan-out ([`/api/incidents/[id]`](src/app/api/incidents/%5Bid%5D/route.ts)).

### 05. Predictive Intelligence & Proactive SLA Alerts
- **Historical Resolution Benchmarks:** [`src/lib/sla/benchmarks.ts`](src/lib/sla/benchmarks.ts) computes continuous median (p50) and p90 resolution days + historical breach rates per `category_id` and per `(category_id, broad_location_taluka)` from `HistoricalGrievance` and caches them in `HistoricalSlaBenchmark`.
- **Numeric `breachRisk` (`0–1`) Prediction:** [`src/lib/sla/predictor.ts`](src/lib/sla/predictor.ts) evaluates `0.45 × elapsedRatioVsSLA + 0.30 × historicalP90Pressure + 0.15 × deptBacklogPressure + 0.10 × reopenPenalty` (with an early-warning boost before `slaDueAt`), plus **Chronic Recurrence** detection (`>= 3` reports sharing category + locality within 30 days).
- **Scheduled Sweep & Supervisor Escalation:** Executes at submission ([`src/lib/agents/action.ts`](src/lib/agents/action.ts)) and via [`/api/cron/sla`](src/app/api/cron/sla/route.ts) ([`src/lib/sla/cron-runner.ts`](src/lib/sla/cron-runner.ts)), raising pre-deadline escalations, `ESCALATION_TRIGGERED` webhooks, and supervisor alerts with strict deduplication against existing `OPEN` escalations.
- **Bottleneck Insights:** [`/api/sla/bottlenecks`](src/app/api/sla/bottlenecks/route.ts) ranks departments and categories by predicted breach rate, backlog, and median/p90 vs configured `sla_days`.

### 06. Real-World Action Tools (Audited & Mock-Safe)
Implemented under [`src/lib/agents/tools/`](src/lib/agents/tools/index.ts), each running inside a Langfuse span (`withSpan`) and writing an atomic `AuditLog` row:
1. **`assign_department`** ([`assign_department.ts`](src/lib/agents/tools/assign_department.ts)): resolves `responsible_department_id` and `default_assignee` from `Category`, validates `Department.jurisdiction_mapping` against taluka, and sets `slaDueAt`.
2. **`update_status`** ([`update_status.ts`](src/lib/agents/tools/update_status.ts)): routes transitions through `transitionStatus` and fires `WORK_ORDER_ROUTED` / `WORK_ORDER_RESOLVED` webhooks on routed/resolved transitions.
3. **`send_webhook`** ([`send_webhook.ts`](src/lib/agents/tools/send_webhook.ts)): dispatches only to the internal loopback receiver [`/api/mock/webhook/[mock_webhook_id]`](src/app/api/mock/webhook/%5Bmock_webhook_id%5D/route.ts) ([`src/lib/mock/webhook-receiver.ts`](src/lib/mock/webhook-receiver.ts)), blocks delivery when `is_real_contact = true`, masks PII when `identityHidden = true`, and persists `WebhookEvent` request/response payloads.
4. **`send_notification`** ([`send_notification.ts`](src/lib/agents/tools/send_notification.ts)): writes simulated `MOCK_EMAIL` and `MOCK_WHATSAPP` templates to the `Notification` outbox (`isRealContact = false`, PII masked when `identityHidden = true`).
5. **`raise_escalation`** ([`raise_escalation.ts`](src/lib/agents/tools/raise_escalation.ts)): creates an `Escalation` record, flags the report & incident, and fires the `ESCALATION_TRIGGERED` webhook.

---

## Part 2: Complete List of Project Features

### A. Citizen-Facing Portals & Experience
- **Landing Showcase (`/`)** ([`src/app/page.tsx`](src/app/page.tsx)): Interactive overview explaining multimodal voice capture, clustering, and redressal workflow.
- **Conversational Chat Portal (`/chat`)** ([`src/app/chat/page.tsx`](src/app/chat/page.tsx)): Single chat shell driving both grievance submission and status tracking with voice selector (`mr-IN`, `hi-IN`, `en-IN`, `auto`), quick prompt chips in Marathi/Hindi/English, GPS pin button, inline Citizen Confirmation Gate, and live Resolve Confirm/Dispute cards.
- **6-Step Guided Reporting Wizard (`/report`)** ([`src/app/report/page.tsx`](src/app/report/page.tsx)): Structured `Speak -> Analyze -> Details -> Location -> Review -> Done` workflow with profanity masking preview, editable fields, TTS Read-Aloud playback, photo upload ([`/api/upload`](src/app/api/upload/route.ts)), reverse geocoding ([`/api/geocode`](src/app/api/geocode/route.ts)), and printable confirmation.
- **My Reports Hub (`/my-reports`)** ([`src/app/my-reports/page.tsx`](src/app/my-reports/page.tsx)): Status/date/search filtering, grid/list view, 4-stage visual progress bar, slide-over timeline drawer, and printable PDF report modal.
- **Live Report Tracker (`/track`)** ([`src/app/track/page.tsx`](src/app/track/page.tsx)): Lookup by `CL-...` tracking ID or natural-language multilingual chat assistant ([`/api/status`](src/app/api/status/route.ts)), disambiguation picker for multiple matches, live timeline showing `AI_SYSTEM` vs `HUMAN_OFFICER` actor badges, and resolution feedback loop.
- **Citizen Confirm / Dispute Loop** ([`ResolutionFeedbackBar.tsx`](src/components/ui/ResolutionFeedbackBar.tsx)):
  - **Confirm** ([`/api/grievances/[id]/confirm`](src/app/api/grievances/%5Bid%5D/confirm/route.ts)): final closure (`CLOSED`) via `transitionStatus` (strictly rejecting `AI_SYSTEM` closure on `sensitive = true` categories).
  - **Dispute** ([`/api/grievances/[id]/dispute`](src/app/api/grievances/%5Bid%5D/dispute/route.ts)): reopens to `REOPENED`, increments `disputeCount` (+1), sets `needsManualReview = true`, dispatches `WORK_ORDER_REOPENED` webhook, logs audit row, and returns the report to the Human Review queue.
- **Profile & Preferences (`/profile`)** ([`src/app/profile/page.tsx`](src/app/profile/page.tsx)) & **Role-Aware Auth (`/login`)** ([`src/app/login/page.tsx`](src/app/login/page.tsx), [`src/lib/auth/auth.ts`](src/lib/auth/auth.ts), [`src/middleware.ts`](src/middleware.ts)): Protects `/dashboard` for Authority/Admin accounts and citizen routes for Citizen accounts.
- **1-Page Printable A4 Report Modal** ([`PrintableReport.tsx`](src/components/ui/PrintableReport.tsx)): Print-ready official grievance summary, citizen voice, location, photos, and timeline.

### B. Authority Command Dashboard (`/dashboard`)
Implemented across [`src/app/dashboard/page.tsx`](src/app/dashboard/page.tsx) and modular dashboard components:
- **Executive Overview Tab:** KPI cards, 7d/30d/90d trend chart (Recharts), **Needs Immediate Attention** panel (high priority, unassigned, ageing, chronic recurrence, and high predictive SLA risk), **Priority Incidents** list, and **Compact Incident Map**.
- **Notification Center Bell:** Slide-over header popover with **New Reports** and **Priority Alerts** tabs (surfacing escalations, severity `>= 4`, high `breachRisk`, and chronic recurrence) + 30s background polling.
- **Reports Registry Tab:** Multi-parameter filtering (status, severity, category, subcategory, department, date range, area, assignment, clustered vs individual) and queue columns showing **AI Summary (`AI-generated, unverified`)**, **Sentiment & Confidence**, **Policy Decision & Rule Reason**, **Duplicate Group**, **SLA Risk** (with formula tooltip), and **Status**.
- **Human Review Queue Tab** ([`HumanReviewPanel.tsx`](src/components/dashboard/HumanReviewPanel.tsx), [`/api/officer/queue`](src/app/api/officer/queue/route.ts), [`/api/officer/review`](src/app/api/officer/review/route.ts), [`/api/grievances/[id]/override`](src/app/api/grievances/%5Bid%5D/override/route.ts)): Lists `HUMAN_REVIEW`, `UNDER_REVIEW`, `REOPENED`, disputed, and escalated cases with **Approve**, **Override** (requires explicit reason >= 3 chars, logged as `HUMAN_OFFICER`), and **Reassign** (against live DB departments).
- **Supervisor SLA & Bottleneck Tab** ([`SupervisorPanel.tsx`](src/components/dashboard/SupervisorPanel.tsx)): On-demand `Refresh Cache` and `Run SLA Check (/api/cron/sla)` triggers, **Pending Escalations**, **Department Bottleneck Insights** table, **Worst Categories (Median / p90 vs SLA)**, and **Chronic Recurrence Hotspots**.
- **Interactive GIS Incident Map Tab:** Leaflet map plotting clustered halos (`2+` reports) and individual report points, active clusters list, and filters.
- **Outbox Tab** ([`OutboxPanel.tsx`](src/components/dashboard/OutboxPanel.tsx), [`/api/outbox`](src/app/api/outbox/route.ts)): Live inspection of mock **Webhook Events** (`requestPayload` + `responsePayload`), simulated **Notifications** (`MOCK_EMAIL` / `MOCK_WHATSAPP`), and **Escalations**.
- **Incident Detail Drawer:** Priority Score card with formula tooltip, AI Cluster Summary (`AI-generated, unverified`), side-by-side citizen voice vs authority brief, Evidence Photos, **Linked Citizen Reports** with 3-factor cluster scores + **Unlink** button + profanity reveal toggle, **Evidence Panel** (`policyReason`, `policy_note`, `confidence`, `Langfuse Trace ↗`, retrieved historical RAG cases), **Activity Timeline** (with AI vs Human actor badges), and footer **Update** / **Escalate** actions.

### C. Responsible AI, Privacy, Observability & Auditability
- **Holistic Priority Scoring** ([`src/lib/grievances/priority.ts`](src/lib/grievances/priority.ts)): `Priority Score = (severity × 10) × urgency (1.0–2.2) × affected-population factor (1.0–2.0)`; report count acts strictly as a tiebreaker so high-severity single reports always outrank low-severity clusters.
- **`"AI-generated, unverified"` Labelling:** Consistently applied across AI summaries, safety risk badges, priority score, `breachRisk` predictions, RAG evidence, and tracking chat bubbles in the UI and APIs.
- **Identity Isolation & Masking** ([`src/lib/privacy/identity.ts`](src/lib/privacy/identity.ts)): Citizen contact info (`name`, `phone`, `email`) for `CitizenIdentity` is stored in a restricted table; for `identity_hiding = true` categories, PII is masked/scrubbed across `serializeReportForOfficer`, `serializeIncidentForOfficer`, webhooks, notifications, outbox, audit metadata, and cluster summaries.
- **Transactional Audit Trail** ([`src/lib/audit/audit.ts`](src/lib/audit/audit.ts)): Every AI pipeline stage, tool execution, dispute/confirm transition, review/override/reassign, SLA alert, and cluster unlink writes an `AuditLog` row (`AI_SYSTEM` or `HUMAN_OFFICER` + `userId`) inside the same PostgreSQL transaction as the state mutation.
- **Langfuse OpenTelemetry Observability** ([`src/lib/observability/langfuse.ts`](src/lib/observability/langfuse.ts)): One root trace per grievance with per-stage spans and child LLM generations (logging model, prompts, output, latency, retries), pre-response `flushLangfuse()`, safe no-op fallback if keys are omitted, and `buildLangfuseTraceUrl` deep links.

### D. Data Layer, Mock Backend & Verification Infrastructure
- **Generic CSV Seed & Catalog APIs** ([`prisma/seed.ts`](prisma/seed.ts), [`src/lib/csv/parseCsv.ts`](src/lib/csv/parseCsv.ts)): Idempotent upsert loader reading CSV paths via env/directory discovery; paired with [`/api/mock/categories`](src/app/api/mock/categories/route.ts), [`/api/mock/departments`](src/app/api/mock/departments/route.ts), [`/api/mock/history/search`](src/app/api/mock/history/search/route.ts), [`/api/mock/catalog/invalidate`](src/app/api/mock/catalog/invalidate/route.ts), [`/api/mock/grievances`](src/app/api/mock/grievances/route.ts), and [`/api/mock/grievances/[id]`](src/app/api/mock/grievances/%5Bid%5D/route.ts).
- **LLM Provider Abstraction & Rate Limiting** ([`src/lib/ai/llm.ts`](src/lib/ai/llm.ts), [`src/lib/utils/rateLimit.ts`](src/lib/utils/rateLimit.ts)): Zod schema validation with automatic retry, Gemini primary + Ollama fallback, unified text & embedding generation, API rate limiting, and automatic parent `.env` loading in [`next.config.ts`](next.config.ts).
- **Automated Test Suite (`tests/`):** Covers audit transaction atomicity (`audit-transaction.test.ts`), CSV catalog & policy gate (`catalog-and-policy.test.ts`), pipeline & masking (`policy.test.ts`), 9 sensitive non-auto-close paths (`sensitive-paths.test.ts`), 5 action tools & outbox fan-out (`tools-action.test.ts`), dispute/confirm/override/queue/evidence (`dispute-queue-evidence.test.ts`), predictive SLA/cron/bottlenecks (`sla-breach.test.ts`), 3-factor semantic+geo+time clustering & unlink (`geo-cluster.test.ts`, `semantic-clustering.test.ts`), priority ranking (`priority-and-labels.test.ts`), live extraction (`ai-extract.test.ts`), and 5 demo scenarios (`demo-scenarios.test.ts`).
