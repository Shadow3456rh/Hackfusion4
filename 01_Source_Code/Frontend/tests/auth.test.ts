import "dotenv/config";
import assert from "node:assert/strict";
import { createServerClient } from "@supabase/ssr";
import { createClient } from "@supabase/supabase-js";
import { PrismaClient } from "@prisma/client";
import { sanitizeNextPath } from "../src/lib/auth/redirect";

const BASE_URL = process.env.TEST_BASE_URL || "http://localhost:3000";

function requireEnv(name: string): string {
  const val = process.env[name]?.trim();
  if (!val) throw new Error(`Missing required env var: ${name}`);
  return val;
}

async function signInCookieJar(email: string, password: string) {
  const url = requireEnv("NEXT_PUBLIC_SUPABASE_URL");
  const anonKey = requireEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY");
  const jar = new Map<string, string>();

  const ssr = createServerClient(url, anonKey, {
    cookies: {
      getAll() {
        return Array.from(jar.entries()).map(([name, value]) => ({
          name,
          value,
        }));
      },
      setAll(cookies) {
        for (const { name, value } of cookies) {
          if (value === "") jar.delete(name);
          else jar.set(name, value);
        }
      },
    },
  });

  const { data, error } = await ssr.auth.signInWithPassword({ email, password });
  if (error || !data.user) {
    throw new Error(`Sign-in failed for ${email}: ${error?.message}`);
  }

  const cookieHeader = Array.from(jar.entries())
    .map(([k, v]) => `${k}=${v}`)
    .join("; ");

  return { user: data.user, cookieHeader, ssr };
}

