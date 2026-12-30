import { prisma } from "@/lib/db/prisma";
import { rustPostJson } from "@/lib/rust/client";

let cachedOffsetMs = 0;
let cacheExpiresAt = 0;

export async function getClockOffsetMs(forceRefresh = false): Promise<number> {
  if (!forceRefresh && Date.now() < cacheExpiresAt) {
    return cachedOffsetMs;
  }
  try {
    const row = await prisma.clockState.findUnique({ where: { id: "default" } });
    cachedOffsetMs = row ? Number(row.offsetMs) : 0;
  } catch {
    cachedOffsetMs = 0;
  }
  cacheExpiresAt = Date.now() + 1_000;
  return cachedOffsetMs;
}

export async function getEffectiveNow(forceRefresh = false): Promise<Date> {
  const offset = await getClockOffsetMs(forceRefresh);
  return new Date(Date.now() + offset);
}

export async function setClockOffsetMs(
  offsetMs: number,
  actor?: { userId?: string | null; email?: string | null }
) {
  const safeOffset = Math.max(-365 * 86_400_000, Math.min(365 * 86_400_000, Math.round(offsetMs)));
  await prisma.clockState.upsert({
    where: { id: "default" },
    create: {
      id: "default",
      offsetMs: BigInt(safeOffset),
      updatedById: actor?.userId ?? null,
      updatedBy: actor?.email ?? null,
    },
    update: {
      offsetMs: BigInt(safeOffset),
      updatedById: actor?.userId ?? null,
      updatedBy: actor?.email ?? null,
    },
  });
  cachedOffsetMs = safeOffset;
  cacheExpiresAt = Date.now() + 1_000;

  // Best-effort sync to internal Rust shared clock
  await rustPostJson("/v1/clock/advance", { setOffsetMs: safeOffset }).catch(() => null);

  return {
    offsetMs: safeOffset,
    effectiveNow: new Date(Date.now() + safeOffset),
    simulated: safeOffset !== 0,
  };
}

export async function advanceClockMs(
  deltaMs: number,
  actor?: { userId?: string | null; email?: string | null }
) {
  const current = await getClockOffsetMs(true);
  return setClockOffsetMs(current + deltaMs, actor);
}

export async function resetClock(
  actor?: { userId?: string | null; email?: string | null }
) {
  return setClockOffsetMs(0, actor);
}
