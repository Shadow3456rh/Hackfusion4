import assert from "node:assert/strict";
import {
  DEFAULT_GROQ_STT_MODEL,
  GroqConfigError,
  GroqWhisperResponseSchema,
  normalizeWhisperLanguage,
  toWhisperLanguageHint,
  transcribeAudioWithGroq,
} from "../src/lib/voice/groqStt";

function buildSilentWavBlob(durationSeconds = 1, sampleRate = 16000): Blob {
  const numSamples = durationSeconds * sampleRate;
  const dataSize = numSamples * 2;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeAscii = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeAscii(0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(8, "WAVE");
  writeAscii(12, "fmt ");
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // byte rate
  view.setUint16(32, 2, true); // block align
  view.setUint16(34, 16, true); // bits per sample
  writeAscii(36, "data");
  view.setUint32(40, dataSize, true);

  return new Blob([buffer], { type: "audio/wav" });
}

async function runTests() {
  console.log("Running Groq STT unit & integration tests...");

  // 1. Language hint conversion
  assert.equal(toWhisperLanguageHint("auto"), undefined);
  assert.equal(toWhisperLanguageHint("mixed"), undefined);
  assert.equal(toWhisperLanguageHint(undefined), undefined);
  assert.equal(toWhisperLanguageHint("mr-IN"), "mr");
  assert.equal(toWhisperLanguageHint("hi-IN"), "hi");
  assert.equal(toWhisperLanguageHint("en"), "en");

  // 2. Whisper language normalization (full names, ISO codes, and text fallback)
  assert.equal(normalizeWhisperLanguage("marathi", "").code, "mr");
  assert.equal(normalizeWhisperLanguage("hindi", "").code, "hi");
  assert.equal(normalizeWhisperLanguage("english", "").code, "en");
  assert.equal(normalizeWhisperLanguage("mr", "").code, "mr");
  assert.equal(
    normalizeWhisperLanguage(undefined, "माझ्या प्रभागात पाणी येत नाही आहे").code,
    "mr"
  );

  // 3. Zod response validation
  const valid = GroqWhisperResponseSchema.parse({
    text: "Water pipeline leaked near Market Chowk",
    language: "english",
    duration: 2.5,
  });
  assert.equal(valid.language, "english");
  assert.throws(() => GroqWhisperResponseSchema.parse({ language: "english" }));

  // 4. Config check when GROQ_API_KEY is temporarily unset
  const originalKey = process.env.GROQ_API_KEY;
  delete process.env.GROQ_API_KEY;
  await assert.rejects(
    () => transcribeAudioWithGroq({ audio: buildSilentWavBlob() }),
    GroqConfigError
  );
  if (originalKey) {
    process.env.GROQ_API_KEY = originalKey;
  }

  // 5. Live Groq Whisper API verification when GROQ_API_KEY is available
  if (process.env.GROQ_API_KEY?.trim()) {
    const live = await transcribeAudioWithGroq({
      audio: buildSilentWavBlob(1),
      filename: "silence-check.wav",
      languageHint: "auto",
    });
    assert.equal(live.model, process.env.GROQ_STT_MODEL || DEFAULT_GROQ_STT_MODEL);
    assert.equal(typeof live.text, "string");
    assert.ok(live.detectedLanguage.code.length >= 2);
    console.log(
      `Live Groq Whisper check PASS (model=${live.model}, detected=${live.detectedLanguage.code}, duration=${live.duration ?? "n/a"}s)`
    );
  } else {
    console.log("Skipped live Groq call (GROQ_API_KEY not set in shell)");
  }

  console.log("ALL GROQ STT TESTS PASSED");
}

runTests().catch((err) => {
  console.error("Groq STT test failed:", err);
  process.exit(1);
});
