# Civitas Lens — HackFusion 4.0 Extensions Guide

This document summarizes **4-Role RBAC**, the **Officer Portal**, **Admin workflow upgrades**, and **Extensions 01–07** implemented on top of the existing Next.js 15 App Router + Prisma/Supabase PostgreSQL + internal Rust sidecar (`services/rust-core/`) architecture.

> **Source-of-Truth Note:** No official HackFusion 4.0 Extensions PDF was attached in the workspace (only `extension_prompt.md` covering Extension 01 was present). All Extension 02–07 implementations use real DB persistence and isolated test fixtures without fabricating official challenge-supplied definitions.

---

## 1. Four-Role Architecture & Permissions

Identity and roles are resolved strictly server-side from verified Supabase Auth (`supabase.auth.getUser()` → `app_metadata.role`) and enforced in **both** Next.js middleware/route handlers and the internal Rust authorization module (`services/rust-core/src/authz.rs` → `POST /v1/authz/check`).

| Capability | `CITIZEN` | `OFFICER` (`/officer`) | `ADMIN` (`/dashboard`) | `SUPER_ADMIN` (`/dashboard`) |
| --- | :---: | :---: | :---: | :---: |
| Submit complaints / resume offline drafts | Own | — | — | — |
| View/update reports | Own only | **Assigned only** (no registry) | Operational registry + Rejected filter | Full registry + Rejected filter |
| Assign/reassign departments & officers | — | — | Allow | Allow |
| Work orders & repair evidence submission | Simplified progress | Assigned tasks + upload | Manage / review (no self-approve) | Manage / review |
| Real-time overview SSE (`/api/overview/stream`) | — | — | Operational counts only | Full system-wide |
| Supervisor SLA console & sweeps | Own countdown | Assigned deadlines | **Blocked (`403`)** | **Allow** |
| Live Policy Engine (`V1→V2→V3→V4`, rollback) | Read schema | Read active only | Read active/versions only | **Full control** |
| Admin/Officer account management | — | — | **Blocked (`403`)** | **Allow** |
| Simulated clock & local demo controls | — | — | **Blocked (`403`)** | **Allow (local mode)** |

Legacy `"superadmin"` normalizes to `"super_admin"`. Deactivated accounts (`public.profiles.is_active = false`) fail closed with `403`. The last active `super_admin` cannot be deactivated or demoted, and users cannot change their own role.

---

## 2. Extensions 01–07 Summary

### Extension 01 — Live Policy and Schema Changes
- **Engine:** `src/lib/policy/{types,validator,engine}.ts`
- **Tables:** `PolicyVersion`, `PolicySchemaField`, `GrievancePolicyApplication`, `MissingInfoRequest`, `PolicyAuditLog`
- **APIs:** `GET /api/policies/{active,schema,versions,audit}`, `POST /api/policies/{validate,publish,rollback}`, `GET/POST /api/grievances/[id]/missing-info`
- **Features:** Strict sequential versioning (`V1 → V2 → V3 → V4`), idempotent publish replay, atomic DB transaction (changed categories + batched `updateMany`/`createMany`), SLA recalculation from original `createdAt`, dynamic form fields (`text`, `number`, `date`, `dropdown`, `location`, `boolean`), missing-info prompts, immutable rollback, stale `ReportAssignment` revocation on department reassignment.

### Extension 02 — Adversarial Inputs & Prompt Injection
- **Rust:** `services/rust-core/src/security.rs` (`POST /v1/security/analyze`)
- **TS:** `src/lib/security/prompt-guard.ts`, wired into `extract.ts`, `rag.ts`, `pipeline.ts`, `langfuse.ts`
- **Tables / API / UI:** `SecurityEvent`, `GET /api/security/events` (`requireAdmin`), sanitized **Security Events** panel inside `OutboxPanel.tsx`
- **Features:** Detects English/Hinglish prompt injection, privilege escalation, delimiter breakout, SQL-like payloads, and PII exfiltration; strips adversarial segments while **preserving genuine civic complaints**; fences untrusted citizen/RAG inputs; scrubs PII from logs and Langfuse traces; blocks unauthorized AI-proposed actions server-side.

