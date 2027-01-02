import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {isPageAuthorized,pageSyncBlock,FACEBOOK_COOLDOWN_MS} from '../lib/facebook-dashboard';
const handle={id:'a',active:true,page:'https://www.facebook.com/news'};
const consent={handleId:'a',page:handle.page,valid:true};
const now=Date.parse('2027-01-02T09:00:00Z');
const input={active:true,page:handle.page,authorized:true,verified:true,pending:false,reservedCents:0,lastAttemptAt:null,now};
test('requires exact active handle authorization',()=>{
  assert(isPageAuthorized(handle,consent));
  assert(!isPageAuthorized(handle,undefined));
  assert(!isPageAuthorized({...handle,active:false},consent));
  assert(!isPageAuthorized({...handle,page:null},consent));
  assert(!isPageAuthorized({...handle,page:'https://www.facebook.com/other'},consent));
  assert(!isPageAuthorized(handle,{...consent,handleId:'other'}));
  assert(!isPageAuthorized(handle,{...consent,valid:false}));
});
test('locks the same Page, not other Pages',()=>{
  assert.equal(pageSyncBlock({...input,lastAttemptAt:new Date(now-1000).toISOString()}),'Page cooldown');
  assert.equal(pageSyncBlock({...input,lastAttemptAt:new Date(now-FACEBOOK_COOLDOWN_MS).toISOString()}),null);
  assert.equal(pageSyncBlock(input),null);
});
test('no starts without consent, verified connection, resolved run and full reservation',()=>{
  assert.equal(pageSyncBlock({...input,authorized:false}),'Authorize first');
  assert.equal(pageSyncBlock({...input,verified:false}),'Test Apify token first');
  assert.equal(pageSyncBlock({...input,pending:true}),'Resolve pending attempt');
  assert.equal(pageSyncBlock({...input,reservedCents:440}),null);
  assert.equal(pageSyncBlock({...input,reservedCents:441}),'Free reservation limit reached');
  assert.equal(pageSyncBlock({...input,reservedCents:450}),'Free reservation limit reached');
});
test('migration retains shared cap, pending lock, service-only RPC and checks consent',()=>{
  const sql=readFileSync(new URL('../supabase/migrations/016_facebook_page_dashboard.sql',import.meta.url),'utf8');
  assert.match(sql,/pg_advisory_xact_lock\(172961,84\)/);
  assert.match(sql,/31 days'\)\s*>=\s*45/);
  assert.match(sql,/status in \('reserved','started','unknown'\)/);
  assert.match(sql,/c\.handle_id=h\.id and c\.page_url=p_page_url/);
  assert.match(sql,/then return 'not_authorized'/);
  assert.match(sql,/\(handle_id=h\.id or page_url=p_page_url\) and started_at > now\(\) - interval '15 minutes'/);
  assert.match(sql,/trigger_mode='auto' and started_at>now\(\)-interval '24 hours'/);
  assert.match(sql,/x\.handle_id=h\.id or x\.page_url=a\.page_url/);
  assert.match(sql,/revoke all on function public\.get_facebook_page_status_v1\(text\[\],uuid\[\]\) from public,anon,authenticated/);
  assert.match(sql,/greatest\(a\.started_at,c\.started_at\)/);
});
