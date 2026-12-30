import { Prisma, PrismaClient } from "@prisma/client";
import {
  generateEmbeddingsBatch,
  getEmbeddingConfig,
} from "../src/lib/ai/llm";

const prisma = new PrismaClient({
  datasources: {
    db: {
      url: process.env.DIRECT_URL || process.env.DATABASE_URL,
    },
  },
});

export function formatHistoryTextForEmbedding(row: {
  category: string;
  subcategory: string;
  complaint_text: string;
}): string {
  return `[${row.category} - ${row.subcategory}] ${row.complaint_text}`;
}

async function hasPgVector(): Promise<boolean> {
  try {
    await prisma.$executeRawUnsafe(`CREATE EXTENSION IF NOT EXISTS vector`);
  } catch {
    // Ignore if extension creation lacks permissions; check below
  }
  try {
    const rows = await prisma.$queryRawUnsafe<Array<{ extname: string }>>(
      `SELECT extname FROM pg_extension WHERE extname = 'vector'`
    );
    return rows.length > 0;
  } catch {
    return false;
  }
}

async function main() {
  const force = process.argv.includes("--force");
  const cfg = getEmbeddingConfig();
  const pgvectorReady = await hasPgVector();

  console.log(
    `Embedding configuration: provider=${cfg.provider}, model=${cfg.model}, dimensions=${cfg.dimensions}, pgvector=${pgvectorReady}`
  );

  const allCount = await prisma.historicalGrievance.count();
  let rowsToEmbed: Array<{
    grievance_id: string;
    category: string;
    subcategory: string;
    complaint_text: string;
  }> = [];

  if (force) {
    rowsToEmbed = await prisma.historicalGrievance.findMany({
      orderBy: { grievance_id: "asc" },
      select: {
        grievance_id: true,
        category: true,
        subcategory: true,
        complaint_text: true,
      },
    });
  } else if (pgvectorReady) {
    rowsToEmbed = await prisma.$queryRaw<
      Array<{
        grievance_id: string;
        category: string;
        subcategory: string;
        complaint_text: string;
      }>
    >`
      SELECT "grievance_id", "category", "subcategory", "complaint_text"
      FROM "HistoricalGrievance"
      WHERE "embedding" IS NULL OR "embeddingModel" IS DISTINCT FROM ${cfg.model}
      ORDER BY "grievance_id" ASC
    `;
  } else {
    rowsToEmbed = await prisma.historicalGrievance.findMany({
      where: {
        OR: [
          { embeddingJson: null },
          { embeddingModel: { not: cfg.model } },
        ],
      },
      orderBy: { grievance_id: "asc" },
      select: {
        grievance_id: true,
        category: true,
        subcategory: true,
        complaint_text: true,
      },
    });
  }

  console.log(
    `Total history rows: ${allCount} | Rows needing embedding: ${rowsToEmbed.length} | Already embedded (skipped): ${allCount - rowsToEmbed.length}`
  );

  if (rowsToEmbed.length === 0) {
    const embeddedRows = pgvectorReady
      ? await prisma.$queryRaw<Array<{ cnt: bigint }>>`
          SELECT COUNT(*) AS cnt FROM "HistoricalGrievance" WHERE "embedding" IS NOT NULL
        `
      : [{ cnt: BigInt(await prisma.historicalGrievance.count({ where: { embeddingJson: { not: null } } })) }];
    console.log(`Embedded count in DB: ${Number(embeddedRows[0]?.cnt ?? 0)}`);
    return;
  }

  const batchSize = 50;
  let embeddedNow = 0;

  for (let i = 0; i < rowsToEmbed.length; i += batchSize) {
    const batch = rowsToEmbed.slice(i, i + batchSize);
    const texts = batch.map(formatHistoryTextForEmbedding);
    const res = await generateEmbeddingsBatch(texts, {
      provider: cfg.provider,
      model: cfg.model,
      dimensions: cfg.dimensions,
      maxAttempts: 6,
      timeoutMs: 30_000,
    });

    if (pgvectorReady) {
      const valueRows = batch.map((row, idx) => {
        const vec = res.embeddings[idx];
        const vecLiteral = `[${vec.join(",")}]`;
        const vecJson = JSON.stringify(vec);
        return Prisma.sql`(${row.grievance_id}, ${vecLiteral}, ${vecJson}, ${res.model})`;
      });

      await prisma.$executeRaw`
        UPDATE "HistoricalGrievance" AS hg
        SET
          "embedding" = v.vec::vector,
          "embeddingJson" = v.vec_json,
          "embeddingModel" = v.model,
          "embeddedAt" = NOW()
        FROM (VALUES ${Prisma.join(valueRows)}) AS v(id, vec, vec_json, model)
        WHERE hg."grievance_id" = v.id
      `;
    } else {
      await prisma.$transaction(
        batch.map((row, idx) =>
          prisma.historicalGrievance.update({
            where: { grievance_id: row.grievance_id },
            data: {
              embeddingJson: JSON.stringify(res.embeddings[idx]),
              embeddingModel: res.model,
              embeddedAt: new Date(),
            },
          })
        )
      );
    }

    embeddedNow += batch.length;
    console.log(`Embedded ${embeddedNow}/${rowsToEmbed.length} rows...`);

    // Gentle pacing between batches to avoid rate limits
    if (i + batchSize < rowsToEmbed.length) {
      await new Promise((r) => setTimeout(r, 250));
    }
  }

  const embeddedRows = pgvectorReady
    ? await prisma.$queryRaw<Array<{ cnt: bigint }>>`
        SELECT COUNT(*) AS cnt FROM "HistoricalGrievance" WHERE "embedding" IS NOT NULL
      `
    : [{ cnt: BigInt(await prisma.historicalGrievance.count({ where: { embeddingJson: { not: null } } })) }];

  console.log(
    `Done! Newly embedded: ${embeddedNow}. Total DB rows with embeddings: ${Number(embeddedRows[0]?.cnt ?? 0)}.`
  );
}

main()
  .catch((err) => {
    console.error("Embedding script failed:", err);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
