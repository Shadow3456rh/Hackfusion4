#!/bin/sh
set -e

echo "[civitas] Waiting for database connection..."

# Push schema (creates tables if missing)
npx prisma db push --skip-generate 2>&1 || true

# Seed with demo data only if DB is empty
node -e "
const { PrismaClient } = require('@prisma/client');
const p = new PrismaClient();
p.report.count().then(c => {
  if (c === 0) {
    console.log('[civitas] Empty DB â€” seeding demo data...');
    require('child_process').execSync('node node_modules/tsx/dist/esm/cli.mjs prisma/seed.ts', { stdio: 'inherit' });
  } else {
    console.log('[civitas] DB has ' + c + ' reports, skipping seed.');
  }
  return p.\$disconnect();
}).catch(e => {
  console.log('[civitas] Seed skipped:', e.message || e);
  return p.\$disconnect();
});
" 2>&1 || true

echo "[civitas] Starting Civitas Lens on port ${PORT:-3000}..."
exec node server.js
