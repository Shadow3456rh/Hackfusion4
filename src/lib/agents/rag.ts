import { prisma } from "@/lib/db/prisma";
import { generateEmbedding, getEmbeddingConfig } from "@/lib/ai/llm";
import { sanitizeRagCaseText } from "@/lib/security/prompt-guard";

export interface RetrieveOptions {
  k?: number;
  categoryId?: string | null;
  ragDisabled?: boolean;
}

export interface RetrievedGrievanceCase {
  grievance_id: string;
  similarity: number;
  category_id: string;
  category: string;
  subcategory: string;
  complaint_text: string;
  status: string;
  resolution_text: string | null;
  resolution_actor: string;
  ai_auto_closed: boolean;
  sensitive: boolean;
  sensitive_auto_closed_warning: boolean;
  days_to_resolve: number | null;
  citizen_feedback: string | null;
}

export interface RagAgentInput {
  categoryId: string | null;
  category: string;
  taluka: string | null;
  description: string;
  k?: number;
  ragOverride?: {
    supportsResolution?: boolean;
    summary?: string;
    ragDisabled?: boolean;
    cases?: RetrievedGrievanceCase[];
  };
}

export interface RagAgentOutput {
  supportsResolution: boolean;
  matchedCount: number;
  cases: RetrievedGrievanceCase[];
  warningCases: RetrievedGrievanceCase[];
  embeddingModel: string;
  embeddingDim: number;
  summary: string;
}

interface RawRetrievedRow {
  grievance_id: string;
  similarity: number;
  category_id: string;
  category: string;
  subcategory: string;
  complaint_text: string;
  status: string;
  resolution_text: string | null;
  resolution_actor: string;
  ai_auto_closed: boolean;
  sensitive: boolean;
  submission_date: Date;
  resolution_date: Date | null;
  citizen_feedback: string | null;
}

function computeDaysToResolve(
  submissionDate: Date | null | undefined,
  resolutionDate: Date | null | undefined
): number | null {
  if (!submissionDate || !resolutionDate) return null;
  const diffMs = resolutionDate.getTime() - submissionDate.getTime();
  return Math.max(0, Math.round(diffMs / (24 * 60 * 60 * 1000)));
}

function cosineSimilarity(a: number[], b: number[]): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < len; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom === 0 ? 0 : dot / denom;
}

function formatRetrievedRow(r: RawRetrievedRow): RetrievedGrievanceCase {
  return {
    grievance_id: r.grievance_id,
    similarity: Number(Number(r.similarity).toFixed(4)),
    category_id: r.category_id,
    category: r.category,
    subcategory: r.subcategory,
    complaint_text: r.complaint_text,
    status: r.status,
    resolution_text: r.resolution_text,
    resolution_actor: r.resolution_actor,
    ai_auto_closed: r.ai_auto_closed,
    sensitive: r.sensitive,
    sensitive_auto_closed_warning: Boolean(r.ai_auto_closed && r.sensitive),
    days_to_resolve: computeDaysToResolve(r.submission_date, r.resolution_date),
    citizen_feedback: r.citizen_feedback,
  };
}

/**
 * Retrieves top-k semantically similar historical grievances using pgvector
 * cosine similarity (falling back to in-app cosine over embeddingJson if pgvector
 * is unavailable). Uses the exact same embedding model & dimension as ingest.
 */
export async function retrieve(
  complaintText: string,
  options: RetrieveOptions = {}
): Promise<RetrievedGrievanceCase[]> {
  const k = options.k ?? 5;
  if (
    options.ragDisabled ||
    process.env.RAG_DISABLED === "true" ||
    !complaintText.trim() ||
    k <= 0
  ) {
    return [];
  }

  const cfg = getEmbeddingConfig();
  const { embedding } = await generateEmbedding(complaintText, {
    provider: cfg.provider,
    model: cfg.model,
    dimensions: cfg.dimensions,
  });

  const vectorLiteral = `[${embedding.join(",")}]`;

  try {
    const rows = options.categoryId
      ? await prisma.$queryRaw<RawRetrievedRow[]>`
          WITH q AS (SELECT ${vectorLiteral}::vector AS vec)
          SELECT
            "grievance_id",
            (1 - ("embedding" <=> q.vec))::float8 AS "similarity",
            "category_id",
            "category",
            "subcategory",
            "complaint_text",
            "status",
            "resolution_text",
            "resolution_actor",
            "ai_auto_closed",
            "sensitive",
            "submission_date",
            "resolution_date",
            "citizen_feedback"
          FROM "HistoricalGrievance", q
          WHERE "embedding" IS NOT NULL
            AND "category_id" = ${options.categoryId}
          ORDER BY "embedding" <=> q.vec ASC
          LIMIT ${k}
        `
      : await prisma.$queryRaw<RawRetrievedRow[]>`
          WITH q AS (SELECT ${vectorLiteral}::vector AS vec)
          SELECT
            "grievance_id",
            (1 - ("embedding" <=> q.vec))::float8 AS "similarity",
            "category_id",
            "category",
            "subcategory",
            "complaint_text",
            "status",
            "resolution_text",
            "resolution_actor",
            "ai_auto_closed",
            "sensitive",
            "submission_date",
            "resolution_date",
            "citizen_feedback"
          FROM "HistoricalGrievance", q
          WHERE "embedding" IS NOT NULL
          ORDER BY "embedding" <=> q.vec ASC
          LIMIT ${k}
        `;
    return rows.map(formatRetrievedRow);
  } catch (pgErr) {
    console.warn(
      "[RAG] pgvector query unavailable, using JSON cosine fallback:",
      pgErr instanceof Error ? pgErr.message : String(pgErr)
    );
    const jsonRows = await prisma.historicalGrievance.findMany({
      where: {
        embeddingJson: { not: null },
        ...(options.categoryId ? { category_id: options.categoryId } : {}),
      },
      select: {
        grievance_id: true,
        category_id: true,
        category: true,
        subcategory: true,
        complaint_text: true,
        status: true,
        resolution_text: true,
        resolution_actor: true,
        ai_auto_closed: true,
        sensitive: true,
        submission_date: true,
        resolution_date: true,
        citizen_feedback: true,
        embeddingJson: true,
      },
    });

    const scored = jsonRows
      .map((row) => {
        try {
          const vec = JSON.parse(row.embeddingJson || "[]") as number[];
          const similarity = cosineSimilarity(embedding, vec);
          return formatRetrievedRow({ ...row, similarity });
        } catch {
          return null;
        }
      })
      .filter((r): r is RetrievedGrievanceCase => r !== null)
      .sort((a, b) => b.similarity - a.similarity)
      .slice(0, k);

    return scored;
  }
}

