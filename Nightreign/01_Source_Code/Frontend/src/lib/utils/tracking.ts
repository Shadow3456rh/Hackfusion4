import { prisma } from "@/lib/db/prisma";

/**
 * Generate tracking reference: CL-YYYY-<REGIONCODE>-<5-digit sequence>
 */
export async function generateTrackingRef(offset = 0): Promise<string> {
  const year = new Date().getFullYear();
  const regionCode = process.env.CITY_CODE || process.env.DISTRICT_CODE || "CIV";
  const prefix = `CL-${year}-${regionCode}-`;

  const [count, latest] = await Promise.all([
    prisma.report.count({
      where: {
        createdAt: {
          gte: new Date(`${year}-01-01T00:00:00.000Z`),
        },
      },
    }),
    prisma.report.findFirst({
      where: {
        trackingRef: {
          startsWith: prefix,
        },
      },
      orderBy: { trackingRef: "desc" },
      select: { trackingRef: true },
    }),
  ]);

  const match = latest?.trackingRef.match(/(\d+)$/);
  const latestSeq = match ? Number.parseInt(match[1], 10) : 0;
  const base = Math.max(count, Number.isFinite(latestSeq) ? latestSeq : 0);
  const sequence = String(base + 1 + offset).padStart(5, "0");
  return `${prefix}${sequence}`;
}
