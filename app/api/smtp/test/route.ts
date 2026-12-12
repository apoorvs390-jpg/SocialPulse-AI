import { NextResponse } from 'next/server';
import { requireAdmin, sameOrigin, svc } from '@/lib/admin';
import { isEmail } from '@/lib/smtp';
import { sendMail, verifySmtp } from '@/lib/mailer';
import { testEmail } from '@/lib/emailTemplates';

// action 'verify' = connect + authenticate only (no email). action 'send' = real test email; the server accepting it is NOT proof of inbox delivery.
export async function POST(req: Request) {
  const admin = sameOrigin(req) ? await requireAdmin() : null;
  if (!admin) return NextResponse.json({ error: 'Admin only' }, { status: 403 });
  const b = await req.json().catch(() => ({} as any)), s = svc();
  const { data: cfg } = await s.from('smtp_config').select('*').eq('id', 1).maybeSingle();
  if (!cfg || !cfg.secret_blob) return NextResponse.json({ error: 'Save a configuration first.' }, { status: 404 });
  if (b.action === 'verify') {
    const r = await verifySmtp(cfg);
    await s.from('smtp_config').update({ status: r.ok ? 'connected' : 'failed', last_test_at: new Date().toISOString(), last_error: r.ok ? null : r.error }).eq('id', 1);
    return NextResponse.json({ status: r.ok ? 'connected' : 'failed', error: r.error || null });
  }
  if (b.action === 'send') {
    const to = String(b.to || admin.email || '').trim();
    if (!isEmail(to)) return NextResponse.json({ error: 'Enter a valid recipient address.' }, { status: 400 });
    // Test sends bypass the "enabled" flag so you can test before enabling.
    const r = await sendMail(s, { to, type: 'test', ...testEmail() }, true);
    return r.ok ? NextResponse.json({ ok: true, note: 'The SMTP server accepted the message. Check the inbox (and spam) to confirm delivery.' }) : NextResponse.json({ error: r.error }, { status: 502 });
  }
  return NextResponse.json({ error: 'Unknown action' }, { status: 400 });
}
