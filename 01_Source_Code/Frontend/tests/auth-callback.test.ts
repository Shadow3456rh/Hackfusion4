import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import type { User } from "@supabase/supabase-js";
import {
  getLoginQueryErrorMessage,
  sanitizeNextPath,
} from "../src/lib/auth/redirect";
import { handleAuthCallback } from "../src/lib/auth/callback-handler";

function makeFakeUser(overrides: Partial<User> = {}): User {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    aud: "authenticated",
    role: "authenticated",
    email: "citizen@example.com",
    app_metadata: { role: "citizen" },
    user_metadata: { full_name: "Aarav Sharma" },
    created_at: new Date().toISOString(),
    ...overrides,
  } as User;
}

async function runTests() {
  console.log("Running Phase A3 redirect validator & OAuth callback tests...");

  // 1. Open redirect validator tests
  assert.equal(sanitizeNextPath("https://evil.com"), "/report");
  assert.equal(sanitizeNextPath("http://evil.com/report"), "/report");
  assert.equal(sanitizeNextPath("//evil.com"), "/report");
  assert.equal(sanitizeNextPath("/\\evil.com"), "/report");
  assert.equal(sanitizeNextPath("/%2f/evil.com"), "/report");
  assert.equal(sanitizeNextPath("/%5cevil.com"), "/report");
  assert.equal(sanitizeNextPath("javascript:alert(1)"), "/report");
  assert.equal(sanitizeNextPath("/login"), "/report");
  assert.equal(sanitizeNextPath("/auth/callback?code=123"), "/report");
  assert.equal(sanitizeNextPath(null), "/report");
  assert.equal(sanitizeNextPath(""), "/report");

  assert.equal(sanitizeNextPath("/report"), "/report");
  assert.equal(sanitizeNextPath("/my-reports?tab=open"), "/my-reports?tab=open");
  assert.equal(sanitizeNextPath("/profile"), "/profile");
  assert.equal(sanitizeNextPath("/"), "/");

  assert.ok(getLoginQueryErrorMessage("oauth_denied"));
  assert.ok(getLoginQueryErrorMessage("oauth_missing_code"));
  assert.ok(getLoginQueryErrorMessage("oauth_exchange_failed"));
  assert.equal(getLoginQueryErrorMessage("arbitrary_spoofed_text"), null);

  // 2. Missing code -> redirect to /login?authError=oauth_missing_code
  const missingCodeRes = await handleAuthCallback(
    new NextRequest("http://localhost:3000/auth/callback")
  );
  assert.equal(missingCodeRes.status, 307);
  assert.equal(
    missingCodeRes.headers.get("location"),
    "http://localhost:3000/login?authError=oauth_missing_code"
  );

  // 3. Denied consent -> redirect to /login?authError=oauth_denied
  const deniedRes = await handleAuthCallback(
    new NextRequest("http://localhost:3000/auth/callback?error=access_denied")
  );
  assert.equal(deniedRes.status, 307);
  assert.equal(
    deniedRes.headers.get("location"),
    "http://localhost:3000/login?authError=oauth_denied"
  );

  // 4. Exchange failure -> redirect to /login?authError=oauth_exchange_failed
  const exchangeFailRes = await handleAuthCallback(
    new NextRequest("http://localhost:3000/auth/callback?code=bad-code"),
    {
      createClient: () => ({
        auth: {
          exchangeCodeForSession: async () => ({
            data: { user: null },
            error: new Error("Invalid grant"),
          }),
          getUser: async () => ({ data: { user: null }, error: null }),
        },
      }),
    }
  );
  assert.equal(exchangeFailRes.status, 307);
  assert.equal(
    exchangeFailRes.headers.get("location"),
    "http://localhost:3000/login?authError=oauth_exchange_failed"
  );

  // 5. Valid citizen exchange with evil next -> sanitized to /report + cookie preserved
  const evilNextRes = await handleAuthCallback(
    new NextRequest(
      "http://localhost:3000/auth/callback?code=ok&next=https://evil.com"
    ),
    {
      phoneOnboardingEnabled: false,
      loadOrSyncProfile: async () => ({
        phoneVerified: false,
        phonePromptSkipped: false,
      }),
      createClient: (_req, onCookiesSet) => ({
        auth: {
          exchangeCodeForSession: async () => {
            onCookiesSet([{ name: "sb-test-auth", value: "token" }]);
            return { data: { user: makeFakeUser() }, error: null };
          },
          getUser: async () => ({ data: { user: makeFakeUser() }, error: null }),
        },
      }),
    }
  );
  assert.equal(evilNextRes.status, 307);
  assert.equal(
    evilNextRes.headers.get("location"),
    "http://localhost:3000/report"
  );
  assert.ok(evilNextRes.headers.get("set-cookie")?.includes("sb-test-auth=token"));

  // 6. Valid citizen with safe next -> /my-reports
  const safeNextRes = await handleAuthCallback(
    new NextRequest(
      "http://localhost:3000/auth/callback?code=ok&next=/my-reports"
    ),
    {
      phoneOnboardingEnabled: false,
      loadOrSyncProfile: async () => ({
        phoneVerified: true,
        phonePromptSkipped: false,
      }),
      createClient: () => ({
        auth: {
          exchangeCodeForSession: async () => ({
            data: { user: makeFakeUser() },
            error: null,
          }),
          getUser: async () => ({ data: { user: makeFakeUser() }, error: null }),
        },
      }),
    }
  );
  assert.equal(safeNextRes.status, 307);
  assert.equal(
    safeNextRes.headers.get("location"),
    "http://localhost:3000/my-reports"
  );

  // 7. New/unverified citizen when phone onboarding is enabled -> /onboarding/phone
  const onboardingRes = await handleAuthCallback(
    new NextRequest("http://localhost:3000/auth/callback?code=ok&next=/report"),
    {
      phoneOnboardingEnabled: true,
      loadOrSyncProfile: async () => ({
        phoneVerified: false,
        phonePromptSkipped: false,
      }),
      createClient: () => ({
        auth: {
          exchangeCodeForSession: async () => ({
            data: { user: makeFakeUser() },
            error: null,
          }),
          getUser: async () => ({ data: { user: makeFakeUser() }, error: null }),
        },
      }),
    }
  );
  assert.equal(onboardingRes.status, 307);
  assert.equal(
    onboardingRes.headers.get("location"),
    "http://localhost:3000/onboarding/phone"
  );

  // 8. Admin user -> /dashboard
  const adminUser = makeFakeUser({ app_metadata: { role: "admin" } });
  const adminRes = await handleAuthCallback(
    new NextRequest("http://localhost:3000/auth/callback?code=ok&next=/report"),
    {
      phoneOnboardingEnabled: true,
      createClient: () => ({
        auth: {
          exchangeCodeForSession: async () => ({
            data: { user: adminUser },
            error: null,
          }),
          getUser: async () => ({ data: { user: adminUser }, error: null }),
        },
      }),
    }
  );
  assert.equal(adminRes.status, 307);
  assert.equal(
    adminRes.headers.get("location"),
    "http://localhost:3000/dashboard"
  );

  console.log("All Phase A3 redirect & callback tests passed.");
}

runTests();
