# Database — PostgreSQL + pgvector + Supabase + Prisma

This directory contains the database schema, seed data script, manual SQL migrations, and Supabase configuration for **Civitas Lens**.

## Contents
- `prisma/schema.prisma` — Canonical reference copy of the Prisma data model (synchronized with `../Frontend/prisma/schema.prisma` which Prisma CLI executes during builds).
- `prisma/seed.ts` — Idempotent database seeding script for departments, categories, and historical grievances.
- `prisma/migrations_manual/` — Manual SQL migration scripts (e.g., extensions, indexes, policy/feedback tables).
- `supabase/` — Supabase SQL/RLS/auth helper configurations.

## Non-Negotiable Schema Rules
- **Supabase Auth is the single source of identity.** Prisma **never** creates, alters, or drops tables in Supabase's `auth` schema. User records are referenced by UUID only.
- User roles live in Supabase `app_metadata.role` (`"citizen"`, `"officer"`, `"admin"`, `"superadmin"`).
- Vector similarity search uses PostgreSQL `pgvector` embeddings stored separately from raw citizen PII.

## Sync & Seed Commands (run from `../Frontend/`)
```bash
npx prisma generate
npx prisma db push
npm run db:seed
npm run auth:seed
```
