import "dotenv/config";
import assert from "node:assert/strict";
import { createServerClient } from "@supabase/ssr";
import { createClient } from "@supabase/supabase-js";
import { PrismaClient } from "@prisma/client";

const BASE_URL = process.env.TEST_BASE_URL || "http://localhost:3000";

function requireEnv(name: string): string {
  const v = process.env[name]?.trim();
  if (!v) throw new Error(`Missing required env var: ${name}`);
  return v;
}

async function createSessionCookieHeader(
  email: string,
  password: string
): Promise<{ cookieHeader: string; userId: string }> {
  const url = requireEnv("NEXT_PUBLIC_SUPABASE_URL");
  const anonKey = requireEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY");
  const jar = new Map<string, string>();

  const supabase = createServerClient(url, anonKey, {
    cookies: {
      getAll() {
        return Array.from(jar.entries()).map(([name, value]) => ({
          name,
          value,
        }));
      },
      setAll(cookiesToSet) {
        for (const { name, value } of cookiesToSet) {
          if (value === "") jar.delete(name);
          else jar.set(name, value);
        }
      },
    },
  });

  const { data, error } = await supabase.auth.signInWithPassword({
    email,
    password,
  });
  if (error || !data.user) {
    throw new Error(`Sign-in failed for ${email}: ${error?.message}`);
  }

  const cookieHeader = Array.from(jar.entries())
    .map(([k, v]) => `${k}=${v}`)
    .join("; ");

  return { cookieHeader, userId: data.user.id };
}

interface RouteCheckSpec {
  label: string;
  method: "GET" | "POST" | "PUT" | "PATCH";
  path: string;
  body?: unknown;
  expectedNoAuth: number[];
  expectedCitizen: number[];
  expectedAdmin: number[];
}

async function callRoute(
  spec: RouteCheckSpec,
  cookieHeader: string | null
): Promise<number> {
  const headers: Record<string, string> = {};
  if (cookieHeader) headers["cookie"] = cookieHeader;

  let bodyStr: string | undefined;
  if (spec.method !== "GET" && spec.body !== undefined) {
    headers["content-type"] = "application/json";
    bodyStr = JSON.stringify(spec.body);
  }

  const res = await fetch(`${BASE_URL}${spec.path}`, {
    method: spec.method,
    headers,
    body: bodyStr,
    redirect: "manual",
  });
  return res.status;
}

