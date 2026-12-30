import { prisma } from "@/lib/db/prisma";

export const MIN_TALUKA_RESOLVED_SAMPLES = 3;
export const BENCHMARK_CACHE_TTL_MS = 15 * 60 * 1000;

export interface SlaBenchmarkRecord {
  id: string;
  scope: "CATEGORY" | "CATEGORY_TALUKA" | string;
  benchmarkKey: string;
  category_id: string;
  category: string;
  taluka: string | null;
  department_id: string;
  sample_count: number;
  resolved_count: number;
  sla_days: number;
  median_resolution_days: number;
  p90_resolution_days: number;
  predicted_breach_rate: number;
  computedAt: Date;
}

/**
 * Continuous linear-interpolated quantile matching PostgreSQL PERCENTILE_CONT(p).
 */
export function computePercentile(sortedAsc: number[], p: number): number {
  if (sortedAsc.length === 0) return 0;
  if (sortedAsc.length === 1) return sortedAsc[0];
  const clamped = Math.min(Math.max(p, 0), 1);
  const pos = clamped * (sortedAsc.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return sortedAsc[lo];
  return sortedAsc[lo] + (pos - lo) * (sortedAsc[hi] - sortedAsc[lo]);
}

function roundDays(val: number): number {
  return Math.round(val * 100) / 100;
}

/**
 * Computes median and p90 resolution days per category and per (category, taluka)
 * directly from HistoricalGrievance rows in PostgreSQL and caches results in HistoricalSlaBenchmark.
 */
export async function refreshSlaBenchmarks(): Promise<SlaBenchmarkRecord[]> {
  const [historyRows, categories] = await Promise.all([
    prisma.historicalGrievance.findMany({
      select: {
        category_id: true,
        category: true,
        department_id: true,
        broad_location_taluka: true,
        submission_date: true,
        resolution_date: true,
        sla_days: true,
      },
    }),
    prisma.category.findMany({
      select: {
        category_id: true,
        category: true,
        responsible_department_id: true,
        sla_days: true,
      },
    }),
  ]);

  const catMetaById = new Map(categories.map((c) => [c.category_id, c]));

  type Bucket = {
    category_id: string;
    category: string;
    department_id: string;
    taluka: string | null;
    sla_days: number;
    sample_count: number;
    durations: number[];
  };

  const catBuckets = new Map<string, Bucket>();
  const talukaBuckets = new Map<string, Bucket>();

  for (const row of historyRows) {
    const meta = catMetaById.get(row.category_id);
    const slaDays = meta?.sla_days ?? row.sla_days ?? 7;
    const deptId = meta?.responsible_department_id ?? row.department_id;
    const durationDays =
      row.resolution_date && row.submission_date
        ? Math.max(
            0,
            (row.resolution_date.getTime() - row.submission_date.getTime()) /
              (24 * 60 * 60 * 1000)
          )
        : null;

    let catBucket = catBuckets.get(row.category_id);
    if (!catBucket) {
      catBucket = {
        category_id: row.category_id,
        category: meta?.category ?? row.category,
        department_id: deptId,
        taluka: null,
        sla_days: slaDays,
        sample_count: 0,
        durations: [],
      };
      catBuckets.set(row.category_id, catBucket);
    }
    catBucket.sample_count += 1;
    if (durationDays !== null) {
      catBucket.durations.push(durationDays);
    }

    const taluka = row.broad_location_taluka?.trim();
    if (taluka) {
      const talKey = `${row.category_id}::${taluka}`;
      let talBucket = talukaBuckets.get(talKey);
      if (!talBucket) {
        talBucket = {
          category_id: row.category_id,
          category: meta?.category ?? row.category,
          department_id: deptId,
          taluka,
          sla_days: slaDays,
          sample_count: 0,
          durations: [],
        };
        talukaBuckets.set(talKey, talBucket);
      }
      talBucket.sample_count += 1;
      if (durationDays !== null) {
        talBucket.durations.push(durationDays);
      }
    }
  }

  const now = new Date();
  const recordsToUpsert: Array<{
    scope: "CATEGORY" | "CATEGORY_TALUKA";
    benchmarkKey: string;
    category_id: string;
    category: string;
    taluka: string | null;
    department_id: string;
    sample_count: number;
    resolved_count: number;
    sla_days: number;
    median_resolution_days: number;
    p90_resolution_days: number;
    predicted_breach_rate: number;
    computedAt: Date;
  }> = [];

  for (const b of catBuckets.values()) {
    const sorted = [...b.durations].sort((a, c) => a - c);
    const resolvedCount = sorted.length;
    const median = resolvedCount > 0 ? roundDays(computePercentile(sorted, 0.5)) : b.sla_days;
    const p90 = resolvedCount > 0 ? roundDays(computePercentile(sorted, 0.9)) : b.sla_days;
    const breached = sorted.filter((d) => d > b.sla_days).length;
    const breachRate =
      resolvedCount > 0 ? Math.round((breached / resolvedCount) * 1000) / 1000 : 0;

    recordsToUpsert.push({
      scope: "CATEGORY",
      benchmarkKey: `CAT:${b.category_id}`,
      category_id: b.category_id,
      category: b.category,
      taluka: null,
      department_id: b.department_id,
      sample_count: b.sample_count,
      resolved_count: resolvedCount,
      sla_days: b.sla_days,
      median_resolution_days: median,
      p90_resolution_days: p90,
      predicted_breach_rate: breachRate,
      computedAt: now,
    });
  }

  for (const b of talukaBuckets.values()) {
    if (b.durations.length < MIN_TALUKA_RESOLVED_SAMPLES || !b.taluka) {
      continue;
    }
    const sorted = [...b.durations].sort((a, c) => a - c);
    const resolvedCount = sorted.length;
    const median = roundDays(computePercentile(sorted, 0.5));
    const p90 = roundDays(computePercentile(sorted, 0.9));
    const breached = sorted.filter((d) => d > b.sla_days).length;
    const breachRate = Math.round((breached / resolvedCount) * 1000) / 1000;

    recordsToUpsert.push({
      scope: "CATEGORY_TALUKA",
      benchmarkKey: `CAT_TAL:${b.category_id}:${b.taluka}`,
      category_id: b.category_id,
      category: b.category,
      taluka: b.taluka,
      department_id: b.department_id,
      sample_count: b.sample_count,
      resolved_count: resolvedCount,
      sla_days: b.sla_days,
      median_resolution_days: median,
      p90_resolution_days: p90,
      predicted_breach_rate: breachRate,
      computedAt: now,
    });
  }

  // Persist into cached HistoricalSlaBenchmark table in batches
  const batchSize = 20;
  for (let i = 0; i < recordsToUpsert.length; i += batchSize) {
    const chunk = recordsToUpsert.slice(i, i + batchSize);
    await Promise.all(
      chunk.map((item) =>
        prisma.historicalSlaBenchmark.upsert({
          where: { benchmarkKey: item.benchmarkKey },
          create: item,
          update: {
            category: item.category,
            department_id: item.department_id,
            sample_count: item.sample_count,
            resolved_count: item.resolved_count,
            sla_days: item.sla_days,
            median_resolution_days: item.median_resolution_days,
            p90_resolution_days: item.p90_resolution_days,
            predicted_breach_rate: item.predicted_breach_rate,
            computedAt: item.computedAt,
          },
        })
      )
    );
  }

  return prisma.historicalSlaBenchmark.findMany({
    orderBy: [{ scope: "asc" }, { category_id: "asc" }, { taluka: "asc" }],
  });
}

/**
 * Loads cached SLA benchmarks, refreshing from HistoricalGrievance if empty or stale.
 */
export async function getCachedSlaBenchmarks(
  forceRefresh = false
): Promise<SlaBenchmarkRecord[]> {
  if (!forceRefresh) {
    const existing = await prisma.historicalSlaBenchmark.findMany({
      orderBy: [{ scope: "asc" }, { category_id: "asc" }, { taluka: "asc" }],
    });
    if (existing.length > 0) {
      const latest = existing.reduce(
        (max, r) => (r.computedAt > max ? r.computedAt : max),
        existing[0].computedAt
      );
      if (Date.now() - latest.getTime() < BENCHMARK_CACHE_TTL_MS) {
        return existing;
      }
    }
  }

  return refreshSlaBenchmarks();
}

export function matchBenchmark(
  benchmarks: SlaBenchmarkRecord[],
  categoryId: string | null | undefined,
  locationText?: string | null
): SlaBenchmarkRecord | null {
  if (!categoryId) return null;
  const loc = (locationText || "").toLowerCase();

  if (loc) {
    const talukaMatch = benchmarks.find(
      (b) =>
        b.scope === "CATEGORY_TALUKA" &&
        b.category_id === categoryId &&
        b.taluka &&
        loc.includes(b.taluka.toLowerCase())
    );
    if (talukaMatch) return talukaMatch;
  }

  return (
    benchmarks.find(
      (b) => b.scope === "CATEGORY" && b.category_id === categoryId
    ) ?? null
  );
}
