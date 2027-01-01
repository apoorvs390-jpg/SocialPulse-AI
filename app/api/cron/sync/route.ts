import { NextResponse } from 'next/server';
import { createHash, createHmac, timingSafeEqual } from 'crypto';
import { svc } from '@/lib/admin';
import { syncRss } from '@/lib/sync';
import { syncYoutube } from '@/lib/social-sync';
import { syncFacebookAuto } from '@/lib/facebook-auto';
import { overallStatus } from '@/lib/cronstatus';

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

  if (!secret || secret.length < 32) return null;

  if (!/^\d{10}$/.test(timestamp)) return null;

  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(nonce)) {
    return null;
  }

  if (!/^[0-9a-f]{64}$/.test(signature)) return null;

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

// OPT-IN compatibility for schedulers that can only send a fixed header (cron-job.org cannot compute a per-request signature).
// Off unless CRON_ALLOW_BEARER=1. The secret must still be 32+ characters and is compared in constant time.
// Weaker than the signed scheme (a captured request can be replayed; the sync itself is idempotent and time-boxed), so it is a conscious choice.
function bearerOk(req: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (process.env.CRON_ALLOW_BEARER !== '1' || !secret || secret.length < 32) return false;
  const m = /^Bearer (.+)$/.exec(req.headers.get('authorization') || '');
  if (!m) return false;
  const h = (v: string) => createHash('sha256').update(v, 'utf8').digest();
  return timingSafeEqual(h(m[1]), h(secret));
}

export async function POST(req: Request) {
  const started = Date.now();
  const nonce = verifySignature(req);
  const viaBearer = !nonce && bearerOk(req);

  if (!nonce && !viaBearer) {
    return NextResponse.json(
      { status: 'unauthorized', error: 'Unauthorized' },
      { status: 401 }
    );
  }

  try {
    const s = svc();

    if (!viaBearer) {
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
          { status: 'failed', error: 'Synchronization verification unavailable' },
          { status: 503 }
        );
      }

      if (accepted !== true) {
        return NextResponse.json(
          { status: 'skipped', error: 'Request already processed' },
          { status: 409 }
        );
      }
    }

    const facebookWork = syncFacebookAuto(s)
      .catch(() => ({ status: 'error' }));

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
        const status = overallStatus(null, youtube);

        return NextResponse.json({
          status,
          ok: youtube.ok,
          rssDeferred: true,
          youtube,
          facebook: await facebookWork,
          durationMs: Date.now() - started
        }, { status: status === 'failed' ? 500 : 200 });
      }

      const rss = await syncRss(s, {
        force: false,
        trigger: 'cron',
        budgetMs: remaining
      });

      // Honest result for the scheduler: HTTP 200 for success / partial / skipped, HTTP 500 only when the run could not do its job.
      const status = overallStatus(rss, youtube);

      return NextResponse.json({
        status,
        ok: status === 'success' || status === 'partial',

        rss: {
          ok: rss.ok,
          status: rss.status,
          done: rss.done,
          locked: rss.locked,
          timedOut: rss.timedOut,
          processed: rss.processed,
          succeeded: rss.succeeded,
          failed: rss.failed,
          deferred: rss.deferred,
          inserted: rss.inserted,
          duplicates: rss.duplicates,
          stale: rss.stale,
          classified: rss.classified,
          remaining: rss.remaining,
          stages: rss.stages,
          errors: rss.errors
        },

        youtube,
        facebook: await facebookWork,

        durationMs: Date.now() - started
      }, { status: status === 'failed' ? 500 : 200 });

    } finally {
      await facebookWork;
    }

  } catch {
    console.error('[cron] Synchronization failed');

    return NextResponse.json(
      { status: 'failed', error: 'Synchronization failed' },
      { status: 500 }
    );
  }
}