async function runTests() {
  console.log(`Running Phase A5 Auth Matrix & Role Escalation tests against ${BASE_URL}...`);

  const supaUrl = requireEnv("NEXT_PUBLIC_SUPABASE_URL");
  const anonKey = requireEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY");
  const serviceKey = requireEnv("SUPABASE_SERVICE_ROLE_KEY");
  const citizenEmail = requireEnv("DEMO_CITIZEN_EMAIL");
  const citizenPass = requireEnv("DEMO_CITIZEN_PASSWORD");
  const adminEmail = requireEnv("DEMO_ADMIN_EMAIL");
  const adminPass = requireEnv("DEMO_ADMIN_PASSWORD");

  const citizenSession = await createSessionCookieHeader(
    citizenEmail,
    citizenPass
  );
  const adminSession = await createSessionCookieHeader(adminEmail, adminPass);

  // 1. Test user_metadata.role = "admin" privilege escalation is rejected
  const adminSupa = createClient(supaUrl, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const escEmail = `escalation-test-${Date.now()}@example.com`;
  const escPass = "EscalationTest#2026";
  const { data: escCreated, error: escCreateErr } =
    await adminSupa.auth.admin.createUser({
      email: escEmail,
      password: escPass,
      email_confirm: true,
      user_metadata: { full_name: "Escalation Tester" },
      app_metadata: { role: "citizen" },
    });
  assert.equal(escCreateErr, null, "Failed creating escalation test user");
  const escUserId = escCreated.user!.id;

  const prisma = new PrismaClient({
    datasources: {
      db: { url: process.env.DATABASE_URL || process.env.DIRECT_URL },
    },
  });

  let tempCitizenBId: string | null = null;
  let tempReportId: string | null = null;

  try {
    // Client updates user_metadata.role to "admin"
    const escJar = new Map<string, string>();
    const escSsr = createServerClient(supaUrl, anonKey, {
      cookies: {
        getAll() {
          return Array.from(escJar.entries()).map(([name, value]) => ({
            name,
            value,
          }));
        },
        setAll(cookies) {
          for (const { name, value } of cookies) {
            if (value === "") escJar.delete(name);
            else escJar.set(name, value);
          }
        },
      },
    });
    const { error: escSignInErr } = await escSsr.auth.signInWithPassword({
      email: escEmail,
      password: escPass,
    });
    assert.equal(escSignInErr, null);

    const { data: metaUpd, error: metaErr } = await escSsr.auth.updateUser({
      data: { role: "admin" },
    });
    assert.equal(metaErr, null);
    assert.equal(metaUpd.user?.user_metadata?.role, "admin");
    assert.notEqual(metaUpd.user?.app_metadata?.role, "admin");

    const escCookie = Array.from(escJar.entries())
      .map(([k, v]) => `${k}=${v}`)
      .join("; ");

    const escQueueRes = await fetch(`${BASE_URL}/api/officer/queue`, {
      headers: { cookie: escCookie },
      redirect: "manual",
    });
    assert.equal(
      escQueueRes.status,
      403,
      "User with forged user_metadata.role='admin' must still be treated as citizen (403)"
    );
    console.log(
      "Privilege escalation test PASSED: user_metadata.role='admin' -> HTTP 403 on /api/officer/queue"
    );

    // 2. Ownership enforcement: Citizen A requests Citizen B's report by ID
    const citizenBEmail = `citizen-b-${Date.now()}@example.com`;
    const { data: citB } = await adminSupa.auth.admin.createUser({
      email: citizenBEmail,
      password: "CitizenB#2026",
      email_confirm: true,
      app_metadata: { role: "citizen" },
    });
    tempCitizenBId = citB.user!.id;

    const testRef = `CL-2099-TST-${String(Math.floor(10000 + Math.random() * 89999))}`;
    const reportB = await prisma.report.create({
      data: {
        userId: tempCitizenBId,
        trackingRef: testRef,
        originalText: "Test streetlight outage belonging to Citizen B",
        category: "Streetlights",
        structuredDescription: "Streetlight outage belonging to Citizen B",
      },
    });
    tempReportId = reportB.id;

    const citAGetById = await fetch(
      `${BASE_URL}/api/report?id=${encodeURIComponent(reportB.id)}`,
      { headers: { cookie: citizenSession.cookieHeader } }
    );
    assert.ok(
      citAGetById.status === 403 || citAGetById.status === 404,
      `Expected 403 or 404 when Citizen A requests Citizen B report by ID, got ${citAGetById.status}`
    );

    const citAEvidence = await fetch(
      `${BASE_URL}/api/grievances/${encodeURIComponent(reportB.id)}/evidence`,
      { headers: { cookie: citizenSession.cookieHeader } }
    );
    assert.equal(
      citAEvidence.status,
      403,
      `Expected 403 on Citizen B evidence from Citizen A, got ${citAEvidence.status}`
    );

    const citAStatus = await fetch(`${BASE_URL}/api/status`, {
      method: "POST",
      headers: {
        cookie: citizenSession.cookieHeader,
        "content-type": "application/json",
      },
      body: JSON.stringify({ query: testRef }),
    });
    assert.equal(
      citAStatus.status,
      403,
      `Expected 403 when Citizen A tracks Citizen B ref, got ${citAStatus.status}`
    );
    console.log(
      `Ownership enforcement PASSED: Citizen A -> Citizen B report (/api/report?id=${citAGetById.status}, /evidence=${citAEvidence.status}, /status=${citAStatus.status})`
    );

    // 3. Citizen cannot reach /dashboard (redirect) or admin APIs (403)
    const citDashRes = await fetch(`${BASE_URL}/dashboard`, {
      headers: { cookie: citizenSession.cookieHeader },
      redirect: "manual",
    });
    assert.equal(citDashRes.status, 307);
    assert.ok(
      citDashRes.headers.get("location")?.endsWith("/"),
      `Expected citizen /dashboard redirect to /, got ${citDashRes.headers.get("location")}`
    );

    const noAuthDashRes = await fetch(`${BASE_URL}/dashboard`, {
      redirect: "manual",
    });
    assert.equal(noAuthDashRes.status, 307);
    assert.ok(noAuthDashRes.headers.get("location")?.endsWith("/login"));

    const adminDashRes = await fetch(`${BASE_URL}/dashboard`, {
      headers: { cookie: adminSession.cookieHeader },
      redirect: "manual",
    });
    assert.equal(adminDashRes.status, 200);
    console.log(
      `Dashboard access PASSED: no-auth=${noAuthDashRes.status}->/login, citizen=${citDashRes.status}->/, admin=${adminDashRes.status}`
    );

    // 4. Full Route x Identity x Status Matrix matching AUTH_AUDIT.md
    const routes: RouteCheckSpec[] = [
      {
        label: "GET /api/public/reports",
        method: "GET",
        path: "/api/public/reports",
        expectedNoAuth: [200],
        expectedCitizen: [200],
        expectedAdmin: [200],
      },
      {
        label: "GET /api/profile",
        method: "GET",
        path: "/api/profile",
        expectedNoAuth: [401],
        expectedCitizen: [200],
        expectedAdmin: [200],
      },
      {
        label: "GET /api/onboarding/phone/status",
        method: "GET",
        path: "/api/onboarding/phone/status",
        expectedNoAuth: [401],
        expectedCitizen: [200],
        expectedAdmin: [200],
      },
      {
        label: "POST /api/onboarding/phone/send (bad body)",
        method: "POST",
        path: "/api/onboarding/phone/send",
        body: { phone: "invalid" },
        expectedNoAuth: [401],
        expectedCitizen: [400],
        expectedAdmin: [400],
      },
      {
        label: "POST /api/onboarding/phone/verify (bad body)",
        method: "POST",
        path: "/api/onboarding/phone/verify",
        body: { phone: "invalid" },
        expectedNoAuth: [401],
        expectedCitizen: [400],
        expectedAdmin: [400],
      },
      {
        label: "POST /api/onboarding/phone/skip",
        method: "POST",
        path: "/api/onboarding/phone/skip",
        body: {},
        expectedNoAuth: [401],
        expectedCitizen: [200],
        expectedAdmin: [200],
      },
      {
        label: "GET /api/report",
        method: "GET",
        path: "/api/report",
        expectedNoAuth: [401],
        expectedCitizen: [200],
        expectedAdmin: [200],
      },
      {
        label: "POST /api/report (empty body -> 400 after auth)",
        method: "POST",
        path: "/api/report",
        body: {},
        expectedNoAuth: [401],
        expectedCitizen: [400],
        expectedAdmin: [400],
      },
      {
        label: "POST /api/extract (empty body -> 400 after auth)",
        method: "POST",
        path: "/api/extract",
        body: {},
        expectedNoAuth: [401],
        expectedCitizen: [400],
        expectedAdmin: [400],
      },
      {
        label: "POST /api/followup (empty body -> 400 after auth)",
        method: "POST",
        path: "/api/followup",
        body: {},
        expectedNoAuth: [401],
        expectedCitizen: [400],
        expectedAdmin: [400],
      },
      {
        label: "POST /api/transcribe (empty -> 400 after auth)",
        method: "POST",
        path: "/api/transcribe",
        expectedNoAuth: [401],
        expectedCitizen: [400],
        expectedAdmin: [400],
      },
      {
        label: "POST /api/upload (empty -> 400/500 after auth)",
        method: "POST",
        path: "/api/upload",
        expectedNoAuth: [401],
        expectedCitizen: [400, 500],
        expectedAdmin: [400, 500],
      },
      {
        label: "GET /api/geocode (missing lat/lng -> 400 after auth)",
        method: "GET",
        path: "/api/geocode",
        expectedNoAuth: [401],
        expectedCitizen: [400],
        expectedAdmin: [400],
      },
      {
        label: "POST /api/status (empty query -> 400 after auth)",
        method: "POST",
        path: "/api/status",
        body: { query: "" },
        expectedNoAuth: [401],
        expectedCitizen: [400],
        expectedAdmin: [400],
      },
      {
        label: "POST /api/grievances/[id]/confirm (other's ID)",
        method: "POST",
        path: `/api/grievances/${reportB.id}/confirm`,
        body: {},
        expectedNoAuth: [401],
        expectedCitizen: [403],
        expectedAdmin: [400],
      },
      {
        label: "POST /api/grievances/[id]/dispute (other's ID)",
        method: "POST",
        path: `/api/grievances/${reportB.id}/dispute`,
        body: {},
        expectedNoAuth: [401],
        expectedCitizen: [403],
        expectedAdmin: [400],
      },
      {
        label: "GET /api/grievances/[id]/evidence (other's ID)",
        method: "GET",
        path: `/api/grievances/${reportB.id}/evidence`,
        expectedNoAuth: [401],
        expectedCitizen: [403],
        expectedAdmin: [200],
      },
      {
        label: "POST /api/grievances/[id]/override",
        method: "POST",
        path: `/api/grievances/${reportB.id}/override`,
        body: {},
        expectedNoAuth: [401],
        expectedCitizen: [403],
        expectedAdmin: [400],
      },
      {
        label: "GET /api/officer/queue",
        method: "GET",
        path: "/api/officer/queue",
        expectedNoAuth: [401],
        expectedCitizen: [403],
        expectedAdmin: [200],
      },
      {
        label: "POST /api/officer/review",
        method: "POST",
        path: "/api/officer/review",
        body: {},
        expectedNoAuth: [401],
        expectedCitizen: [403],
        expectedAdmin: [400],
      },
      {
        label: "GET /api/clusters",
        method: "GET",
        path: "/api/clusters",
        expectedNoAuth: [401],
        expectedCitizen: [403],
        expectedAdmin: [200],
      },
      {
        label: "GET /api/clusters/config",
        method: "GET",
        path: "/api/clusters/config",
        expectedNoAuth: [401],
        expectedCitizen: [403],
        expectedAdmin: [200],
      },
      {
        label: "PUT /api/clusters/config",
        method: "PUT",
        path: "/api/clusters/config",
        body: {},
        expectedNoAuth: [401],
        expectedCitizen: [403],
        expectedAdmin: [400],
      },
      {
        label: "GET /api/incidents/[id]",
        method: "GET",
        path: "/api/incidents/nonexistent-id-000",
        expectedNoAuth: [401],
        expectedCitizen: [403],
        expectedAdmin: [404],
      },
      {
        label: "PATCH /api/incidents/[id]",
        method: "PATCH",
        path: "/api/incidents/nonexistent-id-000",
        body: { status: "IN_PROGRESS" },
        expectedNoAuth: [401],
        expectedCitizen: [403],
        expectedAdmin: [404],
      },
      {
        label: "POST /api/incidents/[id]/escalate",
        method: "POST",
        path: "/api/incidents/nonexistent-id-000/escalate",
        body: {},
        expectedNoAuth: [401],
        expectedCitizen: [403],
        expectedAdmin: [404],
      },
      {
        label: "POST /api/incidents/[id]/unlink",
        method: "POST",
        path: "/api/incidents/nonexistent-id-000/unlink",
        body: { reportId: "x" },
        expectedNoAuth: [401],
        expectedCitizen: [403],
        expectedAdmin: [404],
      },
      {
        label: "GET /api/outbox",
        method: "GET",
        path: "/api/outbox",
        expectedNoAuth: [401],
        expectedCitizen: [403],
        expectedAdmin: [200],
      },
      {
        label: "GET /api/sla/bottlenecks",
        method: "GET",
        path: "/api/sla/bottlenecks",
        expectedNoAuth: [401],
        expectedCitizen: [403],
        expectedAdmin: [200],
      },
      {
        label: "GET /api/cron/sla",
        method: "GET",
        path: "/api/cron/sla",
        expectedNoAuth: [401],
        expectedCitizen: [403],
        expectedAdmin: [200],
      },
      {
        label: "GET /api/mock/categories",
        method: "GET",
        path: "/api/mock/categories",
        expectedNoAuth: [401],
        expectedCitizen: [200],
        expectedAdmin: [200],
      },
      {
        label: "GET /api/mock/departments",
        method: "GET",
        path: "/api/mock/departments",
        expectedNoAuth: [401],
        expectedCitizen: [200],
        expectedAdmin: [200],
      },
      {
        label: "POST /api/mock/catalog/invalidate",
        method: "POST",
        path: "/api/mock/catalog/invalidate",
        body: {},
        expectedNoAuth: [401],
        expectedCitizen: [403],
        expectedAdmin: [200],
      },
      {
        label: "GET /api/mock/grievances",
        method: "GET",
        path: "/api/mock/grievances",
        expectedNoAuth: [401],
        expectedCitizen: [403],
        expectedAdmin: [200],
      },
      {
        label: "POST /api/mock/grievances",
        method: "POST",
        path: "/api/mock/grievances",
        body: {},
        expectedNoAuth: [401],
        expectedCitizen: [403],
        expectedAdmin: [400],
      },
      {
        label: "GET /api/mock/grievances/[id]",
        method: "GET",
        path: "/api/mock/grievances/nonexistent-id-000",
        expectedNoAuth: [401],
        expectedCitizen: [403],
        expectedAdmin: [404],
      },
      {
        label: "PATCH /api/mock/grievances/[id]",
        method: "PATCH",
        path: "/api/mock/grievances/nonexistent-id-000",
        body: {},
        expectedNoAuth: [401],
        expectedCitizen: [403],
        expectedAdmin: [400],
      },
      {
        label: "GET /api/mock/history/search",
        method: "GET",
        path: "/api/mock/history/search",
        expectedNoAuth: [401],
        expectedCitizen: [403],
        expectedAdmin: [200],
      },
      {
        label: "POST /api/mock/webhook/[mock_webhook_id]",
        method: "POST",
        path: "/api/mock/webhook/test-hook",
        body: {},
        expectedNoAuth: [401],
        expectedCitizen: [403],
        expectedAdmin: [200, 202, 400, 404],
      },
    ];

    console.log("\n=== ROUTE x IDENTITY x STATUS CODE MATRIX ===");
    console.log(
      `${"Route".padEnd(48)} | NoAuth | Citizen | Admin`
    );
    console.log("-".repeat(74));

    let failures = 0;
    for (const r of routes) {
      const sNo = await callRoute(r, null);
      const sCit = await callRoute(r, citizenSession.cookieHeader);
      const sAdm = await callRoute(r, adminSession.cookieHeader);

      const ok =
        r.expectedNoAuth.includes(sNo) &&
        r.expectedCitizen.includes(sCit) &&
        r.expectedAdmin.includes(sAdm);

      const statusTag = ok ? "OK" : "FAIL";
      if (!ok) failures += 1;

      console.log(
        `${r.label.padEnd(48)} | ${String(sNo).padEnd(6)} | ${String(sCit).padEnd(7)} | ${String(sAdm).padEnd(5)} [${statusTag}]`
      );
    }

    assert.equal(failures, 0, `${failures} route protection assertion(s) failed`);
    console.log("\nAll Phase A5 Auth Matrix & Role Escalation tests passed.");
  } finally {
    if (tempReportId) {
      await prisma.report.delete({ where: { id: tempReportId } }).catch(() => {});
    }
    if (tempCitizenBId) {
      await adminSupa.auth.admin.deleteUser(tempCitizenBId).catch(() => {});
    }
    await adminSupa.auth.admin.deleteUser(escUserId).catch(() => {});
    await prisma.$disconnect();
  }
}

runTests();
