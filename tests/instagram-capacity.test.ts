import test from 'node:test';
import assert from 'node:assert/strict';
import {INSTAGRAM_CAPACITY_OPTIONS,isInstagramCapacity,quotaReached} from '../lib/instagram-capacity';

test('only supported integer settings are accepted',()=>{
  for(const limit of INSTAGRAM_CAPACITY_OPTIONS)assert.equal(isInstagramCapacity(limit),true);
  for(const limit of [null,undefined,'96',0,-1,25,121,24.5,NaN,Infinity,{},true])assert.equal(isInstagramCapacity(limit),false);
});
test('24 prior attempts remain counted after changing to 96',()=>{
  assert.equal(quotaReached(24,24),true);
  assert.equal(quotaReached(24,96),false);
  assert.equal(quotaReached(96,96),true);
});
test('lowering a cap below existing usage still blocks collection',()=>{
  assert.equal(quotaReached(90,48),true);
  assert.equal(quotaReached(47,48),false);
});
