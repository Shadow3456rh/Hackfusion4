import "dotenv/config";
import assert from "node:assert/strict";
import { createClient } from "@supabase/supabase-js";
import {
  buildAndValidateE164,
  maskPhoneForLog,
  splitE164Phone,
  validateE164Phone,
} from "../src/lib/auth/phone";
import {
  checkAndRecordPhoneSend,
  getPhoneMockHint,
  getPhoneVerificationMode,
  setPendingMockPhone,
  verifyPendingMockOtp,
} from "../src/lib/auth/phone-server";
import { resolveMiddlewareDecision } from "../src/lib/auth/middleware-rules";

async function runTests() {
  console.log("Running Phase A4 phone verification tests...");

  // 1. E.164 validator & masking tests
  const validIn = buildAndValidateE164("+91", "98765 43210");
  assert.equal(validIn.valid, true);
  assert.equal(validIn.e164, "+919876543210");

  const validUs = buildAndValidateE164("+1", "(415) 555-2671");
  assert.equal(validUs.valid, true);
  assert.equal(validUs.e164, "+14155552671");

  const shortIn = buildAndValidateE164("+91", "987654321");
  assert.equal(shortIn.valid, false);

  const missingPlus = validateE164Phone("919876543210");
  assert.equal(missingPlus.valid, false);

  assert.deepEqual(splitE164Phone("+919876543210"), {
    countryCode: "+91",
    localNumber: "9876543210",
  });
  assert.equal(maskPhoneForLog("+919876541234"), "+91XXXXXX1234");

  // 2. Resend cooldown (60s) & hourly send cap (5/hour/user)
  const store = new Map();
  const userId = "user-rate-limit-test";
  const t0 = 1_700_000_000_000;

  const s1 = checkAndRecordPhoneSend(userId, t0, store);
  assert.equal(s1.allowed, true);
  assert.equal(s1.remainingThisHour, 4);

  // Within 60s cooldown -> blocked
  const cooldownBlocked = checkAndRecordPhoneSend(userId, t0 + 30_000, store);
  assert.equal(cooldownBlocked.allowed, false);
  assert.equal(cooldownBlocked.reason, "cooldown");
  assert.equal(cooldownBlocked.retryAfterSeconds, 30);

  // Remaining 4 sends spaced 61s apart -> all allowed
  for (let i = 1; i <= 4; i++) {
    const res = checkAndRecordPhoneSend(userId, t0 + i * 61_000, store);
    assert.equal(res.allowed, true);
    assert.equal(res.remainingThisHour, 4 - i);
  }

  // 6th send within the hour (after 61s cooldown) -> hourly_limit
  const hourlyBlocked = checkAndRecordPhoneSend(userId, t0 + 5 * 61_000, store);
  assert.equal(hourlyBlocked.allowed, false);
  assert.equal(hourlyBlocked.reason, "hourly_limit");
  assert.ok(hourlyBlocked.retryAfterSeconds > 0);

  // After 1 hour window passes -> allowed again
  const afterHour = checkAndRecordPhoneSend(
    userId,
    t0 + 60 * 60 * 1000 + 1000,
    store
  );
  assert.equal(afterHour.allowed, true);

  // 3. Mock-mode OTP verification & Supabase mode mock-hint suppression
  const originalMode = process.env.PHONE_VERIFICATION_MODE;
  const originalOtp = process.env.PHONE_MOCK_OTP;
  try {
    process.env.PHONE_VERIFICATION_MODE = "mock";
    process.env.PHONE_MOCK_OTP = "123456";
    assert.equal(getPhoneVerificationMode(), "mock");
    assert.equal(getPhoneMockHint(), "Demo mode: use code 123456");

    setPendingMockPhone("user-mock-1", "+919876543210", t0);
    assert.equal(
      verifyPendingMockOtp("user-mock-1", "+919876543210", "000000", t0 + 1000)
        .valid,
      false
    );
    assert.equal(
      verifyPendingMockOtp("user-mock-1", "+919999999999", "123456", t0 + 1000)
        .valid,
      false
    );
    assert.equal(
      verifyPendingMockOtp("user-mock-1", "+919876543210", "123456", t0 + 1000)
        .valid,
      true
    );

    // Expired mock OTP
    setPendingMockPhone("user-mock-exp", "+919876543210", t0, 5000);
    assert.equal(
      verifyPendingMockOtp("user-mock-exp", "+919876543210", "123456", t0 + 6000)
        .valid,
      false
    );

    // Supabase mode must NEVER expose mock hint
    process.env.PHONE_VERIFICATION_MODE = "supabase";
    assert.equal(getPhoneVerificationMode(), "supabase");
    assert.equal(getPhoneMockHint(), null);
  } finally {
    if (originalMode === undefined) delete process.env.PHONE_VERIFICATION_MODE;
    else process.env.PHONE_VERIFICATION_MODE = originalMode;
    if (originalOtp === undefined) delete process.env.PHONE_MOCK_OTP;
    else process.env.PHONE_MOCK_OTP = originalOtp;
  }

  // 4. Middleware redirect sequence verification (no loops)
  const sequences = {
    newUser: [
      { path: "/", expected: "redirect:/onboarding/phone" },
      { path: "/report", expected: "redirect:/onboarding/phone" },
      { path: "/login", expected: "redirect:/onboarding/phone" },
      { path: "/onboarding/phone", expected: "next" },
      { path: "/auth/callback", expected: "next" },
      { path: "/api/onboarding/phone/send", expected: "next" },
    ],
    skippedUser: [
      { path: "/", expected: "next" },
      { path: "/report", expected: "next" },
      { path: "/profile", expected: "next" },
      { path: "/onboarding/phone", expected: "next" },
      { path: "/login", expected: "redirect:/" },
    ],
    verifiedUser: [
      { path: "/", expected: "next" },
      { path: "/report", expected: "next" },
      { path: "/profile", expected: "next" },
      { path: "/onboarding/phone", expected: "redirect:/" },
      { path: "/dashboard", expected: "redirect:/" },
    ],
    admin: [
      { path: "/", expected: "redirect:/dashboard" },
      { path: "/report", expected: "redirect:/dashboard" },
      { path: "/onboarding/phone", expected: "redirect:/dashboard" },
      { path: "/dashboard", expected: "next" },
      { path: "/api/officer/queue", expected: "next" },
    ],
  };

  const configs = {
    newUser: {
      signedIn: true,
      role: "citizen" as const,
      phoneVerified: false,
      phonePromptSkipped: false,
      phoneOnboardingEnabled: true,
    },
    skippedUser: {
      signedIn: true,
      role: "citizen" as const,
      phoneVerified: false,
      phonePromptSkipped: true,
      phoneOnboardingEnabled: true,
    },
    verifiedUser: {
      signedIn: true,
      role: "citizen" as const,
      phoneVerified: true,
      phonePromptSkipped: false,
      phoneOnboardingEnabled: true,
    },
    admin: {
      signedIn: true,
      role: "admin" as const,
      phoneVerified: false,
      phonePromptSkipped: false,
      phoneOnboardingEnabled: true,
    },
  };

  for (const [label, checks] of Object.entries(sequences)) {
    const state = configs[label as keyof typeof configs];
    for (const c of checks) {
      const decision = resolveMiddlewareDecision({ pathname: c.path, ...state });
      const actual =
        decision.type === "redirect"
          ? `redirect:${decision.destination}`
          : decision.type;
      assert.equal(actual, c.expected, `${label} @ ${c.path}`);
    }
  }
  console.log("Middleware redirect sequences (loop-free):", JSON.stringify(sequences));

  // 5. Live Supabase RLS check: client session CANNOT update phone_verified directly
  const supaUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (supaUrl && anonKey && serviceKey) {
    const adminClient = createClient(supaUrl, serviceKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const tempEmail = `rls-test-${Date.now()}@example.com`;
    const tempPassword = "TestPassword123!";

    const { data: created, error: createErr } =
      await adminClient.auth.admin.createUser({
        email: tempEmail,
        password: tempPassword,
        email_confirm: true,
        user_metadata: { full_name: "RLS Test User" },
      });

    if (createErr || !created.user) {
      throw new Error(`Failed to create temp RLS test user: ${createErr?.message}`);
    }

    const tempUserId = created.user.id;
    try {
      const userClient = createClient(supaUrl, anonKey, {
        auth: { autoRefreshToken: false, persistSession: false },
      });
      const { error: signInErr } = await userClient.auth.signInWithPassword({
        email: tempEmail,
        password: tempPassword,
      });
      assert.equal(signInErr, null, "Temp user should sign in cleanly");

      const { error: tamperErr } = await userClient
        .from("profiles")
        .update({ phone_verified: true })
        .eq("id", tempUserId);

      assert.ok(
        tamperErr !== null,
        "Client session must be rejected when trying to update phone_verified directly"
      );

      const { data: profileRow } = await adminClient
        .from("profiles")
        .select("phone_verified")
        .eq("id", tempUserId)
        .single();
      assert.equal(
        profileRow?.phone_verified,
        false,
        "phone_verified must remain false after rejected client update"
      );
      console.log(
        "Live Supabase RLS tamper check PASSED (client update rejected):",
        tamperErr.message
      );
    } finally {
      await adminClient.auth.admin.deleteUser(tempUserId);
    }
  } else {
    console.log("Skipped live Supabase RLS check (env vars missing).");
  }

  console.log("All Phase A4 phone verification tests passed.");
}

runTests();
