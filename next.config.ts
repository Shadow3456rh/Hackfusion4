import fs from "node:fs";
import path from "node:path";
import type { NextConfig } from "next";

// Fallback: load parent workspace ../.env when running from CivitasLens/ without a local .env
const parentEnvPath = path.resolve(process.cwd(), "..", ".env");
if (fs.existsSync(parentEnvPath)) {
  const raw = fs.readFileSync(parentEnvPath, "utf-8");
  for (const line of raw.split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!m) continue;
    const [, key] = m;
    if (process.env[key]) continue;
    let val = m[2].trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    } else {
      val = val.split(/\s+#/)[0].trim();
    }
    if (val) process.env[key] = val;
  }
}

const nextConfig: NextConfig = {
  output: "standalone",
  images: {
    remotePatterns: [
      {
        protocol: "https",
        hostname: "**.supabase.co",
      },
      {
        protocol: "https",
        hostname: "**.supabase.in",
      },
    ],
  },
  experimental: {
    serverActions: {
      bodySizeLimit: "10mb",
    },
  },
};

export default nextConfig;
