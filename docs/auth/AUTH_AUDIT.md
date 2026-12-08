# Civitas Lens — Authentication & Authorization Audit

Generated during **Phase A0** (read-only audit; no application source code modified).

---

## 1. Current Authentication, Session, Cookie, Role & Demo Credential Inventory

Authentication is currently a **100% client-side demo mechanism** backed by `localStorage` and a client-written cookie, with zero server-side cryptographic verification.

| Concern | File Path | Current Behavior |
|---|---|---|
| Demo credentials, role types & client session helpers | `src/lib/auth/auth.ts` | Defines `DEMO_CREDENTIALS` (`citizen@civitas.in` / `citizen123` with role `"user"`, `admin@civitas.in` / `admin123` with role `"admin"`). `loginWithCredentials()`, `getCurrentUser()`, and `logoutUser()` read/write `localStorage` (`civitas_auth_user`), dispatch window event `civitas-auth-change` (`AUTH_CHANGE_EVENT`), and write/clear a non-HttpOnly browser cookie `civitas_role` (`document.cookie`). |
| Edge route guard (cookie-only) | `src/middleware.ts` | Reads unverified cookie `civitas_role` (`"user"` \| `"admin"`). Protects `/report`, `/my-reports`, `/profile` (note: `/my-reports` is listed twice in `isCitizenRoute`, and `config.matcher` still includes `/track/:path*` even though `src/app/track` was removed). Redirects unauthenticated visitors to `/login`, `"admin"` on citizen routes or `/` to `/dashboard`, and non-`"admin"` on `/dashboard` to `/`. |
| Login UI | `src/app/login/page.tsx` | `"use client"` page importing `DEMO_CREDENTIALS`, `getCurrentUser`, `loginWithCredentials`, `UserRole`. Features a Citizen User vs. Authority Admin switcher, pre-filled demo credentials, and 1-click demo login cards; redirects via `window.location.assign(...)`. |
| Citizen portal header & redirect | `src/components/layout/Header.tsx` | Subscribes to `AUTH_CHANGE_EVENT` via `getCurrentUser()`. Hides header on `/login` and `/dashboard`. Redirects `user?.role === "admin"` away from citizen routes to `/dashboard`. Renders profile dropdown + `SignOutConfirmModal`. |
| Sign-out confirmation modal | `src/components/ui/SignOutConfirmModal.tsx` | Presentational confirmation dialog triggered from `Header.tsx`, `src/app/profile/page.tsx`, and `src/app/dashboard/page.tsx`. |
| Citizen page client guards | `src/app/report/page.tsx`, `src/app/my-reports/page.tsx`, `src/app/profile/page.tsx` | Each runs a `useEffect` calling `getCurrentUser()` and redirects to `/login` (if missing) or `/dashboard` (if `role === "admin"`). |
| Officer dashboard client guard | `src/app/dashboard/page.tsx` | Runs a `useEffect` calling `getCurrentUser()`, redirects non-admin to `/login` or `/`, and passes `adminUser?.email \|\| adminUser?.name \|\| "officer-console"` as `userId` in `POST /api/officer/review` requests. |
| API route cookie/session checks | `src/app/api/**/route.ts` | **None.** No API route reads cookies, verifies JWTs, or calls any auth guard today. |

---

## 2. How Reports Are Currently Linked to a User

Reports are **not linked to any user account in the database**. Ownership tracking is purely browser-local.

### Prisma Schema (`prisma/schema.prisma`)
- **`Report` model** (lines 12–66):
  - Has **no** `userId` / `createdBy` / `reporterId` column.
  - Contains `clusterId`, `categoryId`, `departmentId`, `assigneeId`, `identityHidden` (`Boolean @default(false)`), and a 1-to-1 relation `citizenIdentity CitizenIdentity?`.
- **`CitizenIdentity` model** (lines 72–82):
  - Fields: `id`, `reportId` (`@unique`), `name?`, `phone?`, `email?`, `createdAt`, `updatedAt`, cascading delete on `Report`.