### Extension 03 — Department Dependencies & Hand-Off Loops
- **Rust:** `services/rust-core/src/workflow.rs` (`POST /v1/workflow/dag-evaluate`, `POST /v1/workflow/loop-detect`)
- **TS:** `src/lib/workflow/work-orders.ts`, closure guard in `src/lib/grievances/status-transition.ts`
- **Tables:** `WorkOrder`, `WorkOrderDependency`, `DepartmentTransfer`
- **APIs / UI:** `GET/POST /api/work-orders`, `PATCH /api/work-orders/[id]`, `POST /api/work-orders/[id]/transfer`, `WorkOrdersSection.tsx` in `/dashboard`, simplified progress pills in `/my-reports`
- **Features:** Parallel tasks, Kahn's algorithm cycle rejection, automatic `BLOCKED → READY` unlocking, prevents starting blocked tasks, prevents closing parent grievance while required tasks remain incomplete (`409`), stops zero-progress ping-pong/cyclic transfers and escalates to a senior officer.

### Extension 04 — Field Verification & Anti-Spoofing
- **Rust:** `services/rust-core/src/media.rs` (`POST /v1/media/verify-repair`)
- **TS:** `src/lib/verification/repair-verifier.ts`
- **Tables / APIs / UI:** `RepairVerification`, `GET/POST /api/repair-verifications`, `POST /api/repair-verifications/[id]/review`, interactive before/after comparison slider in `RepairVerificationSection.tsx`
- **Features:** Exact SHA-256 reuse detection, 64-bit pHash + 5-region cropped reuse detection, Haversine GPS consistency (`> 300m` → `LOCATION_MISMATCH`), blur/blank quality check, missing EXIF treated strictly as uncertainty (never automatic fraud), and **anti-self-approval** enforced via Rust authz (`403`).

### Extension 05 — Silent Citizens & Poor Connectivity
- **Client Store:** `src/lib/offline/draft-store.ts` (account-isolated IndexedDB `civitas_lens_offline_v1`) wired into `src/app/report/page.tsx`
- **Backend:** `Report.idempotencyKey` (`@unique`), `CitizenReminder`, `src/lib/reminders/silent-citizen.ts`, `POST /api/reminders/run`
- **Features:** Auto-saved account-isolated drafts with **Resume Draft**, offline indicator & pending queue with auto/manual retry, `AUTH_EXPIRED` handling, DB-enforced idempotent submission (zero duplicates on retry), 24h/72h reminders cancelled on citizen reply/missing-info submit, urgent silent cases (`severity >= 4 || safetyRisk`) routed to Human Review after 48h — **never auto-closed on silence**.

### Extension 06 — Recurring Hotspots & Possible Root Causes
- **TS / API / UI:** `src/lib/intelligence/recurrence.ts`, `GET /api/intelligence/recurrence`, `POST /api/admin/inspections`, `RecurrenceInsightsPanel.tsx` (in `/dashboard` Incident Map tab)
- **Tables:** `RecurrencePattern`, `PreventiveInspection`
- **Features:** Separates duplicate reports inside one ongoing cluster from independent recurring post-repair incidents, cross-category infrastructure correlation, grounded real DB references only (no fabricated IDs), explicit uncertainty notes, Approve (creates linked `WorkOrder`) / Dismiss with reason.

