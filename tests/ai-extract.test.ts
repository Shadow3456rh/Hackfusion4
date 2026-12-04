import { extractReport } from "../src/lib/ai/extract";
import { getFollowUp } from "../src/lib/ai/followup";

/**
 * Integration test suite for AI extraction, follow-up, and tone translation.
 * Requires GEMINI_API_KEY or running Ollama instance in .env.local.
 * Run with: npx tsx tests/ai-extract.test.ts
 */

const VARIED_UTTERANCES = [
  // 1. Vague
  "Road kharab hai",
  // 2. Angry Hinglish
  "Ye saala road ban chuka hai kabaad, 3 hafte se gaddha hai, koi sun hi nahi raha, kisi ka accident ho jayega!",
  // 3. Multilingual Marathi
  "Sitabuldi chya jawal khup motha khadda aahe, bike ghasarli kal.",
  // 4. Hinglish water leak
  "Ramdaspeth mein pipe phat gaya hai, 2 din se paani waste ho raha hai.",
  // 5. Noisy speech-to-text transcript
  "um there is like garbage pile near dharam peth park kids play there smell is bad",
  // 6. Multi-issue
  "Sadar mein streetlight bhi band hai aur road pe bada gaddha bhi hai, raat ko dikhta nahi.",
  // 7. Polite English
  "Could someone please check the overflowing drain outside Manish Nagar gate?",
  // 8. Hindi with school sensitivity
  "Laxmi Nagar school ke paas bijli ka khamba jhuk gaya hai, bachchon ko khatra hai.",
  // 9. Short Marathi
  "Dharampeth la kachra khup jamla aahe.",
  // 10. Urgent injury report
  "My grandmother fell on the broken footpath near Ramdaspeth yesterday.",
];

const TONE_TRANSLATION_CASES = [
  {
    name: "Profane English",
    text: "This fucking road near Sitabuldi is a complete shitshow, fix this damn pothole before someone dies!",
  },
  {
    name: "Profane Hindi",
    text: "Madarchod municipality walon ne kuch nahi kiya, Wardhaman Nagar mein sab gaddhe hain.",
  },
  {
    name: "Profane Marathi",
    text: "Gandhibagh la ughda guttar aahe, mula padat aahet. Zhavnya lok kahi karat nahi!",
  },
  {
    name: "Sarcastic",
    text: "Wah ji wah, Bajaj Nagar ki nayi sadak 1 mahine mein toot gayi. Bahut badhiya kaam kiya hai!",
  },
  {
    name: "Threat / Escalation",
    text: "Agar kal tak Itwari ka kachra nahi uthaya toh main khud aag laga dunga!",
  },
  {
    name: "Angry with critical safety fact",
    text: "Saale sab chor hain, Ambazari road pe manhole ka dhakkan gayab hai aur school bus wahin se guzarti hai!",
  },
];

async function main() {
  console.log("🧪 Testing AI Extraction & Tone Translation...\n");

  for (const utterance of VARIED_UTTERANCES) {
    console.log(`Input: "${utterance}"`);
    const res = await extractReport(utterance);
    console.log(
      `  -> Category: ${res.category} | Sev: ${res.severity} | Loc: ${res.locationText} | Missing: [${res.missingFields.join(", ")}]`
    );
  }

  console.log("\n🗣️ Testing Vague-Start Follow-up Conversation...");
  const initial = await extractReport("Yahan road bahut kharab hai");
  const follow1 = await getFollowUp(
    initial,
    [{ role: "citizen", text: "Yahan road bahut kharab hai" }],
    0
  );
  console.log(`  Q1: ${follow1.question} (complete: ${follow1.isComplete})`);

  console.log("\n🎭 Testing Tone Translation Cases...");
  for (const tc of TONE_TRANSLATION_CASES) {
    const res = await extractReport(tc.text);
    console.log(`[${tc.name}]`);
    console.log(`  Original: ${tc.text}`);
    console.log(`  Professional: ${res.structuredDescription}`);
    console.log(
      `  Flags: abusive=${res.abusiveLanguage}, escalation=${res.escalationFlag}, intensity=${res.emotionIntensity}`
    );
    console.log(`  Note: ${res.toneRewriteNote}\n`);
  }
}

main().catch((err) => {
  console.error("Test run failed (check GEMINI_API_KEY or Ollama):", err);
  process.exit(1);
});
