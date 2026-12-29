#!/bin/sh
set -e

echo "[civitas-dev] Preparing Prisma client..."
npx prisma generate

if [ "${AUTO_DB_PUSH:-false}" = "true" ]; then
  echo "[civitas-dev] Syncing database schema..."
  npx prisma db push --skip-generate 2>&1 || true
fi

echo "[civitas-dev] Starting Next.js dev server with hot reload on port ${PORT:-3000}..."
exec npm run dev -- --hostname 0.0.0.0 --port "${PORT:-3000}"
