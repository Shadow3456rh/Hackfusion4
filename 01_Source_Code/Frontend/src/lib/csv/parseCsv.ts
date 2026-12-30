import fs from "node:fs";
import path from "node:path";

/**
 * RFC-4180 compliant CSV parser with UTF-8 BOM stripping and quoted-field support.
 */
export function parseCsvText(rawText: string): Array<Record<string, string>> {
  const text = rawText.replace(/^\uFEFF/, "");
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentField = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];

    if (inQuotes) {
      if (ch === '"') {
        const next = text[i + 1];
        if (next === '"') {
          currentField += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        currentField += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      currentRow.push(currentField);
      currentField = "";
    } else if (ch === "\r") {
      if (text[i + 1] === "\n") {
        i++;
      }
      currentRow.push(currentField);
      rows.push(currentRow);
      currentRow = [];
      currentField = "";
    } else if (ch === "\n") {
      currentRow.push(currentField);
      rows.push(currentRow);
      currentRow = [];
      currentField = "";
    } else {
      currentField += ch;
    }
  }

  if (currentField.length > 0 || currentRow.length > 0) {
    currentRow.push(currentField);
    rows.push(currentRow);
  }

  if (rows.length === 0) return [];

  const headers = rows[0].map((h) => h.trim());
  const records: Array<Record<string, string>> = [];

  for (let r = 1; r < rows.length; r++) {
    const row = rows[r];
    if (row.length === 1 && row[0].trim() === "") continue;
    const record: Record<string, string> = {};
    for (let c = 0; c < headers.length; c++) {
      const key = headers[c];
      if (!key) continue;
      record[key] = (row[c] ?? "").trim();
    }
    records.push(record);
  }

  return records;
}

export function parseCsvFile(filePath: string): Array<Record<string, string>> {
  const content = fs.readFileSync(filePath, "utf-8");
  return parseCsvText(content);
}

export function parseCsvBoolean(value: string | undefined): boolean {
  if (!value) return false;
  const normalized = value.trim().toLowerCase();
  return normalized === "true" || normalized === "1" || normalized === "yes";
}

/**
 * Resolves a CSV file path generically from:
 * 1. Explicit env var (e.g. CATEGORY_MASTER_CSV)
 * 2. DATA_DIR / HACKFUSION_DATA_DIR env var
 * 3. docs/hackfusion/data (in cwd or parent directory)
 * 4. cwd / parent directory (matching exact filename or prefix*.csv)
 */
export function resolveDataCsvPath(options: {
  envVar: string;
  basePrefix: string;
}): string {
  const explicit = process.env[options.envVar];
  if (explicit) {
    const resolved = path.isAbsolute(explicit)
      ? explicit
      : path.resolve(process.cwd(), explicit);
    if (fs.existsSync(resolved)) return resolved;
  }

  const candidateDirs = [
    process.env.DATA_DIR,
    process.env.HACKFUSION_DATA_DIR,
    path.resolve(process.cwd(), "docs/hackfusion/data"),
    path.resolve(process.cwd(), "../docs/hackfusion/data"),
    process.cwd(),
    path.resolve(process.cwd(), ".."),
  ].filter((d): d is string => Boolean(d));

  for (const dir of candidateDirs) {
    if (!fs.existsSync(dir)) continue;

    const exact = path.join(dir, `${options.basePrefix}.csv`);
    if (fs.existsSync(exact)) return exact;

    const entries = fs.readdirSync(dir);
    const matched = entries.find(
      (name) =>
        name.toLowerCase().startsWith(options.basePrefix.toLowerCase()) &&
        name.toLowerCase().endsWith(".csv")
    );
    if (matched) {
      return path.join(dir, matched);
    }
  }

  throw new Error(
    `Could not locate CSV for "${options.basePrefix}" (env ${options.envVar}). Checked env, docs/hackfusion/data, and workspace root.`
  );
}
