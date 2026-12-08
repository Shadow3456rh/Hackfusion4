import type { Prisma, PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";

export type AuditActor = "AI_SYSTEM" | "HUMAN_OFFICER";
export type AuditTxClient = Prisma.TransactionClient | PrismaClient;

export interface WriteAuditInput {
  actor: AuditActor;
  model?: string | null;
  confidence?: number | null;
  timestamp?: Date;
  reasoning: string;
  action: string;
  grievanceId: string;
  userId?: string | null;
  metadata?: Record<string, unknown> | string | null;
}

/**
 * Writes a mandatory AuditLog entry, accepting an optional Prisma transaction
 * client so state changes and audit records commit or roll back atomically.
 */
export async function writeAudit(
  input: WriteAuditInput,
  tx: AuditTxClient = prisma
) {
  const {
    actor,
    model = null,
    confidence = null,
    timestamp = new Date(),
    reasoning,
    action,
    grievanceId,
    userId = null,
    metadata = null,
  } = input;

  if (actor !== "AI_SYSTEM" && actor !== "HUMAN_OFFICER") {
    throw new Error(`Invalid AuditLog actor: "${actor}"`);
  }
  if (!grievanceId || !grievanceId.trim()) {
    throw new Error("AuditLog requires a non-empty grievanceId");
  }
  if (!action || !action.trim()) {
    throw new Error("AuditLog requires a non-empty action");
  }
  if (!reasoning || !reasoning.trim()) {
    throw new Error("AuditLog requires a non-empty reasoning");
  }

  const serializedMetadata =
    metadata == null
      ? null
      : typeof metadata === "string"
      ? metadata
      : JSON.stringify(metadata);

  return tx.auditLog.create({
    data: {
      actor,
      userId: actor === "HUMAN_OFFICER" ? userId : null,
      model: actor === "AI_SYSTEM" ? model : null,
      confidence,
      timestamp,
      reasoning,
      action,
      grievanceId,
      metadata: serializedMetadata,
    },
  });
}

/**
 * Batch-inserts multiple AuditLog rows in one DB roundtrip inside an active transaction.
 */
export async function writeAuditBatch(
  inputs: WriteAuditInput[],
  tx: AuditTxClient = prisma
) {
  if (inputs.length === 0) return [];

  const rows = inputs.map((input) => {
    const {
      actor,
      model = null,
      confidence = null,
      timestamp = new Date(),
      reasoning,
      action,
      grievanceId,
      userId = null,
      metadata = null,
    } = input;

    if (actor !== "AI_SYSTEM" && actor !== "HUMAN_OFFICER") {
      throw new Error(`Invalid AuditLog actor: "${actor}"`);
    }
    if (!grievanceId || !grievanceId.trim()) {
      throw new Error("AuditLog requires a non-empty grievanceId");
    }
    if (!action || !action.trim()) {
      throw new Error("AuditLog requires a non-empty action");
    }
    if (!reasoning || !reasoning.trim()) {
      throw new Error("AuditLog requires a non-empty reasoning");
    }

    const serializedMetadata =
      metadata == null
        ? null
        : typeof metadata === "string"
        ? metadata
        : JSON.stringify(metadata);

    return {
      actor,
      userId: actor === "HUMAN_OFFICER" ? userId : null,
      model: actor === "AI_SYSTEM" ? model : null,
      confidence,
      timestamp,
      reasoning,
      action,
      grievanceId,
      metadata: serializedMetadata,
    };
  });

  return tx.auditLog.createManyAndReturn({ data: rows });
}
