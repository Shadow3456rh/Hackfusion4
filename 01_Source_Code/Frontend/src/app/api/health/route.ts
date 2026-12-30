import { NextResponse } from "next/server";
import { prisma } from "@/lib/db/prisma";
import { resolveRustCoreConfig, rustHealthCheck } from "@/lib/rust/client";

export const dynamic = "force-dynamic";

export async function GET() {
  const startedAt = Date.now();
  let dbOk = false;
  let dbLatencyMs = 0;

  try {
    const t0 = Date.now();
    await prisma.$queryRaw`SELECT 1`;
    dbLatencyMs = Date.now() - t0;
    dbOk = true;
  } catch {
    dbOk = false;
  }

  const rustCfg = resolveRustCoreConfig();
  const rustHealth = await rustHealthCheck();
  let rustReady = false;
  if (rustHealth.ok) {
    try {
      const r = await fetch(`${rustCfg.baseUrl}/readyz`, {
        signal: AbortSignal.timeout(1500),
        cache: "no-store",
      });
      rustReady = r.ok;
    } catch {
      rustReady = false;
    }
  }

  const healthy = dbOk && (!rustCfg.enabled || rustHealth.ok);
  return NextResponse.json(
    {
      status: healthy ? "ok" : "degraded",
      timestamp: new Date().toISOString(),
      latencyMs: Date.now() - startedAt,
      db: { ok: dbOk, latencyMs: dbLatencyMs },
      rustCore: {
        enabled: rustCfg.enabled,
        ok: rustHealth.ok,
        ready: rustReady,
        version: rustHealth.version ?? null,
      },
    },
    { status: healthy ? 200 : 503 }
  );
}
