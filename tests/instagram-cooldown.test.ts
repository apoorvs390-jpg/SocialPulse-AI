import test from 'node:test';
import assert from 'node:assert/strict';
import {manualRetryAt, INSTAGRAM_MANUAL_COOLDOWN_MS} from '../lib/instagram-cooldown';

const t=Date.parse('2026-12-25T10:08:19Z');
const a={username:'tv9uttarpradesh',started_at:new Date(t).toISOString()};

test('a different selected account is not blocked by the TV9 attempt',()=>{
  assert.equal(manualRetryAt([a],'hindikhabarlive',t+6000),null);
});
test('the same account must wait until its own 15 minutes expire',()=>{
  assert.equal(manualRetryAt([a],a.username,t+6000),t+INSTAGRAM_MANUAL_COOLDOWN_MS);
  assert.equal(manualRetryAt([a],a.username,t+INSTAGRAM_MANUAL_COOLDOWN_MS-1),t+INSTAGRAM_MANUAL_COOLDOWN_MS);
  assert.equal(manualRetryAt([a],a.username,t+INSTAGRAM_MANUAL_COOLDOWN_MS),null);
});
test('use latest attempt for the selected account regardless of list order',()=>{
  const older={username:a.username,started_at:new Date(t-60_000).toISOString()};
  const newer={username:'another_account',started_at:new Date(t+1000).toISOString()};
  assert.equal(manualRetryAt([newer,older,a],a.username,t+2000),t+INSTAGRAM_MANUAL_COOLDOWN_MS);
});
test('empty selection and invalid timestamp do not introduce a false cooldown',()=>{
  assert.equal(manualRetryAt([a],null,t),null);
  assert.equal(manualRetryAt([{username:a.username,started_at:'invalid'}],a.username,t),null);
});