- **`AuditLog` model** (lines 116–130) and **`Escalation` model** (lines 253–272):
  - Have nullable `userId String?` columns used as free-form actor strings (e.g., `"officer-console"` or officer email from client).

### Runtime Linking Code
- **Submission (`src/app/report/page.tsx` lines 676–687):** Calls `POST /api/report`. Upon `success`, writes the returned `trackingRef` into browser `localStorage` (`civitas_my_reports`) via `addMyReportRef(json.data.trackingRef)` (`src/lib/auth/auth.ts` lines 140–159).
- **Citizen "My Reports" view (`src/app/my-reports/page.tsx` lines 219–226 & client filtering):** Reads `getMyReportRefs()` from `localStorage`, fetches **all** reports from `GET /api/report`, and filters client-side by `trackingRef` membership (or single tracking lookup via `fetch('/api/status?ref=...')`—note that `src/app/api/status/route.ts` currently only exports `POST`, not `GET`).
- **Consequence:** Clearing browser storage or switching devices orphans a citizen's reports, and any unauthenticated client calling `GET /api/report` receives every non-hidden-identity report in the database.

---

## 3. Route & API Protection Matrix

### App Router Pages (`src/app/**/page.tsx`)

| Page Route | File Path | Current Protection | Target Protection (Supabase Auth) | Notes |
|---|---|---|---|---|
| `/` | `src/app/page.tsx` | Public (middleware redirects `admin` cookie to `/dashboard`; calls `GET /api/report` for recent cards) | Public for citizens/guests; redirect signed-in `admin` to `/dashboard` | Needs a sanitized public community feed if `GET /api/report` becomes auth/owner-scoped. |
| `/login` | `src/app/login/page.tsx` | Public (client redirects if `getCurrentUser()` exists) | Public (redirect signed-in users based on `app_metadata.role` or `/onboarding/phone`) | Rebuilt in Phase A2–A3 (Sign up + Email OTP, Sign in, Forgot password, Google OAuth). |
| `/auth/*` | *(to be added)* | N/A | Public (OAuth callback `/auth/callback`, password recovery `/auth/reset-password`) | Handles PKCE code exchange & session cookie setting. |
| `/onboarding/phone` | *(to be added)* | N/A | Signed-in citizen only (if `!phone_verified && !phone_prompt_skipped`) | Added in Phase A4; skippable phone OTP via Twilio Verify / mock mode. |
| `/report` | `src/app/report/page.tsx` | Cookie (`civitas_role`) + client `getCurrentUser()` | Signed-in citizen (`role === "citizen"`, phone step resolved/skipped); `admin` redirected to `/dashboard` | Links created `Report.userId` to verified `user.id` server-side. |
| `/my-reports` | `src/app/my-reports/page.tsx` | Cookie (`civitas_role`) + client `getCurrentUser()` | Signed-in citizen; `admin` redirected to `/dashboard` | Fetches only reports where `Report.userId === user.id`. |
| `/profile` | `src/app/profile/page.tsx` | Cookie (`civitas_role`) + client `getCurrentUser()` | Signed-in citizen; `admin` redirected to `/dashboard` | Reads/updates `public.profiles` + Supabase password/phone state. |
| `/dashboard` | `src/app/dashboard/page.tsx` | Cookie (`civitas_role === "admin"`) + client `getCurrentUser()` | Admin only (`app_metadata.role === "admin"`); others redirected to `/` or `/login` | Officer console + map + review queue + SLA + outbox. |

### API Routes (`src/app/api/**/route.ts`)

