// Pure dashboard eligibility helpers. The database reservation is authoritative.
export type FacebookPageIdentity = { id:string; page:string|null; active:boolean };
export type FacebookPageConsent = { handleId:string; page:string; valid:boolean };
export const FACEBOOK_COOLDOWN_MS = 15 * 60_000;
export const FACEBOOK_WINDOW_CAP_CENTS = 450;
export const FACEBOOK_RUN_CAP_CENTS = 10;
export function isPageAuthorized(handle:FacebookPageIdentity, consent?:FacebookPageConsent):boolean {
  return !!(handle.active && handle.page && consent?.valid && consent.handleId===handle.id && consent.page===handle.page);
}
export function pageSyncBlock(input:{active:boolean;page:string|null;authorized:boolean;verified:boolean;pending:boolean;reservedCents:number;lastAttemptAt:string|null;now:number}):string|null {
  if(!input.active) return 'Inactive in Handle Manager';
  if(!input.page) return 'Invalid public Page URL';
  if(!input.authorized) return 'Authorize first';
  if(!input.verified) return 'Test Apify token first';
  if(input.pending) return 'Resolve pending attempt';
  if(input.reservedCents+FACEBOOK_RUN_CAP_CENTS>FACEBOOK_WINDOW_CAP_CENTS) return 'Free reservation limit reached';
  if(input.lastAttemptAt && Date.parse(input.lastAttemptAt)+FACEBOOK_COOLDOWN_MS>input.now) return 'Page cooldown';
  return null;
}
