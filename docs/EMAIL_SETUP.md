# Free email setup (Gmail SMTP + Supabase Auth)

## 1. Two separate email systems
| | Who sends it | Where it is configured | Emails |
|---|---|---|---|
| **Supabase Auth emails** | Supabase | **Supabase dashboard** > Authentication > Emails > SMTP Settings and Email Templates | account verification, forgot-password / reset, resend verification |
| **Application emails** | SocialPulse AI (server, Nodemailer) | **API Configuration > Email / SMTP** in the app | welcome email, password-changed notification, test email |

Saving the SMTP form in the app does **not** configure Supabase. Reset and verification tokens are created and sent only by Supabase Auth; this app never generates tokens itself. You enter the same Gmail details in both places.

## 2. Get a free Gmail App Password
1. Use a Gmail account you control. Turn on **2-Step Verification** (Google Account > Security).
2. Open https://myaccount.google.com/apppasswords, create an app password named "SocialPulse", copy the 16 characters. (Some Google Workspace accounts disable this option.)
3. Use the **App Password** (never your normal Gmail password) as the SMTP password. Gmail sends from your own address; it may ignore a different sender address.

## 3. Configure Supabase Auth (manual, in Supabase)
1. **Authentication > Emails > SMTP Settings** (dashboard label may vary slightly): enable custom SMTP.
   - Sender email: your Gmail address; Sender name: `SocialPulse AI`
   - Host `smtp.gmail.com`, Port `587`, Username: your Gmail address, Password: the App Password. Save.
2. **Authentication > Rate Limits**: Supabase applies a low default (30 emails/hour) after you enable custom SMTP; keep any change well under Gmail's daily cap.
3. **Authentication > Email Templates**: for **Confirm signup** and **Reset password**, open the app (API Configuration > Email / SMTP > Supabase Auth email templates), click the template, copy the subject and HTML, paste into Supabase and save. These templates link to `/auth/confirm` on your site, which shows a button first, so email scanners cannot use up the one-time link.
4. **Authentication > URL Configuration**: Site URL `https://socialpulse-ai-blue.vercel.app`; Redirect URLs as in `docs/AUTH_SETUP.md`. The templates use `{{ .SiteURL }}`, so a wrong Site URL (for example localhost) breaks the links.

Without custom SMTP, Supabase's built-in sender is limited to about 2 emails per hour and only to your project's team members. That alone makes reset emails look like they never arrive.

## 4. Configure application SMTP (in the app)
Sign in as admin > **API Configuration** > Email / SMTP: choose Gmail (defaults fill in: smtp.gmail.com, 587, STARTTLS), enter username, App Password, sender email, Save, **Test connection**, then **Enable SMTP**, then **Send test email**. Run migration `supabase/migrations/004_email.sql` first. The app encrypts the credentials with `CREDENTIAL_ENCRYPTION_KEY` (no new environment variable is needed).

Built-in protections: at most 5 emails per recipient per hour, a configurable daily cap (default 400), SMTP must pass a connection test before it can be enabled, hosts resolving to private addresses are refused, CR/LF in names or addresses is rejected, the notice recipient is always the signed-in user.

## 5. Free-tier limits (verify current numbers yourself)
- Supabase built-in email: ~2/hour, team members only (Supabase docs). Custom SMTP: 30/hour default, adjustable.
- Gmail: sending limits apply per account (commonly about 500 recipients/day for personal accounts). Check Google's current documentation; Google may also suspend accounts that send bulk mail. Transactional auth email only.
- Vercel Hobby: serverless functions only (no resident SMTP server). The app uses short SMTP timeouts (10-15 s) and Hobby function time limits apply.
- "Accepted" in the app's email log means the SMTP server took the message. It does not prove inbox delivery. Supabase Auth emails appear only in Supabase (Authentication > Logs), not in the app log.

## 6. About the "invalid or expired reset link" problem
I could not reproduce it against your live Supabase project. Likely causes, all addressed or documented:
1. Supabase's built-in sender limit (2/hour) delaying or blocking emails, so a later click used an older, expired link. Fix: custom SMTP (section 3).
2. Mail scanners opening the link first and consuming the one-time token. Fix: the new two-step `/auth/confirm` page; nothing is verified until the button is pressed.
3. The old flow needed the same browser that requested the reset (PKCE verifier cookie). The new flow verifies the token server-side and works from any browser/device. `/auth/callback` is kept as a fallback.
4. Site URL / Redirect URL mismatch (localhost or preview URLs). Fix: `docs/AUTH_SETUP.md`.
Used or expired links now show a clear message and a link to request a new one; Supabase rate-limit errors (HTTP 429) show "Too many requests". Tokens and codes are never logged by this app.

## 7. Test checklist
1. Run migration 004; configure Supabase SMTP and both templates; set Site URL.
2. App: Test connection > Enable > Send test email to yourself.
3. Sign out > Forgot password > email arrives from your Gmail with a link starting `https://socialpulse-ai-blue.vercel.app/auth/confirm?token_hash=` > click Continue > set a password > you land on login.
4. Click the same link again: it must say expired/used.
5. New account > confirmation email > Confirm email > welcome email arrives (app SMTP must be enabled).
6. Settings > change password > a "password changed" email arrives. If you also enabled Supabase's own password-changed notification you will get two.
