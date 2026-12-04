# Observability & Audit Trail (`Civitas Lens x HackFusion`)

## 1. Architecture Overview

Every grievance pipeline run creates a **Langfuse trace** (`traceId` persisted on `Report.traceId`) with spans for each stage and child LLM generations, alongside transactional PostgreSQL **`AuditLog`** rows written via `writeAudit()` in `src/lib/audit/audit.ts`.

### Environment Variables

Configure these in `.env` (see `CivitasLens/.env.example`):

```env
LANGFUSE_PUBLIC_KEY=pk-lf-...
LANGFUSE_SECRET_KEY=sk-lf-...
LANGFUSE_BASE_URL=https://us.cloud.langfuse.com
# Optional alias: LANGFUSE_HOST=https://cloud.langfuse.com
# Optional: mark new traces public via SDK when supported
# LANGFUSE_PUBLIC_TRACES=false
```

- Uses Langfuse v4 OpenTelemetry ingestion (`@langfuse/tracing`, `@langfuse/otel`, `@opentelemetry/sdk-trace-base`) sending spans and generations to `POST /api/public/otel/v1/traces`.
- When `LANGFUSE_PUBLIC_KEY` or `LANGFUSE_SECRET_KEY` is missing, `src/lib/observability/langfuse.ts` logs a warning once and operates as a safe no-op without breaking requests.
- Before serverless API routes return (`/api/extract`, `/api/followup`, `/api/report`, `/api/status`), `flushLangfuse()` awaits `processor.forceFlush()` and `provider.forceFlush()`.

### Trace, Span & Generation Hierarchy

1. **Intake (`POST /api/extract`)**:
   - `startGrievanceTrace("intake-pending", ...)` creates/attaches a `traceId`.
   - `withSpan(trace, "intake-extraction", ...)` runs `extractReportWithMeta(...)`.
   - `generateJsonWithMeta` records a Langfuse `generation` (`intake-extract`) with `model`, `{ systemPrompt, userPrompt }`, parsed `output`, `latencyMs`, `validationRetry`, `attempt`, and `confidence`.
2. **Follow-up (`POST /api/followup`)**:
   - Reuses the same `traceId` from `/api/extract` and wraps `getFollowUp` in `withSpan(trace, "followup-turn-<N>", ...)`.
3. **Submission (`POST /api/report`)**:
   - Reuses `traceId` (or starts a new trace if submitted directly), wraps category/policy evaluation (`resolve-category-and-policy`), DB transaction (`persist-report-and-audit`), and clustering (`geo-clustering`).
   - Persists `Report.traceId` and writes an `AuditLog` row inside the same DB transaction (`writeAudit(..., tx)`).
4. **Status Lookup (`POST /api/status`)**:
   - Wraps `parseStatusQuery` and `generateStatusResponse` in spans on a `status-lookup-pipeline` trace.

---

## 2. Enabling a Public Share Link in Langfuse (For Judges / Incognito Testing)

To share Langfuse traces with reviewers without requiring them to sign in:

1. Open your Langfuse dashboard (`https://cloud.langfuse.com` or your `LANGFUSE_HOST`) and select your project.
2. In the left sidebar, click **Settings** (bottom left) -> **General** (or **Project Settings**).
3. Scroll to **Public Project** / **Public Access** (or open **Tracing -> Traces**, click a specific trace, and use the **Share / Make Public** toggle in the top-right action bar):
   - **Option A — Share the whole project (recommended for hackathon judging):**
     In **Settings -> General -> Public Project**, toggle **Make project public** ON (or copy the **Public Project URL**). Anyone with the link can view traces/generations in incognito read-only mode.
   - **Option B — Share individual traces automatically:**
     Open any trace in **Tracing -> Traces**, click **Share** -> toggle **Public** ON and copy the trace URL; optionally set `LANGFUSE_PUBLIC_TRACES=true` in `.env` so new traces created by `startGrievanceTrace()` include `public: true`.
4. Verify by opening the copied URL in an **Incognito / Private browser window** and confirming the trace timeline, spans, and LLM generations are visible without logging in.
