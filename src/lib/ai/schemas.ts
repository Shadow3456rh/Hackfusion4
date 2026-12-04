import { z } from "zod";

export const EmotionIntensityEnum = z.enum(["low", "medium", "high"]);

export function createExtractionSchema(
  categoryIds: string[] = [],
  categoryNames: string[] = []
) {
  const categoryIdSchema =
    categoryIds.length > 0
      ? z.enum([categoryIds[0], ...categoryIds.slice(1)]).nullable().optional().default(null)
      : z.string().nullable().optional().default(null);

  const categorySchema =
    categoryNames.length > 0
      ? z.enum([categoryNames[0], ...categoryNames.slice(1)]).catch(categoryNames[0])
      : z.string().min(1).catch("Uncategorized");

  return z.object({
    language: z
      .string()
      .default("en")
      .describe(
        "Auto-detected ISO language code (e.g. en, hi, mr, ta, te, kn, ml, bn, gu, pa, or, ur, mixed)"
      ),
    categoryId: categoryIdSchema.describe(
      "Matching category_id from the configured category catalog"
    ),
    category: categorySchema.describe(
      "Matching category name from the configured category catalog"
    ),
    subcategory: z
      .string()
      .nullable()
      .optional()
      .default(null)
      .describe("Matching subcategory from the configured category catalog"),
    confidence: z
      .number()
      .min(0)
      .max(1)
      .default(0.75)
      .describe("Confidence score from 0.0 to 1.0 for the selected category"),
    locationText: z
      .string()
      .nullable()
      .optional()
      .default(null)
      .describe("Location mentioned by citizen, verbatim. null if not mentioned"),
    durationText: z
      .string()
      .nullable()
      .optional()
      .default(null)
      .describe(
        "How long the issue has persisted, verbatim. null if not mentioned"
      ),
    severity: z
      .number()
      .int()
      .min(1)
      .max(5)
      .default(3)
      .describe(
        "1=minor, 5=critical. Based on safety risk, people affected, duration, location sensitivity"
      ),
    urgencyReason: z
      .string()
      .nullable()
      .optional()
      .default(null)
      .describe("Why this is urgent, based on citizen's words"),
    safetyRisk: z
      .boolean()
      .default(false)
      .describe("Whether the issue poses a safety/accident risk"),
    sentiment: z
      .string()
      .nullable()
      .optional()
      .default(null)
      .describe(
        "Overall sentiment: angry, frustrated, concerned, neutral, etc."
      ),
    emotionTags: z
      .array(z.string())
      .default([])
      .describe("List of emotions: anger, frustration, desperation, fear, etc."),
    emotionIntensity: EmotionIntensityEnum.catch("medium"),
    abusiveLanguage: z
      .boolean()
      .default(false)
      .describe(
        "Whether original contains profanity, insults, or personal attacks"
      ),
    escalationFlag: z
      .boolean()
      .default(false)
      .describe("True if threats of violence or self-harm detected"),
    toneRewriteNote: z
      .string()
      .nullable()
      .optional()
      .default(null)
      .describe("One line explaining what was neutralised in the rewrite"),
    structuredDescription: z
      .string()
      .describe(
        "Professional, calm, factual English description for authorities. No profanity."
      ),
    structuredDescriptionHi: z
      .string()
      .nullable()
      .optional()
      .default(null)
      .describe(
        "Hindi version of structured description, if input was Hindi/Hinglish"
      ),
    structuredDescriptionMr: z
      .string()
      .nullable()
      .optional()
      .default(null)
      .describe("Marathi version of structured description, if input was Marathi"),
    citizenVoiceSummary: z
      .string()
      .default("")
      .describe(
        "Brief summary preserving citizen's emotion and urgency, in their language style"
      ),
    missingFields: z
      .array(z.string())
      .default([])
      .describe(
        "Fields that couldn't be determined: location, duration, category, etc."
      ),
  });
}

export const ExtractionSchema = createExtractionSchema();
export type ExtractionResult = z.infer<typeof ExtractionSchema>;

export function createFollowUpSchema(
  categoryIds: string[] = [],
  categoryNames: string[] = []
) {
  const extraction = createExtractionSchema(categoryIds, categoryNames);
  return z.object({
    question: z
      .string()
      .nullable()
      .describe(
        "Next follow-up question in citizen's language. null if report is complete."
      ),
    updatedReport: extraction.partial(),
    isComplete: z.boolean().describe(
      "Whether enough info is available (at minimum: category + location)"
    ),
  });
}

export const FollowUpSchema = createFollowUpSchema();
export type FollowUpResult = z.infer<typeof FollowUpSchema>;

export const StatusQuerySchema = z.object({
  trackingRef: z
    .string()
    .nullable()
    .describe(
      "Tracking reference extracted from query, e.g. CL-2026-CIV-00421"
    ),
  issueDescription: z
    .string()
    .nullable()
    .describe("Description of the issue if no ref provided"),
  area: z.string().nullable().describe("Area/location mentioned"),
  language: z.string().default("en").describe("Language of the query"),
});

export type StatusQueryResult = z.infer<typeof StatusQuerySchema>;

export const ClusterSummarySchema = z.object({
  aiSummary: z
    .string()
    .describe("One-paragraph summary of all reports in this cluster"),
});

export type ClusterSummaryResult = z.infer<typeof ClusterSummarySchema>;

export const StatusResponseSchema = z.object({
  response: z
    .string()
    .describe("Human-readable status response in the citizen's language"),
});

export type StatusResponseResult = z.infer<typeof StatusResponseSchema>;

export const ReportStatus = {
  RECEIVED: "RECEIVED",
  ACKNOWLEDGED: "ACKNOWLEDGED",
  UNDER_REVIEW: "UNDER_REVIEW",
  IN_PROGRESS: "IN_PROGRESS",
  RESOLVED: "RESOLVED",
  REOPENED: "REOPENED",
  CLOSED: "CLOSED",
} as const;

export type ReportStatusType = (typeof ReportStatus)[keyof typeof ReportStatus];
