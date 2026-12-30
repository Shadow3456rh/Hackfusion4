# Installation & Setup Guide — Civitas Lens (Team Nightreign)

This guide covers running **Civitas Lens** using **Docker Compose (recommended)** or **local development**, seeding the database and demo accounts, connecting the optional Telegram citizen bot, and running verification checks.

---

## Prerequisites

- **Docker Desktop / Docker Engine** with Compose v2 (recommended), **OR**:
- **Node.js 20+** and **npm 10+**
- **Rust 1.80+ / Cargo** (only if building `01_Source_Code/Backend/` outside Docker)
- **Python 3.11+** (only if running PyO3 ML worker outside Docker)
- A **Supabase project** (PostgreSQL 16 + `pgvector` + Auth + optional S3 bucket) **or** the bundled local PostgreSQL service in `docker-compose.yml`.

See [`Requirements.txt`](Requirements.txt) for exact package versions.

---

## Option A: Run with Docker Compose (Recommended)

### 1. Configure Environment Variables
Copy `.env.example` to `.env` inside `Nightreign/01_Source_Code/Other_Files/` and fill in your credentials (see [`Environment_Configuration.md`](Environment_Configuration.md)):

```bash
cp Nightreign/01_Source_Code/Other_Files/.env.example Nightreign/01_Source_Code/Other_Files/.env
```

> **Security:** Never commit `.env` to Git. It is excluded by `.gitignore`.

### 2. Development Mode (Hot Reload + Rust Core + ML Shadow Mode)
```bash
docker compose -f Nightreign/01_Source_Code/Other_Files/docker-compose.dev.yml up --build
```
- Next.js Web App: `http://localhost:3000`
- Rust Core + PyO3 ML (internal): `http://rust-core:4100/healthz`

*(Optional: add `--profile local-db` if you want a local `pgvector/pgvector:pg16` database container on port `5432`.)*

### 3. Production Mode (Standalone Next.js + Local Postgres + Rust Core)
```bash
docker compose -f Nightreign/01_Source_Code/Other_Files/docker-compose.yml up --build
```
- Automatically runs `prisma db push` and seeds initial data if the DB is empty via `docker-entrypoint.sh`.

### 4. Validate Docker Compose Configs Without Starting
```bash
docker compose -f Nightreign/01_Source_Code/Other_Files/docker-compose.yml config --quiet
docker compose -f Nightreign/01_Source_Code/Other_Files/docker-compose.dev.yml config --quiet
```

---

## Option B: Local Setup (Without Docker)

### 1. Configure Supabase SQL (First-Time Only)
Run the SQL setup files from `Nightreign/01_Source_Code/Database/supabase/` in your Supabase SQL Editor to create `public.profiles`, signup triggers, and RLS policies.

### 2. Install Frontend Dependencies & Sync Prisma
```bash
cd Nightreign/01_Source_Code/Frontend
cp ../Other_Files/.env.example .env
# Fill in required values in .env

npm ci
npx prisma generate
npx prisma db push
```

### 3. Seed Demo Data & Auth Accounts
```bash
npm run db:seed
npm run auth:seed
```
- `db:seed` loads departments, categories, and historical grievances from the bundled CSV files.
- `auth:seed` idempotently creates demo citizen, officer, and admin accounts using `DEMO_*` environment variables.

### 4. Start the Dev Server
```bash
npm run dev
```
Open `http://localhost:3000`.

### 5. (Optional) Start Rust Core + PyO3 ML Locally
```bash
cd ../Backend
RUST_CORE_PORT=4100 RUST_INTERNAL_SECRET=dev-rust-internal-secret-change-in-prod cargo run --release
```
Set `RUST_CORE_ENABLED=true` and `RUST_CORE_URL=http://localhost:4100` in `Frontend/.env`.

---

## Optional Addons

### Citizen Telegram Bot (`@civitaslens_bot`)
Set `TELEGRAM_BOT_TOKEN` in `.env`, then run from `Nightreign/01_Source_Code/Frontend/` (or inside the running `civitas-lens` container):
```bash
# Long polling (local development)
NODE_OPTIONS="--conditions=react-server" npx tsx scripts/telegram-poll.ts

# Webhook mode (production HTTPS URL)
NODE_OPTIONS="--conditions=react-server" npx tsx scripts/telegram-set-webhook.ts
```

### Official Policy Bundles (`V2`, `V3`, `V4`)
The official CSV policy bundles are stored in `Nightreign/01_Source_Code/Other_Files/HackFusion_Policy_Updates 2/`. They can be imported through the **Superadmin Dashboard → Policy & Configuration** UI (do **not** import `policy_cases.csv` — it is test data only).

---

## Verification & Testing

```bash
cd Nightreign/01_Source_Code/Frontend

# TypeScript static check
npx tsc --noEmit

# Production build check
npm run build

# Run a sample test suite (requires .env for DB/auth integration suites)
npx tsx tests/geo-cluster.test.ts
npx tsx tests/policy-csv-bundle.test.ts
NODE_OPTIONS="--conditions=react-server" npx tsx tests/telegram-bot.test.ts
```

See [`../04_Test_Cases/Test_Cases.pdf`](../04_Test_Cases/Test_Cases.pdf) for the full list of 30 automated test suites.
