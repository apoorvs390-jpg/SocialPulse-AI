const esc = (x: string) => String(x).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));
export const SITE = () => (process.env.NEXT_PUBLIC_SITE_URL || 'https://socialpulse-ai-blue.vercel.app').replace(/\/+$/, '');

type Cta = { label: string; url: string };
// Light-theme, table-based layout (works in Gmail/Outlook). `title`/`intro`/`foot` are escaped here; `cta.url` is trusted and must be built by the caller.
function layout(title: string, intro: string, cta?: Cta, foot = '', code?: string) {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"></head><body style="margin:0;background:#F5F7FB;font-family:Inter,Arial,sans-serif;color:#1E293B"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border:1px solid #E2E8F0;border-radius:14px"><tr><td style="padding:20px 28px;background:#4F46E5;border-radius:14px 14px 0 0;color:#ffffff;font-weight:700;font-size:18px">&#9670; SocialPulse AI</td></tr><tr><td style="padding:28px"><h1 style="margin:0 0 12px;font-size:20px;color:#1E293B">${esc(title)}</h1><p style="margin:0 0 20px;line-height:1.6;color:#334155;font-size:15px">${esc(intro)}</p>${code ? `<p style="margin:0 0 20px;text-align:center"><span style="display:inline-block;background:#EEF2FF;color:#4F46E5;font-size:32px;font-weight:700;letter-spacing:8px;padding:14px 22px 14px 30px;border-radius:12px;font-family:Inter,Arial,monospace">${code}</span></p>` : ''}${cta ? `<p style="margin:0 0 16px"><a href="${cta.url}" style="background:#4F46E5;color:#ffffff;text-decoration:none;padding:12px 22px;border-radius:10px;font-weight:600;display:inline-block">${esc(cta.label)}</a></p><p style="font-size:12px;color:#64748B;word-break:break-all;margin:0">If the button does not work, copy and paste this link into your browser:<br>${cta.url}</p>` : ''}<p style="font-size:12px;color:#64748B;margin:24px 0 0;line-height:1.5">${esc(foot)}</p></td></tr></table></td></tr></table></body></html>`;
  const text = `SocialPulse AI\n\n${title}\n\n${intro}\n${code ? `\nYour code: ${code}\n` : ''}${cta ? `\n${cta.label}: ${cta.url.replace(/&amp;/g, '&')}\n` : ''}\n${foot}\n`;
  return { html, text };
}

export const welcomeEmail = () => ({ subject: 'Welcome to SocialPulse AI', ...layout('Welcome to SocialPulse AI', 'Your email is confirmed and your account is ready. Sign in to monitor news, review topics and create content.', { label: 'Open SocialPulse AI', url: SITE() }, 'You received this because an account was created with this email address.') });

export const passwordChangedEmail = (whenIso: string) => ({ subject: 'Your SocialPulse AI password was changed', ...layout('Your password was changed', `The password for your account was changed on ${whenIso.replace('T', ' ').slice(0, 16)} UTC. If this was you, no action is needed. If it was not you, reset your password immediately.`, { label: 'Reset password', url: `${SITE()}/forgot-password` }, 'For your security this notice is sent after every password change.') });

export const testEmail = () => ({ subject: 'SocialPulse AI test email', ...layout('SMTP test successful', 'This message was sent by your SocialPulse AI application SMTP settings. The SMTP server accepted it; check your inbox to confirm delivery.', undefined, 'You can ignore this message.') });

// Templates to paste into Supabase > Authentication > Email Templates. They use Supabase template variables and a two-step confirm page, so email link scanners cannot consume the one-time token.
const link = (type: string) => `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&amp;type=${type}`;
const OTP_FOOT = 'Never share this code with anyone. SocialPulse AI will never ask you for it.';
export const supabaseTemplates: Record<string, { subject: string; html: string }> = {
  // One-time-code versions (current). {{ .Token }} is Supabase's own 6-digit code; no link, so any device can be used to read the email.
  'confirm-signup': { subject: 'Your SocialPulse AI verification code', html: layout('Verify your email', 'Enter this 6-digit code in SocialPulse AI to finish creating your account. It expires in 10 minutes.', undefined, `If you did not sign up, ignore this email. ${OTP_FOOT}`, '{{ .Token }}').html },
  'reset-password': { subject: 'Your SocialPulse AI password reset code', html: layout('Reset your password', 'Enter this 6-digit code in SocialPulse AI to reset your password. It expires in 10 minutes.', undefined, `If you did not request this, ignore this email. Your password will not change. ${OTP_FOOT}`, '{{ .Token }}').html },
  // Previous link versions, kept for reference only.
  'confirm-signup-link': { subject: 'Confirm your SocialPulse AI email', html: layout('Confirm your email', 'Thanks for signing up. Confirm your email address to activate your account.', { label: 'Confirm email', url: link('email') }, 'If you did not create this account, ignore this email.').html },
  'reset-password-link': { subject: 'Reset your SocialPulse AI password', html: layout('Reset your password', 'We received a request to reset your password. The link works once and expires soon.', { label: 'Choose a new password', url: link('recovery') }, 'If you did not request this, ignore this email. Your password will not change.').html },
};
