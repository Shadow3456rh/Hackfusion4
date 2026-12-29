import { generateJson } from "./llm";
import { createFollowUpSchema, type FollowUpResult, type ExtractionResult } from "./schemas";
import {
  buildCategoryPromptBlock,
  getCategories,
  resolveCategory,
} from "@/lib/catalog/categories";
import {
  evaluateIntakeRulesViaRust,
  isFollowUpFsmEnabled,
} from "@/lib/rust/ml";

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
2. Priority order: what civic issue specifically happened / context > exact location or landmark > safety risk > duration.
3. Never ask for what is already clearly stated in the citizen's message.
4. Keep questions short and natural — the citizen will speak the answer.
5. Do NOT mark isComplete: true if important grievance context is missing! On questionsAsked === 0, if the initial message is vague, very brief, lacks specific civic issue details (what exactly happened/broke/blocked), lacks a clear location/landmark in the citizen's description, or appears off-topic, you MUST ask a clarifying follow-up question (isComplete: false, question: non-null).
6. Stop (return question: null, isComplete: true) ONLY when you clearly have specific civic issue context + actionable location/landmark (not just raw GPS), OR after 3 questions have been asked.
7. When updating category fields, pick categoryId, category, and subcategory strictly from the CONFIGURED GRIEVANCE CATEGORIES above.
8. Merge each answer into the report state.
9. Be warm and empathetic. Acknowledge the citizen's frustration if they expressed it.`;
}

export async function getFollowUp(
  currentReport: Partial<ExtractionResult>,
  conversationHistory: Array<{ role: "citizen" | "assistant"; text: string }>,
  questionsAsked: number
): Promise<FollowUpResult> {
  const fsmRules = isFollowUpFsmEnabled()
    ? await evaluateIntakeRulesViaRust({
        transcript:
          conversationHistory
            .filter((m) => m.role === "citizen")
            .map((m) => m.text)
            .join(" ") ||
          currentReport.structuredDescription ||
          "",
        language: currentReport.language ?? null,
        categoryId: currentReport.categoryId ?? null,
        category: currentReport.category ?? null,
        locationText: currentReport.locationText ?? null,
        durationText: currentReport.durationText ?? null,
        confidence: currentReport.confidence ?? null,
        questionsAsked,
      })
    : null;

  if (fsmRules && questionsAsked >= 3) {
    return {
      question: null,
      updatedReport: {},
      isComplete: true,
    };
  }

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
1. What important civic issue context or location detail is still missing?
2. What is the single most important follow-up question to ask?
3. Only mark isComplete: true if we already have clear civic issue context (what specifically happened) AND clear location/landmark details, OR 3 questions have already been asked. Otherwise ask a concise clarifying question with isComplete: false.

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

  if (
    fsmRules?.shouldForceFollowup &&
    result.isComplete &&
    questionsAsked === 0
  ) {
    return {
      ...result,
      isComplete: false,
      question:
        result.question ||
        "Could you please share what civic issue happened and the exact landmark or street location?",
    };
  }

  return result;
}
