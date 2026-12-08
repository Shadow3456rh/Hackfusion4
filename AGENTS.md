# AGENTS.md

Repository guidance and non-negotiable engineering rules for Civitas Lens.

## Auth rules
1. Supabase Auth is the single source of identity. No hardcoded credentials, no custom password handling.
2. Server code uses `supabase.auth.getUser()` (verified), never `getSession()` or unverified cookies, to decide who the user is.
3. Roles come from `app_metadata.role` (`"citizen" | "admin"`). Never read a role from `user_metadata` or from the client.
4. `SUPABASE_SERVICE_ROLE_KEY` is used only in server-only files and scripts. It must never appear in client bundles or `NEXT_PUBLIC_` vars.
5. Every API route that returns or changes data calls `requireUser()` or `requireRole("admin")` first. Ownership is enforced server-side (a citizen only sees their own reports).
6. Prisma must never create, alter or drop anything in the Supabase `auth` schema. Reference users by UUID only.
7. Never log passwords, OTPs, tokens or full phone numbers.
8. Phone verification state comes from the server (Supabase `phone_confirmed_at` / `public.profiles.phone_verified`), not from a client flag. Mock mode must be explicit (env flag) and clearly logged.