| API Route | Methods | File Path | Current Protection | Target Protection (Supabase Auth) | Rationale / Ownership Rule |
|---|---|---|---|---|---|
| `/api/report` | `POST`, `GET` | `src/app/api/report/route.ts` | None | `POST`: `requireUser()` (citizen); `GET`: `requireUser()` (if `admin`, all reports; if `citizen`, `where: { userId: user.id }`) | Enforces server-side ownership; `/` landing page must stop relying on unrestricted `GET /api/report`. |
| `/api/public/reports` *(new or scoped)* | `GET` | *(new in Phase A6)* | N/A | Public (sanitized projection: excludes `sensitive`, `identityHidden`, `citizenIdentity`, `auditLogs`, PII) | Keeps `/` recent community showcase working without exposing citizen PII or auth-gated `GET /api/report`. |
| `/api/profile` *(new)* | `GET`, `PATCH` | *(new in Phase A4/A5)* | N/A | `requireUser()` (own `public.profiles` row only; cannot self-set `phone_verified`) | Stores name, preferences JSONB; syncs safely. |
| `/api/onboarding/phone/*` *(new)* | `POST` | *(new in Phase A4)* | N/A | `requireUser()` | Send/verify Twilio OTP (or mock) and skip prompt using service role / verified auth state. |
| `/api/extract` | `POST` | `src/app/api/extract/route.ts` | None | `requireUser()` | Used by `/report` intake flow. |
| `/api/followup` | `POST` | `src/app/api/followup/route.ts` | None | `requireUser()` | Used by `/report` interactive follow-up flow. |
| `/api/transcribe` | `POST` | `src/app/api/transcribe/route.ts` | None | `requireUser()` | Voice-to-text transcription used by `/report`. |
| `/api/upload` | `POST` | `src/app/api/upload/route.ts` | None | `requireUser()` | Evidence image upload on `/report`. |
| `/api/geocode` | `GET` | `src/app/api/geocode/route.ts` | None | `requireUser()` | Reverse/forward geocoding for `/report` and `/dashboard`. |
| `/api/status` | `POST` | `src/app/api/status/route.ts` | None (IP rate-limited) | `requireUser()` (scope lookups to `user.id` unless `admin`, or verify ownership on returned report) | Prevents cross-user PII/status enumeration. |
| `/api/grievances/[id]/confirm` | `POST` | `src/app/api/grievances/[id]/confirm/route.ts` | None | `requireUser()` + **owner check** (`existing.userId === user.id \|\| role === "admin"`) | Citizen confirms resolution of their own grievance (`ResolutionFeedbackBar.tsx`). |
| `/api/grievances/[id]/dispute` | `POST` | `src/app/api/grievances/[id]/dispute/route.ts` | None | `requireUser()` + **owner check** (`existing.userId === user.id \|\| role === "admin"`) | Citizen disputes resolution of their own grievance. |
| `/api/grievances/[id]/evidence` | `GET` | `src/app/api/grievances/[id]/evidence/route.ts` | None | `requireUser()` + (`role === "admin"` OR `report.userId === user.id`) | Exposes RAG evidence, audit logs, and Langfuse trace URL. |
| `/api/grievances/[id]/override` | `POST` | `src/app/api/grievances/[id]/override/route.ts` | None | `requireRole("admin")` | Officer policy override (`executeOfficerReview`). |
| `/api/officer/queue` | `GET` | `src/app/api/officer/queue/route.ts` | None | `requireRole("admin")` | Officer review queue (`HumanReviewPanel.tsx`). |
| `/api/officer/review` | `POST` | `src/app/api/officer/review/route.ts` | None | `requireRole("admin")` | Officer review actions (`APPROVE`, `REJECT`, `OVERRIDE`, `RESOLVE`, `REASSIGN`); derive `userId`/`actor` from verified admin user. |
| `/api/clusters` | `GET` | `src/app/api/clusters/route.ts` | None | `requireRole("admin")` | Incident cluster map & officer dashboard data. |
| `/api/clusters/config` | `GET`, `PUT` | `src/app/api/clusters/config/route.ts` | None | `requireRole("admin")` | Clustering radius/threshold configuration. |
| `/api/incidents/[id]` | `GET`, `PATCH` | `src/app/api/incidents/[id]/route.ts` | None | `requireRole("admin")` | Officer cluster detail & status/assignment mutations. |
| `/api/incidents/[id]/escalate` | `POST` | `src/app/api/incidents/[id]/escalate/route.ts` | None | `requireRole("admin")` | Officer manual cluster escalation. |
| `/api/incidents/[id]/unlink` | `POST` | `src/app/api/incidents/[id]/unlink/route.ts` | None | `requireRole("admin")` | Split/unlink report from incident cluster. |
| `/api/outbox` | `GET` | `src/app/api/outbox/route.ts` | None | `requireRole("admin")` | Officer notification & webhook outbox (`OutboxPanel.tsx`). |
| `/api/sla/bottlenecks` | `GET` | `src/app/api/sla/bottlenecks/route.ts` | None | `requireRole("admin")` | Supervisor SLA bottleneck analytics (`SupervisorPanel.tsx`). |
| `/api/cron/sla` | `GET`, `POST` | `src/app/api/cron/sla/route.ts` | None | `requireRole("admin")` OR valid `CRON_SECRET` header (for scheduled jobs) | Triggered manually from `SupervisorPanel.tsx` and potentially by external cron. |
| `/api/mock/*` | `GET`, `POST`, `PATCH` | `src/app/api/mock/{catalog/invalidate,categories,departments,grievances,grievances/[id],history/search,webhook/[mock_webhook_id]}/route.ts` | None | `GET` categories/departments: `requireUser()` (or public catalog read if needed for static views); mutations, grievances, webhook, catalog invalidate: `requireRole("admin")` (or gated in dev/demo) | Keeps `/dashboard` department selectors working for admins while preventing unauthenticated writes/enumeration. |

