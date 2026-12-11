# Authentication setup (Supabase + Vercel)

## Why password emails pointed to localhost
Supabase builds email links from the project's **Site URL**, which defaults to `http://localhost:3000`, and ignores any `redirectTo` that is not on the **Redirect URLs** allow-list. This app now sends `redirectTo = <your site>/auth/callback`, so both settings must be correct.

## 1. Supabase dashboard
1. **Authentication > URL Configuration**
   - Site URL: `https://socialpulse-ai-blue.vercel.app`
   - Redirect URLs (add each):
     - `https://socialpulse-ai-blue.vercel.app/auth/callback`
     - `https://socialpulse-ai-blue.vercel.app/**`
     - Optional, local testing only: `http://localhost:3000/auth/callback`
     - Optional, Vercel preview deployments: `https://*-<your-vercel-team>.vercel.app/**`
2. **Authentication > Sign In / Providers > Email**: keep "Confirm email" ON. Set minimum password length to **8**.
3. **Authentication > Email Templates** (Confirm signup and Reset password): keep the default `{{ .ConfirmationURL }}` link. No edits needed.
4. **Strongly recommended:** **Project Settings > Authentication > SMTP Settings**, configure your own SMTP provider. Supabase's built-in email sender is limited to a few emails per hour and is meant for testing.

## 2. Vercel
1. **Settings > Environment Variables**: add `NEXT_PUBLIC_SITE_URL` = `https://socialpulse-ai-blue.vercel.app` (no trailing slash), for Production.
2. **Deployments > Redeploy**. Variables beginning with `NEXT_PUBLIC_` are baked in at build time, so a redeploy is required.

If `NEXT_PUBLIC_SITE_URL` is not set the app uses the address shown in the browser, which is also correct in production.

## 3. How it works
- **Forgot password** (`/forgot-password`): calls `resetPasswordForEmail`. The page always shows the same message, so it cannot be used to find out which emails are registered. A 60-second cooldown limits repeat sends.
- **Email link** goes to `/auth/callback`, which exchanges the PKCE `code` for a session (or verifies a `token_hash`). On success for a recovery link it sets a 15-minute, HTTP-only `sp_recovery` cookie and sends the user to `/reset-password`. Only open the link in the **same browser** that requested it (PKCE requirement).
- **Reset password** (`/reset-password`): middleware only allows it with the `sp_recovery` cookie, and the page needs a valid session. After saving, the user is signed out and sent to `/login?reset=1`.
- **Change password** (Settings): verifies the current password by signing in with it, then updates it.
- **Resend verification**: on the login page (shown when sign-up or sign-in reports an unconfirmed email) and in Settings.
- **Sign out**: header button (this device), or "Sign out of all devices" in Settings (revokes every session).
- Passwords are handled only by Supabase Auth (hashed there). This app never stores or logs a password. Rule: 8-72 characters with at least one letter and one number.

## 4. Test checklist
1. Sign out, open Forgot password, enter your email, check the inbox. The link must start with your Vercel address, not localhost.
2. Open the link in the same browser: you land on Choose a new password. Save; you land on the sign-in page with a success message.
3. Sign in with the new password. Open Settings and change the password with a wrong current password (must fail), then a correct one.
4. Open a reset link twice: the second time must say it is invalid or expired.
