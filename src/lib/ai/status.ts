import { generateJson } from "./llm";
import {
  StatusQuerySchema,
  StatusResponseSchema,
  type StatusQueryResult,
  type StatusResponseResult,
} from "./schemas";

const STATUS_PARSE_PROMPT = `You parse citizen status queries for Civitas Lens. Extract the tracking reference, issue description, area, and language from the query.

Tracking refs look like: CL-YYYY-XXX-NNNNN (e.g., CL-2026-CIV-00421)
The citizen may ask in any Indian language (Hindi, Marathi, Tamil, Telugu, Kannada, Malayalam, Bengali, Gujarati, Punjabi, Odia, Urdu, Hinglish/code-mixed) or English. Automatically detect their language.
They may say things like "my civic complaint near Market Road" or just paste a tracking ref.`;

export async function parseStatusQuery(query: string): Promise<StatusQueryResult> {
  return generateJson(
    STATUS_PARSE_PROMPT,
    `Citizen query: "${query}"\n\nExtract tracking ref, issue description, area, and language.`,
    StatusQuerySchema,
    { temperature: 0.1 }
  );
}

const STATUS_RESPONSE_PROMPT = `You generate status responses for Civitas Lens. Reply in the citizen's language.

RULES:
1. Use ONLY the provided database data. NEVER invent updates or progress.
2. Be warm and reassuring but factual.
3. Mention how many others reported the same issue if there's a cluster.
4. Mention the next expected step based on current status.
5. RECEIVED: "Your report has been received and is being reviewed."
6. ACKNOWLEDGED: "Authorities have acknowledged the issue."
7. UNDER_REVIEW: "Your report is currently under human officer review."
8. IN_PROGRESS: "Work is underway to resolve this."
9. REOPENED: "This grievance has been reopened for further review."
10. RESOLVED / CLOSED: "This issue has been resolved."`;

export async function generateStatusResponse(
  language: string,
  reportData: {
    trackingRef: string;
    status: string;
    category: string;
    locationText: string | null;
    structuredDescription: string;
    createdAt: string;
    clusterReportCount?: number;
    lastStatusUpdate?: { status: string; note: string | null; createdAt: string } | null;
  }
): Promise<StatusResponseResult> {
  const userPrompt = `Report data:
${JSON.stringify(reportData, null, 2)}

Respond in language: ${language}
Generate a friendly, factual status response for the citizen.`;

  return generateJson(STATUS_RESPONSE_PROMPT, userPrompt, StatusResponseSchema, {
    temperature: 0.4,
  });
}