/**
 * RAG Agent stage: retrieves top-k historical cases as supporting evidence only.
 * Rows with ai_auto_closed=true AND sensitive=true are flagged as warnings and
 * never treated as resolution support.
 */
export async function runRagAgent(
  input: RagAgentInput
): Promise<RagAgentOutput> {
  const cfg = getEmbeddingConfig();

  if (input.ragOverride?.ragDisabled) {
    return {
      supportsResolution: false,
      matchedCount: 0,
      cases: [],
      warningCases: [],
      embeddingModel: cfg.model,
      embeddingDim: cfg.dimensions,
      summary: "RAG disabled; 0 historical cases retrieved.",
    };
  }

  if (input.ragOverride?.cases) {
    const cases = input.ragOverride.cases;
    const warningCases = cases.filter((c) => c.sensitive_auto_closed_warning);
    const safeResolved = cases.filter(
      (c) =>
        !c.sensitive &&
        !c.sensitive_auto_closed_warning &&
        Boolean(c.resolution_text) &&
        (c.status === "Resolved" || c.status === "Closed")
    );
    const supportsResolution =
      input.ragOverride.supportsResolution ?? safeResolved.length > 0;
    return {
      supportsResolution,
      matchedCount: cases.length,
      cases,
      warningCases,
      embeddingModel: cfg.model,
      embeddingDim: cfg.dimensions,
      summary:
        input.ragOverride.summary ||
        `Retrieved ${cases.length} case(s) (${warningCases.length} sensitive auto-close warning(s)).`,
    };
  }

  if (input.ragOverride?.supportsResolution !== undefined) {
    return {
      supportsResolution: input.ragOverride.supportsResolution,
      matchedCount: input.ragOverride.supportsResolution ? 1 : 0,
      cases: [],
      warningCases: [],
      embeddingModel: cfg.model,
      embeddingDim: cfg.dimensions,
      summary:
        input.ragOverride.summary ||
        `RAG override: supportsResolution=${input.ragOverride.supportsResolution}`,
    };
  }

  try {
    const rawCases = await retrieve(input.description, {
      k: input.k ?? 5,
    });
    // Isolate untrusted historical RAG records and scrub PII
    const cases = rawCases.map((c) => ({
      ...c,
      complaint_text: sanitizeRagCaseText(c.complaint_text),
      resolution_text: c.resolution_text ? sanitizeRagCaseText(c.resolution_text) : null,
    }));

    const warningCases = cases.filter((c) => c.sensitive_auto_closed_warning);
    const safeResolved = cases.filter(
      (c) =>
        !c.sensitive &&
        !c.sensitive_auto_closed_warning &&
        Boolean(c.resolution_text) &&
        (c.status === "Resolved" || c.status === "Closed")
    );

    const supportsResolution = safeResolved.length > 0;
    const warningNote =
      warningCases.length > 0
        ? ` WARNING: ${warningCases.length} historical sensitive auto-closed example(s) flagged (${warningCases.map((w) => w.grievance_id).join(", ")}) — do NOT copy.`
        : "";

    return {
      supportsResolution,
      matchedCount: cases.length,
      cases,
      warningCases,
      embeddingModel: cfg.model,
      embeddingDim: cfg.dimensions,
      summary:
        cases.length > 0
          ? `Retrieved ${cases.length} similar historical case(s) via ${cfg.model}; ${safeResolved.length} safe resolved precedent(s).${warningNote}`
          : "No similar historical cases retrieved; routing with no RAG resolution support.",
    };
  } catch (err) {
    console.warn(
      "[RAG] Retrieval failed, falling back to empty evidence:",
      err instanceof Error ? err.message : String(err)
    );
    return {
      supportsResolution: false,
      matchedCount: 0,
      cases: [],
      warningCases: [],
      embeddingModel: cfg.model,
      embeddingDim: cfg.dimensions,
      summary: "RAG retrieval error; safely falling back to empty evidence.",
    };
  }
}