---

## 4. Profile & Citizen Preferences Storage Today

All profile and preference data currently lives in browser `localStorage` under key `civitas_citizen_prefs` via `getCitizenPreferences()` and `saveCitizenPreferences()` in `src/lib/auth/auth.ts` (lines 95–138):

- **Stored fields (`CitizenPreferences`):**
  - `name: string` (default `"Aarav Sharma"`)
  - `email: string` (default `"citizen@civitas.in"`)
  - `phone: string` (default `"+91 98765 43210"`)
  - `preferredLanguage: string` (default `"Auto-Detect"`)
  - `autoDetectLocation: boolean` (default `true`)
  - `autoReadBack: boolean` (default `true`)
- **UI consumers:**
  - `src/app/profile/page.tsx`: Reads/writes `CitizenPreferences`; its "Change Password" card (lines 100–133) is a client-only mock that clears inputs and says `"Password updated for this session."` without persisting anything.
  - `src/components/layout/Header.tsx`: Reads `getCurrentUser()` (not `CitizenPreferences`) for header display name/email.
  - `src/app/report/page.tsx` (line 158): Calls `getCitizenPreferences()` on mount, though the return value is currently unused in `report/page.tsx` and is not sent to `POST /api/report`.

After migration: `full_name`, `email`, `phone`, `phone_verified`, `phone_prompt_skipped`, and `preferences` (`{ preferredLanguage, autoDetectLocation, autoReadBack }`) move to `public.profiles` in Supabase Postgres (with `auth.users` as source of truth for auth email/phone/password).

---

## 5. `CitizenIdentity` and Identity Masking Flow

- **Current ingestion path (`src/app/api/report/route.ts` -> `src/lib/agents/pipeline.ts` -> `src/lib/agents/action.ts`):**
  - `POST /api/report` accepts an optional `citizenIdentity: { name?, phone?, email? }` object in the request body (Zod schema lines 44–50).
  - Currently, `src/app/report/page.tsx` (lines 639–673) omits `citizenIdentity` when posting, so user-submitted reports create no `CitizenIdentity` row unless posted programmatically (e.g. tests or `/api/mock/grievances`).
  - When `citizenIdentity` is provided, `runActionAgent` (`src/lib/agents/action.ts` lines 172–183) writes a `CitizenIdentity` row linked to `report.id`.
