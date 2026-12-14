# Email one-time codes (OTP) for sign-up and password recovery

Users now verify their email and recover passwords with a **6-digit code** instead of a link. The email can be read on any device; the code is typed on the device where the user started. Codes are generated, emailed, expired and single-use-enforced by **Supabase Auth**; this app never creates, stores or compares a code. Email is sent through the Gmail SMTP you already configured in Supabase (docs/EMAIL_SETUP.md).

## Flows
- **Register** (`/register`): name, email, password, confirm password -> Supabase `signUp` emails the code -> `/verify-email` (masked address, 6 boxes, paste supported, 60 s resend countdown) -> server route verifies with `verifyOtp` type `email` -> signed in -> dashboard.
- **Forgot password** (`/forgot-password`): email -> Supabase `resetPasswordForEmail` emails the code -> code screen -> server verifies with `verifyOtp` type `recovery` -> recovery session + a 15-minute HttpOnly cookie -> `/reset-password` (new + confirm password) -> signed out -> `/login`.
- **Unverified existing account**: signing in shows "Send me a verification code" which resends the sign-up code.
- Users who already have an account sign in exactly as before (email + password); nothing in their data or role changes.

## Supabase setup (exact steps)
Do these in the Supabase dashboard of your project. Menu names can differ slightly between dashboard versions.

1. **Run the new migration** (SQL Editor): `supabase/migrations/006_auth_attempts.sql`. It creates a server-only table of failed attempts (hashed values only).
2. **Authentication > Sign In / Providers > Email**
   - Keep **Confirm email** ON.
   - Set **Email OTP expiration** to `600` (10 minutes). Supabase's default is 1 hour. The screens and templates say "10 minutes"; if you choose another value, change `OTP_TTL_MS` in `lib/mask.ts` and the wording in `lib/emailTemplates.ts`. Note: this setting also controls how long any link in older emails stays valid.
   - Keep the code length at 6 (the default) if your dashboard shows that option.
3. **Authentication > Emails > Templates > Confirm sign up**
   - Subject: `Your SocialPulse AI verification code`
   - Message body: paste the whole contents of `docs/email-templates/confirm-signup-otp.html`.
4. **Authentication > Emails > Templates > Reset password**
   - Subject: `Your SocialPulse AI password reset code`
   - Message body: paste `docs/email-templates/reset-password-otp.html`.
   (The same HTML is also available to admins in the app: API Configuration > Email / SMTP > Supabase Auth email templates.)
   Both templates must contain `{{ .Token }}` and must NOT contain `{{ .ConfirmationURL }}` or `{{ .TokenHash }}`. If a template still has a link, users can click it instead of typing the code.
5. **Authentication > Rate Limits**: review "emails sent" (Supabase applies a low default after you enable custom SMTP) and "token verifications". Supabase also lets one user request a code only once every 60 seconds. Keep them below Gmail's daily sending cap.
6. **Authentication > URL Configuration**: unchanged (Site URL `https://socialpulse-ai-blue.vercel.app`). Codes need no redirect URL, but keep it for older emails.
7. **SMTP**: nothing new. Authentication > Emails > SMTP Settings must still point to Gmail (`smtp.gmail.com`, 587, your Gmail address, App Password).
8. **Vercel**: no new variables. Redeploy after merging.

Older confirmation/reset **link** emails that were already sent keep working through `/auth/confirm` until they expire.

## Security design
- Verification runs on the server (`/api/auth/verify-otp`): same-origin check, strict input check (6 digits), Supabase `verifyOtp`, session cookies set for the initiating browser only.
- **Brute force**: 6 digits = 1,000,000 possibilities, so after **5 wrong codes per email** or **20 per IP within 15 minutes** the route refuses (HTTP 429) even for a correct code. Counters store keyed hashes only. If the counter store is unreachable the route refuses (503), never allows. Supabase additionally rate-limits sending and verifying.
- **Reuse / expiry**: enforced by Supabase (single use; expiry = the setting above). Supabase returns the same error for "wrong" and "expired", so the screen shows "expired" only when more than 10 minutes passed since the code was requested on that screen, otherwise "incorrect or expired".
- **No enumeration**: sign-up and forgot-password show the code screen whether or not the address is registered; wrong-code answers are identical for known and unknown addresses; the sign-up page treats "already registered" like a new address.
- **Recovery session**: `/reset-password` requires both a valid session and the server-issued `sp_recovery` cookie (HttpOnly, SameSite=Lax, 15 minutes), and is unreachable from any other device.
- Passwords are never stored by this app and never put in URLs or storage; only the email address and a timestamp are kept in `sessionStorage` so a refresh does not lose the code screen.
- Trade-off: because limits are per email address, someone could lock a victim out of *verification* for 15 minutes by entering wrong codes. They cannot read or guess the code, and the user can request a new one after the window.
- Roles, RLS and data isolation are untouched (migration 006 only adds a server-only table).

## Testing performed
`npm test` (40 unit tests), `npm run test:rls` (migrations 001-006 on a scratch PostgreSQL), `npm run test:e2e` (real app against a local mock of Supabase's auth/REST endpoints: correct code, reuse, wrong/expired code, enumeration, per-email and per-IP lockout, fail-closed, CSRF, recovery cookie, two-device behaviour, public/protected routes).
The mock imitates Supabase; it cannot prove Supabase's own expiry/single-use/email behaviour, the dashboard settings above, Gmail delivery, or how the six-box input feels on real phones.

## Manual test on the live site (two devices)
1. Phone: open the site, **Create account**, enter details. PC: open the verification email in Gmail and read the 6-digit code.
2. Phone: type the code (or paste all six digits into any box). You should land on the dashboard.
3. Sign out. **Forgot password** on the phone, read the code on the PC, enter it on the phone, set a new password, sign in.
4. Wait for the countdown, press **Resend code**; the old code must stop working. Enter a wrong code five times: you should see the lockout message.
5. Open `/reset-password` directly on the PC: it must bounce to Forgot password.
