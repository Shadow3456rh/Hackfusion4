import { generateJson } from "./llm";
import { createFollowUpSchema, type FollowUpResult, type ExtractionResult } from "./schemas";
import {
  buildCategoryPromptBlock,
  getCategories,
  resolveCategory,
} from "@/lib/catalog/categories";

async function buildFollowUpSystemPrompt(): Promise<string> {
  const categoryBlock = await buildCategoryPromptBlock().catch(
    () => "No categories configured in database."
  );

  return `You are a friendly civic reporting assistant for Civitas Lens. You are having a conversation with a citizen who is reporting a civic issue.

Your job is to ask ONE short, friendly, voice-answerable follow-up question at a time to fill in missing information.

CONFIGURED GRIEVANCE CATEGORIES:
${categoryBlock}

RULES:
1. Automatically detect the citizen's language (any Indian language, Hinglish/code-mixed, or English) and ask the follow-up in that same language.
2. Priority order: location > what exactly is wrong > safety risk > duration.
3. Never ask for what is already known.
4. Keep questions short and natural — the citizen will speak the answer.
5. Stop (return question: null, isComplete: true) when you have at minimum: category + location, OR after 3 questions have been asked.
6. When updating category fields, pick categoryId, category, and subcategory strictly from the CONFIGURED GRIEVANCE CATEGORIES above.
7. Merge each answer into the report state.
8. Be warm and empathetic. Acknowledge the citizen's frustration if they expressed it.`;
}

export async function getFollowUp(
  currentReport: Partial<ExtractionResult>,
  conversationHistory: Array<{ role: "citizen" | "assistant"; text: string }>,
  questionsAsked: number
): Promise<FollowUpResult> {
  const categories = await getCategories().catch(() => []);
  const categoryIds = categories.map((c) => c.category_id);
  const categoryNames = Array.from(new Set(categories.map((c) => c.category)));
  const runtimeSchema = createFollowUpSchema(categoryIds, categoryNames);
  const systemPrompt = await buildFollowUpSystemPrompt();

  const userPrompt = `Current extracted report state:
${JSON.stringify(currentReport, null, 2)}

Conversation so far:
${conversationHistory.map((m) => `${m.role === "citizen" ? "Citizen" : "Assistant"}: ${m.text}`).join("\n")}

Questions asked so far: ${questionsAsked}

Based on the current state, determine:
1. What critical information is still missing?
2. What is the single most important follow-up question to ask?
3. If we have enough info (at minimum: category + location) or 3 questions have been asked, mark as complete.

Return a single JSON object with EXACTLY these keys:
{
  "question": string | null,
  "updatedReport": {
    "categoryId"?: string | null,
    "category"?: string,
    "subcategory"?: string | null,
    "confidence"?: number,
    "locationText"?: string | null,
    "durationText"?: string | null,
    "severity"?: 1 | 2 | 3 | 4 | 5,
    "safetyRisk"?: boolean,
    "urgencyReason"?: string | null,
    "structuredDescription"?: string
  },
  "isComplete": boolean
}`;

  const result = await generateJson(systemPrompt, userPrompt, runtimeSchema, {
    temperature: 0.4,
  });

  if (
    result.updatedReport?.categoryId ||
    result.updatedReport?.category ||
    result.updatedReport?.subcategory
  ) {
    const matched = await resolveCategory({
      categoryId: result.updatedReport.categoryId ?? currentReport.categoryId,
      category: result.updatedReport.category ?? currentReport.category,
      subcategory: result.updatedReport.subcategory ?? currentReport.subcategory,
    }).catch(() => null);

    if (matched) {
      result.updatedReport = {
        ...result.updatedReport,
        categoryId: matched.category_id,
        category: matched.category,
        subcategory: matched.subcategory,
      };
    }
  }

  return result;
}