- **Masking & scrubbing (`src/lib/privacy/identity.ts`):**
  - `maskFieldValue()`, `maskIdentity()`, and `scrubIdentityFromText()` redact `name`, `phone`, and `email` in officer responses when `report.identityHidden === true`:
    - `serializeReportForOfficer()` (lines 133–208) strips raw `citizenIdentity` when `identityHidden === false` (wait: note lines 138–140 return `rest` without `citizenIdentity` when `!report.identityHidden`, whereas when `identityHidden === true` it returns masked `citizenIdentity` + scrubbed text across `originalText`, `structuredDescription`, `statusUpdates`, `auditLogs`, `notifications`).
    - `serializeIncidentForOfficer()` (lines 213–232), `buildMaskedWebhookPayload()` (lines 237–267), and `buildMaskedNotification()` (lines 272–302) all rely on `citizenIdentity`.
    - `getRestrictedRawCitizenIdentity()` (lines 308–340) requires `"AUTHORIZED_PRIVILEGE_OFFICER"` and writes a `RESTRICTED_IDENTITY_ACCESSED` audit log.
- **How Supabase Auth integrates cleanly (Phase A5/A6):**
  - Instead of trusting `citizenIdentity` from the client request body on `POST /api/report`, the server derives `{ name: profile.full_name, email: user.email, phone: profile.phone ?? user.phone }` from the verified session + `public.profiles` (when `user` is present) and saves `Report.userId = user.id` plus `CitizenIdentity` (or reads from profile).
  - Existing masking (`serializeReportForOfficer`, `buildMaskedNotification`, `buildMaskedWebhookPayload`, `getRestrictedRawCitizenIdentity`) continues to work seamlessly because `CitizenIdentity` is automatically populated with verified signup/profile data!

---

## 6. Current Supabase & Framework Setup

