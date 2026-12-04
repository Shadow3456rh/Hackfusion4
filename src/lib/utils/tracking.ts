import { prisma } from "@/lib/db/prisma";

/**
 * Generate tracking reference: CL-YYYY-<REGIONCODE>-<5-digit sequence>
 */
export async function generateTrackingRef(): Promise<string> {
  const year = new Date().getFullYear();
  const regionCode = process.env.CITY_CODE || process.env.DISTRICT_CODE || "CIV";

  const count = await prisma.report.count({
    where: {
      createdAt: {
        gte: new Date(`${year}-01-01T00:00:00.000Z`),
      },
    },
  });

  const sequence = String(count + 1).padStart(5, "0");
  return `CL-${year}-${regionCode}-${sequence}`;
}
