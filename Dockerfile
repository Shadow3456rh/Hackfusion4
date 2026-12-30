# ── Stage 1: Install dependencies ──
FROM node:20-alpine AS deps
WORKDIR /app
COPY 01_Source_Code/Frontend/package.json 01_Source_Code/Frontend/package-lock.json* ./
COPY 01_Source_Code/Frontend/prisma ./prisma/
RUN npm ci

# ── Stage 2: Build the app ──
FROM node:20-alpine AS builder
WORKDIR /app
ENV DATABASE_URL="postgresql://dummy:dummy@localhost:5432/dummy"
COPY --from=deps /app/node_modules ./node_modules
COPY 01_Source_Code/Frontend/ .

# Generate Prisma client
RUN npx prisma generate

# Pre-check tsx availability for seed execution
RUN npx tsx --tsconfig tsconfig.json -e "console.log('tsx ok')" 2>/dev/null || true

# Build Next.js (standalone output)
RUN npm run build

# ── Stage 3: Production runner ──
FROM node:20-alpine AS runner
WORKDIR /app

RUN apk add --no-cache openssl libc6-compat

ENV NODE_ENV=production
ENV HOSTNAME=0.0.0.0
ENV PORT=3000

RUN addgroup --system --gid 1001 nodejs && \
    adduser --system --uid 1001 nextjs

# Copy standalone server + static assets
COPY --from=builder /app/.next/standalone ./
COPY --from=builder /app/.next/static ./.next/static
COPY --from=builder /app/public ./public

# Copy prisma schema, seed, and engine binaries
COPY --from=builder /app/prisma ./prisma
COPY --from=builder /app/node_modules/.prisma ./node_modules/.prisma
COPY --from=builder /app/node_modules/@prisma ./node_modules/@prisma
COPY --from=builder /app/node_modules/prisma ./node_modules/prisma
COPY --from=builder /app/node_modules/tsx ./node_modules/tsx
COPY --from=builder /app/node_modules/esbuild ./node_modules/esbuild

# Entrypoint script
COPY 01_Source_Code/Frontend/docker-entrypoint.sh ./docker-entrypoint.sh
RUN chmod +x ./docker-entrypoint.sh

# Create uploads dir
RUN mkdir -p /app/public/uploads && \
    chown -R nextjs:nodejs /app

USER nextjs
EXPOSE 3000

ENTRYPOINT ["./docker-entrypoint.sh"]
