# Civitas Lens — HackFusion 4.0 Extensions Implementation Plan

Concise, phased roadmap covering **4-Role RBAC**, the **Officer Portal**, **Admin workflow upgrades**, and **Extensions 01–07** on top of the existing **Next.js 15 App Router + Prisma/Supabase PostgreSQL + internal Rust sidecar (`services/rust-core/`)** stack.

> **Core Constraints:** Preserve existing architecture, Supabase Auth, citizen reporting UX, visual palette, IDs, evidence, and audit history. Additive SQL migrations only (`prisma/migrations_manual/`); never touch Supabase's `auth` schema or reset the database. Server-side authorization everywhere (`supabase.auth.getUser()` + `app_metadata.role`).

---

## 1. Baseline & Gap Classification

| Area | Status | Existing Foundation | Key Gap |
| --- | --- | --- | --- |
| **Extension 01 — Live Policy & Schema** | **Implemented** | `src/lib/policy/*`, `/api/policies/*`, `PolicyManagementPanel`, `OfficerPoliciesPanel`, `PolicyMissingInfoCard`, `tests/extension01-policy-engine.test.ts` (8/8 passing) | Verify under 4-role RBAC, concurrent publishes, and officer assignment compatibility |
| **4-Role RBAC** (`CITIZEN`, `OFFICER`, `ADMIN`, `SUPER_ADMIN`) | **Partial** | `src/lib/auth/{roles,session,middleware-rules}.ts` (3 roles: `citizen`, `officer`, `superadmin`; legacy `admin` mapped to `superadmin`) | Split `ADMIN` vs `SUPER_ADMIN`; add account status checks, Rust authz middleware, Super Admin Account Management |
| **Officer Portal** (`/officer`) | **Missing** | `/dashboard` currently serves both staff roles | Build citizen-styled `/officer` portal (Assigned Reports, Notifications, Profile; no admin sidebar/KPIs) |
| **Admin Workflow Upgrades** | **Partial / Missing** | `/dashboard`, `HumanReviewPanel`, `SupervisorPanel`, `/api/report`, `/api/incidents/*` | Officer assignment/reassignment, real-time overview sync, backend Rejected filter, remove manual Escalate button |
| **Extension 02 — Adversarial Inputs & Prompt Injection** | **Partial** | `services/rust-core/src/{privacy,intake_rules,status}.rs`, `src/lib/ai/*`, Langfuse tracing | Untrusted input & RAG isolation, structured output + server-side action authz, sanitized security audit feed |
| **Extension 03 — Dept Dependencies & Hand-Off Loops** | **Missing** | Single `departmentId`/`assigneeId` on `Report`, `WebhookEvent` | Multi-dept `WorkOrder` DAG, cycle check, auto-unlock, transfer loop detector & senior escalation |
| **Extension 04 — Field Verification & Anti-Spoofing** | **Partial** | `services/rust-core/src/media.rs` (EXIF strip, pHash, blur/blank), `src/lib/ai/image-analysis.ts` | Before/after repair verification, crop/reuse/GPS checks, verification states, slider UI, no self-approval |
| **Extension 05 — Silent Citizens & Poor Connectivity** | **Partial** | `MissingInfoRequest`, `OfficerInfoRequestCard`, `Notification` | Account-isolated IndexedDB auto-drafts, offline queue + DB `idempotencyKey`, silent-citizen reminder engine |
| **Extension 06 — Recurring Hotspots & Root Causes** | **Partial** | `services/rust-core/src/geo.rs`, `src/lib/geo/cluster.ts`, `src/lib/sla/benchmarks.ts`, RAG | Post-repair recurrence vs duplicate cluster separation, grounded cross-category root causes, preventive inspections |
| **Extension 07 — Reopening & Missed-Deadline Escalation** | **Partial** | `services/rust-core/src/sla.rs`, `src/app/api/grievances/[id]/dispute/route.ts`, `SupervisorPanel` | 4-level escalation ladder, exactly-once triggers, shared Rust simulated clock, single-ID timeline |

---

## 2. Four-Role Experience & Access Matrix