async function runTests() {
  console.log("Running Phase A6 consolidated auth & security test suite (tests/auth.test.ts)...");

  const supaUrl = requireEnv("NEXT_PUBLIC_SUPABASE_URL");
  const anonKey = requireEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY");
  const serviceKey = requireEnv("SUPABASE_SERVICE_ROLE_KEY");
  const adminEmail = requireEnv("DEMO_ADMIN_EMAIL");
  const adminPassword = requireEnv("DEMO_ADMIN_PASSWORD");

  const adminSupa = createClient(supaUrl, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const prisma = new PrismaClient({
    datasources: {
      db: { url: process.env.DATABASE_URL || process.env.DIRECT_URL },
    },
  });

  // 1. Open redirect validator
  assert.equal(sanitizeNextPath("https://evil.com"), "/report");
  assert.equal(sanitizeNextPath("//evil.com"), "/report");
  assert.equal(sanitizeNextPath("/\\evil.com"), "/report");
  assert.equal(sanitizeNextPath("/%2f/evil.com"), "/report");
  assert.equal(sanitizeNextPath("/%5cevil.com"), "/report");
  assert.equal(sanitizeNextPath("javascript:alert(1)"), "/report");
  assert.equal(sanitizeNextPath("/login"), "/report");
  assert.equal(sanitizeNextPath("/auth/callback"), "/report");
  assert.equal(sanitizeNextPath("/report"), "/report");
  assert.equal(sanitizeNextPath("/my-reports?status=OPEN"), "/my-reports?status=OPEN");
  console.log("1. Open redirect validator PASSED");

  // 2. Unauthenticated API access
  const unauthChecks = [
    { method: "GET", path: "/api/report" },
    { method: "POST", path: "/api/report" },
    { method: "GET", path: "/api/profile" },
    { method: "GET", path: "/api/officer/queue" },
    { method: "GET", path: "/api/clusters" },
    { method: "GET", path: "/api/outbox" },
  ];
  for (const chk of unauthChecks) {
    const res = await fetch(`${BASE_URL}${chk.path}`, {
      method: chk.method,
      redirect: "manual",
    });
    assert.equal(
      res.status,
      401,
      `Expected 401 for unauthenticated ${chk.method} ${chk.path}, got ${res.status}`
    );
  }
  const unauthDash = await fetch(`${BASE_URL}/dashboard`, { redirect: "manual" });
  assert.equal(unauthDash.status, 307);
  assert.ok(unauthDash.headers.get("location")?.endsWith("/login"));
  console.log("2. Unauthenticated API & page access PASSED");

  // Create two isolated temporary citizens (Citizen A & Citizen B)
  const suffix = Date.now();
  const emailA = `cit-a-${suffix}@example.com`;
  const emailB = `cit-b-${suffix}@example.com`;
  const pass = "TestCitizen2026";

  const { data: createdA, error: errA } = await adminSupa.auth.admin.createUser({
    email: emailA,
    password: pass,
    email_confirm: true,
    user_metadata: { full_name: "Citizen Alpha" },
    app_metadata: { role: "citizen" },
  });
  const { data: createdB, error: errB } = await adminSupa.auth.admin.createUser({
    email: emailB,
    password: pass,
    email_confirm: true,
    user_metadata: { full_name: "Citizen Beta" },
    app_metadata: { role: "citizen" },
  });
  assert.equal(errA, null);
  assert.equal(errB, null);
  const idA = createdA.user!.id;
  const idB = createdB.user!.id;

  const createdReportIds: string[] = [];

  try {
    // Skip phone prompt for A & B so middleware allows API/page navigation cleanly
    await prisma.profile.upsert({
      where: { id: idA },
      create: {
        id: idA,
        fullName: "Citizen Alpha",
        email: emailA,
        phone: "+919876543210",
        phoneVerified: true,
        phonePromptSkipped: true,
      },
      update: {
        fullName: "Citizen Alpha",
        email: emailA,
        phone: "+919876543210",
        phoneVerified: true,
        phonePromptSkipped: true,
      },
    });
    await prisma.profile.upsert({
      where: { id: idB },
      create: {
        id: idB,
        fullName: "Citizen Beta",
        email: emailB,
        phonePromptSkipped: true,
      },
      update: {
        fullName: "Citizen Beta",
        email: emailB,
        phonePromptSkipped: true,
      },
    });

    const sessA = await signInCookieJar(emailA, pass);
    const sessB = await signInCookieJar(emailB, pass);
    const sessAdmin = await signInCookieJar(adminEmail, adminPassword);

    // 3. Role escalation attempt: Citizen A sets user_metadata.role = "admin"
    const { data: escalated, error: escErr } = await sessA.ssr.auth.updateUser({
      data: { role: "admin" },
    });
    assert.equal(escErr, null);
    assert.equal(escalated.user?.user_metadata?.role, "admin");

    const escQueueRes = await fetch(`${BASE_URL}/api/officer/queue`, {
      headers: { cookie: sessA.cookieHeader },
    });
    assert.equal(
      escQueueRes.status,
      403,
      "Escalated user_metadata.role='admin' must receive 403 on admin API"
    );
    const escDashRes = await fetch(`${BASE_URL}/dashboard`, {
      headers: { cookie: sessA.cookieHeader },
      redirect: "manual",
    });
    assert.equal(escDashRes.status, 307);
    assert.ok(escDashRes.headers.get("location")?.endsWith("/"));
    console.log("3. Role escalation prevention PASSED");

    // 4. phone_verified tampering (both Supabase RLS & PATCH /api/profile)
    const directClientA = createClient(supaUrl, anonKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    await directClientA.auth.signInWithPassword({ email: emailB, password: pass });
    const { error: tamperRlsErr } = await directClientA
      .from("profiles")
      .update({ phone_verified: true })
      .eq("id", idB);
    assert.ok(tamperRlsErr !== null, "Direct client phone_verified update must fail");

    await fetch(`${BASE_URL}/api/profile`, {
      method: "PATCH",
      headers: {
        cookie: sessB.cookieHeader,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        fullName: "Citizen Beta",
        phoneVerified: true,
        role: "admin",
      }),
    });
    const profB = await prisma.profile.findUnique({ where: { id: idB } });
    assert.equal(profB?.phoneVerified, false, "PATCH /api/profile must never set phoneVerified=true");
    console.log("4. phone_verified tampering prevention PASSED");

    // 5. Profile-derived CitizenIdentity + Identity-hiding masking + Ownership enforcement + Admin AuditLog UUID
    const identityHiddenCat = await prisma.category.findFirstOrThrow({
      where: { identity_hiding: true },
      orderBy: { category_id: "asc" },
    });

    // Citizen A submits an identity-hiding report while trying to spoof citizenIdentity in body
    const submitRes = await fetch(`${BASE_URL}/api/report`, {
      method: "POST",
      headers: {
        cookie: sessA.cookieHeader,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        originalText: `Harassment complaint near Sitabuldi submitted by Citizen Alpha (${emailA}, +919876543210)`,
        originalLanguage: "en",
        categoryId: identityHiddenCat.category_id,
        category: identityHiddenCat.category,
        subcategory: identityHiddenCat.subcategory,
        confidence: 0.92,
        structuredDescription: `Citizen Alpha (${emailA}) reported an identity-sensitive grievance near Sitabuldi.`,
        locationText: "Sitabuldi, Nagpur",
        severity: 4,
        citizenIdentity: {
          name: "Spoofed Name",
          email: "spoofed@evil.com",
          phone: "+910000000000",
        },
      }),
    });
    assert.equal(submitRes.status, 200, "Citizen A report submission should succeed");
    const submitJson = await submitRes.json();
    const reportAId = submitJson.data.id as string;
    const reportARef = submitJson.data.trackingRef as string;
    createdReportIds.push(reportAId);

    // Verify DB userId + profile-sourced CitizenIdentity (spoofed body ignored!)
    const dbReportA = await prisma.report.findUniqueOrThrow({
      where: { id: reportAId },
      include: { citizenIdentity: true },
    });
    assert.equal(dbReportA.userId, idA, "Report.userId must match verified Supabase user");
    assert.equal(dbReportA.identityHidden, true);
    assert.equal(dbReportA.citizenIdentity?.name, "Citizen Alpha");
    assert.equal(dbReportA.citizenIdentity?.email, emailA);
    assert.equal(dbReportA.citizenIdentity?.phone, "+919876543210");

    // Ownership enforcement: Citizen B cannot see Citizen A's report in /api/report or access it by ID
    const listBRes = await fetch(`${BASE_URL}/api/report`, {
      headers: { cookie: sessB.cookieHeader },
    });
    assert.equal(listBRes.status, 200);
    const listBJson = await listBRes.json();
    assert.equal(
      (listBJson.data as Array<{ id: string }>).some((r) => r.id === reportAId),
      false,
      "Citizen B's /api/report list must not contain Citizen A's report"
    );

    const bGetA = await fetch(`${BASE_URL}/api/report?id=${reportAId}`, {
      headers: { cookie: sessB.cookieHeader },
    });
    assert.equal(bGetA.status, 403);

    const bEvA = await fetch(`${BASE_URL}/api/grievances/${reportAId}/evidence`, {
      headers: { cookie: sessB.cookieHeader },
    });
    assert.equal(bEvA.status, 403);

    const bStatusA = await fetch(`${BASE_URL}/api/status`, {
      method: "POST",
      headers: {
        cookie: sessB.cookieHeader,
        "content-type": "application/json",
      },
      body: JSON.stringify({ query: reportARef }),
    });
    if (bStatusA.status !== 403) {
      console.error("DEBUG bStatusA body:", await bStatusA.text());
    }
    assert.equal(bStatusA.status, 403);

    // Citizen A sees their own report in GET /api/report
    const listARes = await fetch(`${BASE_URL}/api/report`, {
      headers: { cookie: sessA.cookieHeader },
    });
    const listAJson = await listARes.json();
    assert.ok(
      (listAJson.data as Array<{ id: string }>).some((r) => r.id === reportAId),
      "Citizen A's /api/report must return their submitted report"
    );

    // Admin sees Citizen A's report with masked identity on /api/officer/queue
    const adminQueueRes = await fetch(
      `${BASE_URL}/api/officer/queue?reportId=${encodeURIComponent(reportAId)}`,
      { headers: { cookie: sessAdmin.cookieHeader } }
    );
    assert.equal(adminQueueRes.status, 200);
    const adminQueueJson = await adminQueueRes.json();
    const qItem = adminQueueJson.data?.[0];
    assert.ok(qItem, "Admin queue should return Citizen A's report");
    assert.equal(qItem.identityHidden, true);
    assert.equal(qItem.citizenIdentity?.masked, true);
    assert.notEqual(qItem.citizenIdentity?.email, emailA);
    assert.notEqual(qItem.citizenIdentity?.phone, "+919876543210");
    assert.ok(!String(qItem.structuredDescription).includes(emailA));

    // Admin performs HUMAN_OFFICER review action -> AuditLog stores admin's Supabase UUID
    const reviewRes = await fetch(`${BASE_URL}/api/officer/review`, {
      method: "POST",
      headers: {
        cookie: sessAdmin.cookieHeader,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        reportId: reportAId,
        action: "APPROVE",
        reasoning: "Phase A6 audit UUID verification",
      }),
    });
    assert.equal(reviewRes.status, 200);

    const humanAudit = await prisma.auditLog.findFirst({
      where: {
        grievanceId: reportAId,
        actor: "HUMAN_OFFICER",
      },
      orderBy: { timestamp: "desc" },
    });
    assert.ok(humanAudit, "Expected HUMAN_OFFICER AuditLog row");
    assert.equal(
      humanAudit.userId,
      sessAdmin.user.id,
      "HUMAN_OFFICER AuditLog.userId must match signed-in Supabase admin UUID"
    );

    console.log("5. Ownership, profile-derived CitizenIdentity, masking & HUMAN_OFFICER audit UUID PASSED");
    console.log("\nAll Phase A6 consolidated auth tests passed.");
  } finally {
    for (const rid of createdReportIds) {
      await prisma.report.delete({ where: { id: rid } }).catch(() => {});
    }
    await adminSupa.auth.admin.deleteUser(idA).catch(() => {});
    await adminSupa.auth.admin.deleteUser(idB).catch(() => {});
    await prisma.$disconnect();
  }
}

runTests();
