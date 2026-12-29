import { NextResponse } from 'next/server';
import { createHmac, timingSafeEqual } from 'crypto';
import { svc } from '@/lib/admin';
import { syncRss } from '@/lib/sync';
import { syncYoutube } from '@/lib/social-sync';
import { syncWeir } from '@/lib/weir-sync';
import { syncInstagram } from '@/lib/instagram-sync';
import { syncFacebookAuto } from '@/lib/facebook-auto';

export const maxDuration = 60;
export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

function verifySignature(req: Request): string | null {
  const secret = process.env.CRON_SECRET;

  const timestamp =
    req.headers.get('x-socialpulse-timestamp') || '';

  const nonce =
    req.headers.get('x-socialpulse-nonce') || '';

  const signature =
    req.headers.get('x-socialpulse-signature') || '';

  if (!secret || secret.length < 32) {
    return null;
  }

  if (!/^\d{10}$/.test(timestamp)) {
    return null;
  }

  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(nonce)) {
    return null;
  }

  if (!/^[0-9a-f]{64}$/.test(signature)) {
    return null;
  }

  const now = Math.floor(Date.now() / 1000);

  if (Math.abs(now - Number(timestamp)) > 120) {
    return null;
  }

  const message = [
    'socialpulse-cron-v1',
    'POST',
    '/api/cron/sync',
    timestamp,
    nonce
  ].join('\n');

  const expected = createHmac('sha256', secret)
    .update(message, 'utf8')
    .digest();

  const received = Buffer.from(signature, 'hex');

  if (!timingSafeEqual(expected, received)) {
    return null;
  }

  return nonce;
}

export async function POST(req: Request) {
  const started = Date.now();

  const nonce = verifySignature(req);

  if (!nonce) {
    return NextResponse.json(
      { error: 'Unauthorized' },
      { status: 401 }
    );
  }

  try {
    const s = svc();

    const {
      data: accepted,
      error: nonceError
    } = await s.rpc(
      'consume_socialpulse_cron_nonce_v1',
      { p_nonce: nonce }
    );

    if (nonceError) {
      console.error('[cron] Nonce verification failed');

      return NextResponse.json(
        { error: 'Synchronization verification unavailable' },
        { status: 503 }
      );
    }

    if (accepted !== true) {
      return NextResponse.json(
        { error: 'Request already processed' },
        { status: 409 }
      );
    }

    const facebookWork = syncFacebookAuto(s).catch(() => ({status:'error'}));
    const weirWork = syncWeir(s, 'auto').then(r => ({status:r.status})).catch(() => ({status:'error'}));
    const instagramWork = syncInstagram(s, 'auto').catch(() => ({status:'error'}));
    try {
    const youtube = await syncYoutube(s, {
      force: false,
      budgetMs: 16000
    })
      .then((r) => ({
        ok: r.ok,
        status: r.status,
        requests: r.requests,
        examined: r.examined,
        inserted: r.inserted,
        classified: r.classified,
        errorCount: r.errors.length
      }))
      .catch(() => ({
        ok: false,
        status: 'error',
        requests: 0,
        examined: 0,
        inserted: 0,
        classified: 0,
        errorCount: 1
      }));

    const remaining =
      46000 - (Date.now() - started);

    if (remaining < 3000) {
      return NextResponse.json({
        ok: youtube.ok,
        rssDeferred: true,
        youtube,
        facebook: await facebookWork,
        instagram: await instagramWork,
        x: await weirWork,
        durationMs: Date.now() - started
      });
    }

    const rss = await syncRss(s, {
      force: false,
      trigger: 'cron',
      budgetMs: remaining
    });

    return NextResponse.json({
      ok: rss.ok && youtube.ok,

      rss: {
        ok: rss.ok,
        done: rss.done,
        locked: rss.locked,
        timedOut: rss.timedOut,
        processed: rss.processed,
        inserted: rss.inserted,
        classified: rss.classified,
        remaining: rss.remaining,
        errors: rss.errors
      },

      youtube,
      facebook: await facebookWork,
      instagram: await instagramWork,
        x: await weirWork,

      durationMs: Date.now() - started
    });
    } finally { await Promise.all([facebookWork, instagramWork, weirWork]); }

  } catch {
    console.error('[cron] Synchronization failed');

    return NextResponse.json(
      { error: 'Synchronization failed' },
      { status: 500 }
    );
  }
}
