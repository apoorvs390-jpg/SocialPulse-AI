import { randomUUID } from 'crypto';
import { decrypt } from '@/lib/crypto';
import { compileTopics, type Topic } from '@/lib/classify';
import {
  assertFreeBalance,
  fetchWeirPosts,
  readWeirBalance,
  selectWeirPosts,
  WeirError
} from '@/lib/weir';

const messages: Record<string, string> = {
  paused: 'Automatic X collection is paused.',
  key_not_verified: 'Save and test the Weir key first.',
  reconfirm_required:
    'Credentials changed. Test manually and enable the schedule again.',
  rate_limit_backoff:
    'X or Weir is busy, or free credit balance was insufficient. Wait before retrying.',
  busy: 'Another X request is running.',
  cooldown: 'The collection interval has not elapsed.',
  daily_limit: 'Daily reserved-credit limit reached (UTC). Adjust the daily limit in X Sync or wait for the reset.',
  auto_paced: 'Automatic queue is waiting to preserve the monthly credit budget. Manual sync is available within the daily and monthly limits.',
  monthly_limit: 'Monthly reserved-credit limit reached (UTC).',
  not_authorized: 'Authorize this public organizational news handle first.',
  no_due_handles: 'No authorized active handle is due.',
  handle_changed: 'The handle changed. Authorize it again.',
  forbidden: 'Administrator access required.'
};

export async function syncWeir(
  s: any,
  mode: 'manual' | 'auto',
  handle: string | null = null,
  user: string | null = null
) {
  const id = randomUUID();

  const { data: claim, error } = await s.rpc(
    'claim_weir_sync_v1',
    {
      p_id: id,
      p_mode: mode,
      p_handle: handle,
      p_user: user
    }
  );

  if (error) {
    return {
      status: 'setup_error',
      message: 'X database setup unavailable. Apply migration 014.'
    };
  }

  if (claim?.status !== 'claimed') {
    const status = String(claim?.status || 'not_claimed');

    return {
      status,
      message: messages[status] || 'X collection could not start.'
    };
  }

  let timelineStarted = false;
  async function settle(credits: number) {
    try {
      // A failed settlement keeps the conservative eight-credit reservation.
      await s.rpc('settle_weir_attempt_v1', {
        p_id: id, p_credits: credits
      });
    } catch {}
  }

  async function fail(kind: string, message: string) {
    if (!timelineStarted) await settle(0);
    try {
      await s.rpc('fail_weir_sync_v1', {
        p_id: id,
        p_kind: kind,
        p_message: message
      });

      await s.from('api_error_logs').insert({
        provider: 'weir',
        message
      });
    } catch {}

    return {
      status: kind,
      message
    };
  }

  try {
    const { data: cfg, error } = await s
      .from('provider_configs')
      .select('secret_blob')
      .eq('provider', 'weir')
      .eq('status', 'connected')
      .eq('updated_at', claim.configUpdatedAt)
      .maybeSingle();

    if (error || !cfg?.secret_blob) {
      return fail(
        'failed',
        'Weir configuration changed. Test the saved key again.'
      );
    }

    let key: unknown;

    try {
      key = decrypt(cfg.secret_blob)?.key;
    } catch {
      return fail(
        'key_invalid',
        'Saved Weir key could not be decrypted. Re-enter it.'
      );
    }

    // Load active topics with keyword kind support.
    let { data: topics, error: topicError } = await s
      .from('topics')
      .select(
        'id,name_hi,topic_keywords(keyword,is_excluded,kind)'
      )
      .eq('is_active', true);

    // Compatibility fallback for older database schemas.
    if (topicError) {
      const fallback = await s
        .from('topics')
        .select(
          'id,name_hi,topic_keywords(keyword,is_excluded)'
        )
        .eq('is_active', true);

      topics = fallback.data;
      topicError = fallback.error;
    }

    // Stop collection if both database queries fail.
    if (topicError) {
      return fail(
        'failed',
        'Cannot load active topic keywords. No timeline request was sent.'
      );
    }

    const compiled = compileTopics(
      (topics || []) as Topic[]
    );

    // Avoid consuming credits when no active keywords exist.
    if (!compiled.some((t) => t.terms.length)) {
      return fail(
        'failed',
        'No active news keywords. No timeline request was sent.'
      );
    }

    // Verify the remaining free balance.
    assertFreeBalance(
      await readWeirBalance(key)
    );

    // Collect posts from the authorized X handle.
    timelineStarted = true;
    const result = await fetchWeirPosts(
      key,
      claim.username
    );

    await settle(result.charged);

    // Apply topic matching and collection filters.
    const items = selectWeirPosts(
      result.items,
      compiled,
      claim.username
    );

    // Save eligible news and complete the sync attempt.
    const {
      data: finished,
      error: finishError
    } = await s.rpc('finish_weir_sync_v1', {
      p_id: id,
      p_examined: result.items.length,
      p_items: items
    });

    if (finishError || !finished) {
      return fail(
        'failed',
        'Could not import X news. Check migration 014.'
      );
    }

    if (finished.status !== 'complete') {
      return {
        status: finished.status,
        message:
          'Authorization or configuration changed; no news imported.',
        charged: result.charged
      };
    }

    return {
      ...finished,
      charged: result.charged,
      message:
        'Completed: ' +
        finished.examined +
        ' examined, ' +
        finished.relevant +
        ' matched, ' +
        finished.inserted +
        ' saved; ' +
        result.charged +
        ' credits charged.'
    };

  } catch (e) {
    return e instanceof WeirError
      ? fail(e.kind, e.message)
      : fail(
          'failed',
          'X collection failed. No raw provider response was logged.'
        );
  }
}