| Capability | `CITIZEN` | `OFFICER` (`/officer`) | `ADMIN` (`/dashboard`) | `SUPER_ADMIN` (`/dashboard`) |
| --- | :---: | :---: | :---: | :---: |
| Create complaints / resume offline drafts | Own | — | — | — |
| View & update reports | Own only | **Assigned only** (no registry) | Operational registry + Rejected filter | Full registry + Rejected filter |
| Assign / reassign departments & officers | — | — | Allow | Allow |
| Upload repair evidence & submit completion | — | Assigned work orders | Review (no self-approve) | Review |
| Human review & operational status updates | Confirm / dispute | Progress / remarks / info req | Allow | Allow |
| Real-time overview statistics | — | — | Operational (no SLA console) | Full system-wide |
| Supervisor SLA console & escalation config | Own countdown | Assigned deadlines | **Blocked (`403`)** | Allow |
| Live Policy Engine (`V1→V2→V3→V4`, rollback) | Read schema | Read active only | Read active/versions only | **Full control** |
| Admin account management & credential reset | — | — | **Blocked (`403`)** | **Allow** |
| Simulated clock & local demo controls | — | — | **Blocked (`403`)** | **Allow (local mode)** |

---

## 3. Phased Execution Roadmap (Phases 0–13)

| Phase | Role / Focus | Key DB (`prisma/migrations_manual/`) | Backend (Rust `services/rust-core/src/` & Next API) | Frontend Touchpoints | Verification Gate |
| --- | --- | --- | --- | --- | --- |
| **0 — Baseline** | Architect | Validate existing schema & row counts | `cargo test`, inspect existing routes & Rust modules | `tsc --noEmit`, `eslint`, isolated `next build` | Clean baseline report + classify official PDF once attached |
| **1 — 4-Role RBAC** | Security | `Profile` fields: `isActive`, `departmentId`, `jurisdiction`, `lastLoginAt`, `escalationRank`; `SecurityEvent` / `AdminAuditLog` | Split `ADMIN` vs `SUPER_ADMIN` in `roles.ts`, `session.ts`, `middleware-rules.ts`; Rust authz guard; `/api/admin/accounts` (Supabase Admin API invite, deactivate, reset, protect last active `SUPER_ADMIN`) | Super Admin **Admin Management** tab; login redirects (`/`, `/officer`, `/dashboard`) | Auth/authz tests across all 4 roles, deactivation, last-superadmin guard, `403` checks |
| **2 — Officer Portal & Admin UX** | Product / FE | `ReportAssignment` history table; `Report` indexes for status/assignee/rejection | `/api/officer/assigned`, `/api/admin/assign`, SSE / Supabase Realtime overview feed (`GET /api/overview/stream` + fallback poll), backend `includeRejected=false` default on `/api/report` | New citizen-styled `/officer` (Assigned Reports, Notifications, Profile); assignment UI + workload badge in `/dashboard`; Rejected filter; remove manual **Escalate** button | E2E assignment/revocation, live overview sync without refresh, Rejected pagination, mobile `/officer` check |
| **3 — Ext 01 Verification** | Rust / QA | None expected (reuse existing policy tables) | Verify `publishPolicyVersion`, `rollbackPolicyVersion`, concurrent lock/idempotency, officer assignment compatibility | Verify `PolicyManagementPanel` restricted to `SUPER_ADMIN`, `OfficerPoliciesPanel` read-only | Re-run `tests/extension01-policy-engine.test.ts` + concurrent publish & 4-role RBAC tests |
| **4 — Ext 02 Prompt Injection** | Security | `SecurityEvent` table (sanitized, PII-free) | `services/rust-core/src/security.rs` (untrusted delimiters, injection scoring, PII scrub); strict Zod output + server-side action authorization; isolate RAG context; mask Langfuse/logs | Sanitized Security Events view inside System Activity / Audit tab (Admin/Super Admin) | Injection suite: genuine grievance preserved, privileged actions blocked, zero PII leakage |
| **5 — Ext 03 Work Orders & Loops** | Workflow / Rust | `WorkOrder`, `WorkOrderDependency`, `DepartmentTransfer` | `services/rust-core/src/workflow.rs` (DAG cycle check, auto-unlock, transfer loop detection → senior assignment); `/api/work-orders/*`; block parent closure while required tasks open | Admin dependency graph + transfer history; Officer assigned work order view; Citizen simplified dept progress | Parallel tasks, blocked→ready unlock, cycle rejection, loop stop & senior escalation tests |
| **6 — Ext 04 Field Verification** | CV / Rust | `RepairVerification` table linked to `WorkOrder` / `Report` | Extend `services/rust-core/src/media.rs` (SHA-256 exact reuse, pHash/crop similarity, GPS distance, optional EXIF check without false fraud); semantic before/after compare; states (`PLAUSIBLE_REPAIR`, `SUSPICIOUS_EVIDENCE`, `INSUFFICIENT_EVIDENCE`, `LOCATION_MISMATCH`, `HUMAN_REVIEW_REQUIRED`); block self-approval | Officer repair upload + remarks; Admin before/after comparison slider + checklist + human review actions | Permitted test photos: plausible, duplicate, cropped, GPS mismatch, missing EXIF → uncertainty |
| **7 — Ext 05 Offline & Silent Citizens** | Reliability | `Report.idempotencyKey` (`@unique`); `CitizenReminder` table | Atomic idempotent `POST /api/report` (one grievance, trackingRef, work orders, attachments, notifications); configurable reminder job; cancel on citizen reply; urgent silence → human review (never auto-close) | Account-isolated IndexedDB auto-drafts + offline queue in `/report`; Resume Draft, Offline indicator, Pending Submissions & Retry; `Awaiting Citizen Response` status | Refresh/reopen draft recovery, account isolation, duplicate retry = 1 DB row, reminder lifecycle |
| **8 — Ext 06 Hotspots & Root Causes** | Geo / Data | `RecurrencePattern`, `PreventiveInspection` linked to `WorkOrder` | Extend `services/rust-core/src/geo.rs` + `src/lib/geo/cluster.ts` (post-repair recurrence vs ongoing cluster, cross-category correlation); grounded insights referencing real DB IDs only + explicit uncertainty; approve/dismiss inspection API | Incident Map hotspot layer + historical timeline + root-cause panel; inspection approval → work order (Super Admin analytics, Admin operational view w/o SLA console) | Cluster vs recurrence test, valid reference IDs check, preventive inspection work order creation |
| **9 — Ext 07 Escalation & Clock** | Workflow / Rust | `EscalationEvent` (`@unique` trigger key), `ClockState` (local demo) | Shared Rust clock trait (`services/rust-core/src/clock.rs`) used by SLA & reminders; 4-level ladder (`Duty Officer → Supervisor → Senior Officer → Human Intervention Required`); exactly-once dispute/deadline escalation; preserve original `createdAt` & prior deadlines; revoke stale access | Super Admin local simulated clock controls (`+1h`, `+24h`, custom, jump to next deadline, reset); full single-ID escalation timeline | Dispute reopen, single-level escalation, duplicate worker idempotency, stale event guard, Admin `403` on SLA console |
| **10 — Cross-Feature Integration** | Integration | None unless gap found | Audit interactions (policy × assignment, offline × policy, reassignment × evidence/notifications, deps × verification, silence × reminders, deactivation × sessions, rejected × live stats) | Verify synchronized state across Citizen, Officer, Admin, Super Admin portals | End-to-end multi-role scenario matrix |
| **11 — Performance & Reliability** | SRE | Missing query indexes | Bounded concurrency, pooling, pagination, N+1 fixes, request limits, rate limits, timeouts, retries/backoff, `/healthz` & `/readyz`, no long txns over external APIs | Debounced realtime updates, lightweight overview payloads | Localhost bounded load test (RPS, avg/p95 latency, error rate, 0 duplicates, sync delay — measured only) |
| **12 — Demo Support** | Integration | Isolated `isDemoFixture` flag | Super Admin local-only demo trigger & safe reset endpoints running real workflows (no mocked results) | Lightweight local Demo Controls panel separate from operational tabs | Execute full reproducible demo walkthrough + reset |
| **13 — Final QA & Docs** | QA / Docs | Final migration dry-run check | Full `cargo test`, unit/integration/authz/privacy/concurrency/failure tests | `tsc --noEmit`, `eslint`, isolated `NODE_ENV=production npm run build`, responsive checks | Update `README.md`, create `EXTENSIONS.md` and `IMPLEMENTATION_STATUS.md` |

---

## 4. Open Prerequisites & Migration Notes

1. **Official Extensions PDF not yet in repo:** Only [extension_prompt.md](file:///Users/yash/Desktop/Hackfusion4/extension_prompt.md) (Extension 01) exists in the workspace right now. Attach the official HackFusion 4.0 Extensions PDF before Phase 0 sign-off so any PDF-specific rules/fixtures for Extensions 02–07 are verified directly against the source of truth.
2. **Legacy `admin` role mapping:** Currently `demo.admin@civitaslens.local` is seeded as `superadmin` (`app_metadata.role = "superadmin"`). When splitting `ADMIN` vs `SUPER_ADMIN` in Phase 1, keep `demo.admin` as `SUPER_ADMIN` (or provision a separate `DEMO_OPS_ADMIN_*` account) so no existing login loses access.
3. **Node 20 WebSocket quirk:** Running `npm run auth:seed` inside the current Node 20 container needs `NODE_OPTIONS="--experimental-websocket"` (or preload `ws`); note this in `README.md` or add a clean `ws` transport in `scripts/seed-auth.ts` during Phase 1.
