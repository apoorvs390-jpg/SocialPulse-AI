// These are application-level limits, not Meta API entitlements.
export const INSTAGRAM_CAPACITY_OPTIONS = [24,48,72,96,120] as const;
export type InstagramCapacity = (typeof INSTAGRAM_CAPACITY_OPTIONS)[number];
export function isInstagramCapacity(value:unknown):value is InstagramCapacity {
  return typeof value === 'number' && INSTAGRAM_CAPACITY_OPTIONS.some(n=>n===value);
}
export function quotaReached(used:number,limit:number):boolean {
  return used>=limit;
}