### Extension 07 — Reopening & Missed-Deadline Escalation
- **Rust:** `services/rust-core/src/clock.rs` (`GET /v1/clock/now`, `POST /v1/clock/advance`, `POST /v1/clock/reset`, `GET /readyz`)
- **TS / API / UI:** `src/lib/clock/sim-clock.ts`, `GET/POST /api/clock`, `src/lib/escalation/engine.ts`, `SimulatedClockControls.tsx` (inside Super Admin-only `SupervisorPanel.tsx`), Escalation Timeline in `/dashboard` drawer
- **Tables:** `EscalationEvent` (`@unique triggerKey`), `ClockState`
- **Features:** 4-level escalation ladder (`1 Duty Officer → 2 Supervisor → 3 Senior Officer → 4 Human Intervention Required`), exactly-once triggers on citizen dispute & missed SLA deadlines, stale-deadline guard, infinite-escalation cap, prior deadline preservation, immediate old-officer revocation, OS-safe simulated clock (`+1h`, `+24h`, custom, jump to next deadline, reset).

---

## 3. Verification & Test Commands

```bash
# Rust unit tests (29 tests)
cd services/rust-core && cargo test --no-default-features

# Typecheck, lint & custom test suites inside running civitas-lens container
docker compose -f docker-compose.dev.yml exec -T civitas-lens sh -c "
  npx tsc --noEmit && npm run lint &&
  npx tsx --conditions=react-server tests/wave1-rbac-officer-admin.test.ts &&
  npx tsx --conditions=react-server tests/wave2-ext02-03-04.test.ts &&
  npx tsx --conditions=react-server tests/wave3-ext05-06-07.test.ts &&
  npx tsx --conditions=react-server tests/phase10-cross-feature-integration.test.ts &&
  npx tsx --conditions=react-server tests/phase11-perf-benchmark.ts &&
  npx tsx tests/extension01-policy-engine.test.ts
"

# Isolated production Next.js build
docker compose -f docker-compose.dev.yml run --rm --no-deps -e NODE_ENV=production --entrypoint "" civitas-lens sh -c "npx prisma generate && npm run build"
```

---

## 4. Demo Walkthrough (Local Mode)
1. **Super Admin** (`DEMO_ADMIN_EMAIL`): Sign in at `/login` → `/dashboard`:
   - **Settings → Local Extension Demo Fixtures**: click **Seed Demo Scenarios** to create isolated `isDemoFixture=true` reports exercising DAG dependencies, silent urgent citizen, and prompt-injection logging.
   - **Admin Accounts**: invite staff via Supabase Auth, deactivate/activate, or trigger secure password resets.
   - **Supervisor SLA**: use **Simulated Clock Controls** (`+1h`, `+24h`, `Jump Next Deadline`, `Reset`) with **Run SLA & reminders** enabled.
   - **Policy & Configuration**: edit department routing/SLA/schema fields, dry-run validate, publish `V2`, or roll back.
   - **Settings → Reset Demo Data & Clock** cleans only isolated demo fixtures when done.
2. **Officer** (`DEMO_OFFICER_EMAIL`): Sign in → routed to `/officer` (citizen-styled Assigned Reports, Notifications, Profile; blocked from `/dashboard` and SLA console).
3. **Citizen** (`DEMO_CITIZEN_EMAIL`): Sign in → `/report` (auto-saved IndexedDB drafts, offline queue, dynamic policy schema) and `/my-reports` (missing-info follow-up, simplified departmental progress, dispute reopening).

---

## 5. Known Limitations
- **Official Extensions PDF missing:** No PDF was attached in the repo; Extension 02–07 scenarios are verified via unit/integration tests and isolated demo fixtures.
- **Node 20 WebSocket notice:** Running `npm run auth:seed` on Node 20 requires `NODE_OPTIONS="--experimental-websocket"` due to `@supabase/realtime-js`.
- **Pre-existing Supabase S3 upload issue:** `POST /api/upload` XML parse error with the external bucket is unrelated to Extensions 01–07.
- **Remote Supabase latency:** Atomic policy migration transactions use a `120s` timeout and batched `updateMany`/`createMany` writes to stay resilient against high remote RTT.
