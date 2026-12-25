// Client presentation only: the atomic database claim enforces the actual limits.
export const INSTAGRAM_MANUAL_COOLDOWN_MS = 15 * 60_000;
export type InstagramAttemptTime = {username:string;started_at:string};

export function manualRetryAt(attempts:ReadonlyArray<InstagramAttemptTime>, username:string|null|undefined, now:number):number|null {
  if (!username) return null;
  let latest = -Infinity;
  for (const a of attempts) {
    if (a.username !== username) continue;
    const time = Date.parse(a.started_at);
    if (Number.isFinite(time)) latest = Math.max(latest,time);
  }
  const retryAt = latest + INSTAGRAM_MANUAL_COOLDOWN_MS;
  return retryAt > now ? retryAt : null;
}
