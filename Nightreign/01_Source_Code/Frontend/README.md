# Frontend — Next.js 15 App Router Web Application

This directory contains the complete **Civitas Lens** Next.js 15 (React 19, TypeScript, Tailwind CSS) application.

> **Why API routes live here:** Next.js App Router requires UI pages (`src/app/**/page.tsx`), REST API route handlers (`src/app/api/**`), shared libraries (`src/lib/`), `prisma/`, and `package.json` to live under a single Next.js project root so `@/` path aliases, server actions, Prisma generation, and `npm run build` work cleanly.

## Key Subdirectories
- `src/app/` — App Router pages (Citizen Portal, Report, Track, My Reports, Officer/Admin/Superadmin Dashboard) and API routes (`src/app/api/**`).
- `src/components/` — Reusable UI components, Leaflet Incident Map with Ward Boundaries & Live TomTom Traffic, Policy Management Panel, and Feedback cards.
- `src/lib/` — Multi-agent AI pipeline, policy versioning engine (`V1–V4`), Supabase Auth/S3 clients, Rust core HTTP client, PII masking, and Citizen Telegram Bot (`src/lib/telegram/`).
- `prisma/` — Active Prisma schema, seed script, and manual SQL migrations used by Docker and `npm run build`.
- `scripts/` — Auth seeding, embeddings backfill, Telegram bot runners (`telegram-poll.ts`, `telegram-set-webhook.ts`), and policy bundle utilities.
- `tests/` — 30 automated test suites covering Auth/RBAC, Policy Engine, Clustering, SLA, Rust parity, ML shadow mode, S3, SMTP, and Telegram bot.
- `public/` — Static assets, civic imagery, and Telegram bot branding.

## Quick Build / Check
```bash
npm ci
npx prisma generate
npx tsc --noEmit
npm run build
```
