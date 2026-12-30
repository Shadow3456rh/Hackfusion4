import assert from "node:assert/strict";
import {
  OTP_RESEND_COOLDOWN_SECONDS,
  canResendOtp,
  getOtpCooldownRemaining,
  isEmailNotConfirmedError,
  isObfuscatedExistingSignup,
  mapAuthErrorMessage,
  validatePassword,
  validateSignUpInput,
} from "../src/lib/auth/validation";

function runTests() {
  console.log("Running Phase A2 auth validation & OTP cooldown tests...");

  // 1. Password validator
  const emptyPw = validatePassword("");
  assert.equal(emptyPw.valid, false);
  assert.equal(emptyPw.checks.minLength, false);
  assert.equal(emptyPw.checks.hasLetter, false);
  assert.equal(emptyPw.checks.hasNumber, false);

  const shortPw = validatePassword("abc1234");
  assert.equal(shortPw.valid, false);
  assert.equal(shortPw.checks.minLength, false);
  assert.equal(shortPw.checks.hasLetter, true);
  assert.equal(shortPw.checks.hasNumber, true);

  const noNumberPw = validatePassword("onlyletters");
  assert.equal(noNumberPw.valid, false);
  assert.equal(noNumberPw.checks.minLength, true);
  assert.equal(noNumberPw.checks.hasLetter, true);
  assert.equal(noNumberPw.checks.hasNumber, false);

  const noLetterPw = validatePassword("12345678");
  assert.equal(noLetterPw.valid, false);
  assert.equal(noLetterPw.checks.minLength, true);
  assert.equal(noLetterPw.checks.hasLetter, false);
  assert.equal(noLetterPw.checks.hasNumber, true);

  const validPw = validatePassword("Civitas2026");
  assert.equal(validPw.valid, true);
  assert.deepEqual(validPw.errors, []);

  // 2. Sign-up input validator
  const badSignUp = validateSignUpInput({
    fullName: "A",
    email: "not-an-email",
    password: "short",
    confirmPassword: "different",
  });
  assert.equal(badSignUp.valid, false);
  assert.ok(badSignUp.fieldErrors.fullName);
  assert.ok(badSignUp.fieldErrors.email);
  assert.ok(badSignUp.fieldErrors.password);
  assert.ok(badSignUp.fieldErrors.confirmPassword);

  const goodSignUp = validateSignUpInput({
    fullName: "Aarav Sharma",
    email: "aarav@example.com",
    password: "Password1",
    confirmPassword: "Password1",
  });
  assert.equal(goodSignUp.valid, true);
  assert.deepEqual(goodSignUp.fieldErrors, {});

  // 3. OTP 60-second cooldown logic
  assert.equal(OTP_RESEND_COOLDOWN_SECONDS, 60);
  assert.equal(getOtpCooldownRemaining(null, 100_000), 0);
  assert.equal(canResendOtp(null, 100_000), true);

  const sentAt = 1_000_000;
  assert.equal(getOtpCooldownRemaining(sentAt, sentAt), 60);
  assert.equal(canResendOtp(sentAt, sentAt), false);

  assert.equal(getOtpCooldownRemaining(sentAt, sentAt + 29_500), 31);
  assert.equal(canResendOtp(sentAt, sentAt + 29_500), false);

  assert.equal(getOtpCooldownRemaining(sentAt, sentAt + 59_999), 1);
  assert.equal(canResendOtp(sentAt, sentAt + 59_999), false);

  assert.equal(getOtpCooldownRemaining(sentAt, sentAt + 60_000), 0);
  assert.equal(canResendOtp(sentAt, sentAt + 60_000), true);

  // Clock skew guard
  assert.equal(getOtpCooldownRemaining(sentAt, sentAt - 5_000), 60);
  assert.equal(canResendOtp(sentAt, sentAt - 5_000), false);

  // 4. Obfuscated existing signup detection
  assert.equal(isObfuscatedExistingSignup({ user: { identities: [] } }), true);
  assert.equal(
    isObfuscatedExistingSignup({ user: { identities: [{ id: "abc" }] } }),
    false
  );
  assert.equal(isObfuscatedExistingSignup({ user: null }), false);

  // 5. Generic bad credentials + error mapping
  const wrongPwMsg = mapAuthErrorMessage(
    { message: "Invalid login credentials", status: 400 },
    "signin"
  );
  const missingUserMsg = mapAuthErrorMessage(
    { message: "User not found", status: 400 },
    "signin"
  );
  assert.equal(wrongPwMsg, missingUserMsg);
  assert.equal(
    isEmailNotConfirmedError({ code: "email_not_confirmed" }),
    true
  );
  assert.equal(
    isEmailNotConfirmedError({ message: "Email not confirmed" }),
    true
  );

  const expiredOtpMsg = mapAuthErrorMessage(
    { code: "otp_expired", message: "Token has expired" },
    "otp"
  );
  assert.ok(expiredOtpMsg.toLowerCase().includes("expired"));

  const rateLimitMsg = mapAuthErrorMessage(
    { status: 429, message: "For security purposes, you can only request this after 45 seconds" },
    "resend"
  );
  assert.ok(rateLimitMsg.toLowerCase().includes("too many"));

  const smtpMsg = mapAuthErrorMessage(
    { status: 500, message: "Error sending confirmation email" },
    "signup"
  );
  assert.ok(smtpMsg.toLowerCase().includes("smtp"));

  const dbTriggerMsg = mapAuthErrorMessage(
    { status: 500, message: "Database error saving new user" },
    "signup"
  );
  assert.ok(dbTriggerMsg.includes("auth_setup.sql"));

  console.log("All Phase A2 auth validation & OTP cooldown tests passed.");
}

runTests();
