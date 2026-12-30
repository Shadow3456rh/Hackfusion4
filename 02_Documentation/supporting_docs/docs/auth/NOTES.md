# Civitas Lens — Supabase Auth Notes

## Email + Password & Google OAuth Identity Linking

When the **same email address** is used for both Email/Password sign-up and **Continue with Google**, Supabase Auth uses **Automatic Identity Linking** (enabled by default in Supabase GoTrue for verified email addresses):

1. **Email/Password (verified) first → Google later:**
   - Because Google proves email ownership (`email_verified = true`), Supabase links the new `google` identity to the existing `auth.users` row instead of creating a duplicate user.
   - The user keeps the same UUID (`auth.users.id`), `app_metadata.role`, `public.profiles` row, and `Report.userId` ownership.
   - Because the `on_auth_user_created` Postgres trigger (`supabase/auth_setup.sql`) only fires on `auth.users` `INSERT`, `/auth/callback` (`src/lib/auth/callback-handler.ts`) checks `public.profiles` and backfills `full_name` / `email` from Google metadata if either field was empty.

2. **Google first → Email/Password later:**
   - Signing in with Google creates a confirmed user immediately (Google users skip the email OTP step).
   - That account initially only has a `google` identity and no password.
   - Attempting `signInWithPassword` before setting a password will fail; the user can either keep signing in with Google or set a password via **Forgot password?** (or account settings once wired).

3. **Unconfirmed Email/Password first → Google later (Security Rule):**
   - If someone previously started an unverified Email/Password sign-up with that email (never entered the OTP), and the legitimate owner signs in with Google, Supabase drops/replaces the unconfirmed email identity when linking Google so an unverified actor's password cannot take over the Google-verified account.

4. **Manual Confirmation in Supabase Dashboard:**
   - To verify an account's linked providers (`email`, `google`), open **Supabase Dashboard → Authentication → Users**, click the user row, and inspect the **Providers / Identities** list alongside `public.profiles` in **Table Editor → `profiles`**.
