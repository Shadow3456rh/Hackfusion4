import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const SCRIPTS = [
  "ext01-policy-engine.test.ts",
  "ext02-adversarial-security.test.ts",
  "ext03-work-order-dag-loops.test.ts",
  "ext04-field-verification-antispoof.test.ts",
  "ext05-offline-silent-citizen.test.ts",
  "ext06-recurring-hotspots.test.ts",
  "ext07-reopening-escalation-clock.test.ts",
];

interface CaseResult {
  id: string;
  script: string;
  status: "PASS" | "FAIL";
  actual: string;
  scriptDurationMs: number;
}

const results: CaseResult[] = [];
let totalFailed = 0;

for (const script of SCRIPTS) {
  const fullPath = path.resolve(__dirname, script);
  const start = Date.now();
  let output = "";
  let exitOk = true;
  try {
    output = execFileSync("npx", ["tsx", "--conditions=react-server", fullPath], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env },
    });
  } catch (err: unknown) {
    exitOk = false;
    const e = err as { stdout?: string; stderr?: string; message?: string };
    output = `${e.stdout || ""}\n${e.stderr || ""}\n${e.message || ""}`;
  }
  const durationMs = Date.now() - start;

  for (const line of output.split(/\r?\n/)) {
    if (!line.startsWith("RESULT_JSON:")) continue;
    try {
      const parsed = JSON.parse(line.slice("RESULT_JSON:".length)) as {
        id: string;
        status: "PASS" | "FAIL";
        actual: string;
      };
      results.push({ ...parsed, script, scriptDurationMs: durationMs });
      if (parsed.status !== "PASS") totalFailed++;
    } catch {
      // ignore malformed lines
    }
  }

  console.log(`${exitOk ? "PASS" : "FAIL"} ${script} (${durationMs}ms)`);
}

fs.writeFileSync("/tmp/ext-test-results.json", JSON.stringify(results, null, 2));
console.log(`SUMMARY: ${results.length - totalFailed}/${results.length} extension test cases passed.`);
if (totalFailed > 0) process.exit(1);