- **Framework:** Next.js `^15.0.0` (App Router under `src/app/`), React `^19.0.0`, TypeScript, Prisma `^6.0.0` (`package.json`).
- **Supabase packages:** `@supabase/supabase-js` and `@supabase/ssr` are **NOT installed** in `package.json`.
- **Environment variables:**
  - `.env.example`: Has `DATABASE_URL` and `DIRECT_URL` comments pointing to Supabase Postgres (`postgres://...supabase.com...`), **no** `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, or phone verification env vars.
  - `.env` (checked key names only): Already contains `NEXT_PUBLIC_SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY`, **but is missing `NEXT_PUBLIC_SUPABASE_URL`** (needed before Phase A1 middleware/client/server helpers can connect).
- **Supabase SQL / Migrations:** No `supabase/` directory exists in the repository yet.

---

## 7. Phase-by-Phase Plan (Phases A1–A6) & Risks

### Phase A1 — Foundation, Profiles & Middleware
- Install `@supabase/supabase-js` and `@supabase/ssr`.
- Create `src/lib/supabase/{client.ts, server.ts, middleware.ts, admin.ts}` (`admin.ts` with `import "server-only"`).
- Create `supabase/auth_setup.sql` (table `public.profiles`, signup trigger on `auth.users`, strict RLS policies preventing direct client update of `phone_verified`).
- Update `prisma/schema.prisma`: add `Profile` model mapped to `public.profiles` (without touching `auth` schema) + nullable `userId` (`@db.Uuid`) with `@@index([userId])` on `Report` (and confirm `AuditLog`/`Escalation` compatibility).
- Create `src/lib/auth/session.ts` (`getCurrentUser`, `requireUser`, `requireRole`, typed `AuthError` -> 401/403).
- Rewrite `src/middleware.ts` to refresh cookies and call `supabase.auth.getUser()` for route protection (and remove stale `/track` matcher or keep clean).
- Update `.env.example` (do not expose `SUPABASE_SERVICE_ROLE_KEY`).

### Phase A2 — `/login` Rebuild: Email Sign-Up + Email OTP, Sign-In, Forgot Password
- Rebuild `src/app/login/page.tsx` with Sign up (name, email, password, confirm password + 6-digit email OTP verification step + Gmail spam notice), Sign in (email/password + demo quick-fill / seeded buttons if enabled), and Forgot password / `/auth/reset-password`.
- Add Google OAuth button placeholder or trigger (wired in Phase A3).

### Phase A3 — Google OAuth & Callback
- Create `src/app/auth/callback/route.ts` (`exchangeCodeForSession`, role redirect vs `/onboarding/phone`).
- Wire "Continue with Google" in `src/app/login/page.tsx`.

### Phase A4 — Phone Onboarding (Twilio Verify / Mock Mode)
- Create `src/app/onboarding/phone/page.tsx` and API routes (`/api/onboarding/phone/send`, `/api/onboarding/phone/verify`, `/api/onboarding/phone/skip`) supporting explicit `PHONE_VERIFICATION_MODE=mock|twilio` logging, updating `public.profiles.phone_verified` / `phone_prompt_skipped` server-side, and enabling the middleware phone-onboarding redirect hook.

### Phase A5 — Seed Script, Profile Migration & Removal of Legacy Auth
- Create `scripts/seed-auth.ts` to create/upsert seeded demo citizen (`app_metadata.role = "citizen"`) and demo admin (`app_metadata.role = "admin"`).
- Migrate `src/app/profile/page.tsx` and `src/components/layout/Header.tsx` to Supabase Auth + `/api/profile` (`public.profiles`).
- Delete legacy `src/lib/auth/auth.ts` hardcoded credentials, `DEMO_CREDENTIALS`, `civitas_role` cookie logic, and `localStorage` report/preference keys once `Report.userId` is active.

### Phase A6 — Full API Authorization, Ownership & `CitizenIdentity` Integration
- Add `requireUser()` / `requireRole("admin")` and ownership filters across all `src/app/api/**` routes per Section 3.
- Create `/api/public/reports` (or sanitized public feed) for `src/app/page.tsx` so `/` stays public without weakening `GET /api/report`.
- Populate `Report.userId` and `CitizenIdentity` server-side from verified user + `public.profiles` in `POST /api/report`; scope `GET /api/report` and `/my-reports` to `user.id` for citizens; fix `/my-reports` lookup call (`POST /api/status` vs `GET`).

### Key Risks & Mitigations
1. **Role value mismatch (`"user"` vs `"citizen"`):** Legacy code (`src/lib/auth/auth.ts`, `src/middleware.ts`, `src/app/login/page.tsx`) uses `"user"` for citizens, whereas Supabase `app_metadata.role` uses `"citizen" | "admin"`. Must update all role checks atomically during migration and treat missing/legacy role claims carefully.
2. **Missing `NEXT_PUBLIC_SUPABASE_URL` in `.env`:** Even though `NEXT_PUBLIC_SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY` exist in `.env`, the project URL is absent and must be supplied before Phase A1 runtime verification can succeed.
3. **Landing page (`/`) dependency on `GET /api/report`:** `src/app/page.tsx` currently fetches `/api/report` unauthenticated. Locking down `GET /api/report` without creating a sanitized public feed endpoint would break the landing page's Recent Reports carousel.
4. **Prisma vs Supabase `auth` schema boundary:** Adding `Profile` (`@@map("profiles")`) and `Report.userId` (`@db.Uuid`) in Prisma must avoid adding a Prisma `@relation` directly to `auth.users`; `supabase/auth_setup.sql` handles the `auth.users` FK/trigger via SQL, and Prisma references `userId` as a plain UUID (`String? @db.Uuid`) so `prisma db push` / `prisma migrate` never touches `auth.*`.
5. **Broken `/api/status?ref=...` GET call in `src/app/my-reports/page.tsx`:** Currently `my-reports/page.tsx` calls `fetch('/api/status?ref=...')` (`GET`), while `src/app/api/status/route.ts` only implements `POST`. Should be aligned when refactoring `/my-reports` in Phase A6.
6. **Stale `/track` reference in `src/middleware.ts`:** `src/app/track` no longer exists; clean up `config.matcher` in Phase A1.
