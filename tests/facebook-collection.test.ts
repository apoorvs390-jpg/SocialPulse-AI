import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pageUrl, handlePage, postLink, normalizePost, startRequest, runIdValid } from '../lib/facebook-collection';
import { compileTopics, matchTopics } from '../lib/classify';

const page = 'https://www.facebook.com/testnews';
const now = Date.parse('2026-12-24T05:00:00Z');
const post = {inputUrl:page,postId:'12345',url:page+'/posts/12345?fbclid=abc',text:'उत्तर प्रदेश में शिक्षा का विकास',time:'2026-12-24T04:00:00Z'};

test('canonical public Page URL from URL, handle or ID; harmless tracking removed',()=>{
  for(const raw of ['@TestNews','TestNews','facebook.com/TestNews','https://m.facebook.com/TestNews/?fbclid=hello']) assert.equal(pageUrl(raw),page);
  assert.equal(handlePage({username:null,account_id:'1234567'}),'https://www.facebook.com/1234567');
});
test('reject non-Page paths, invalid input and untrusted origins',()=>{
  for(const raw of ['https://facebook.com.evil.example/p','https://evil.example/p','http://facebook.com/testnews','https://facebook.com:123/p','https://x@facebook.com/p','https://facebook.com/groups/123','https://facebook.com/profile.php?id=12','https://facebook.com/reel/1','https://facebook.com/login','https://facebook.com/p?next=x','https://facebook.com/p#x','',null,{},'...']) assert.equal(pageUrl(raw),null, String(raw));
});
test('Actor start request fixed to one Page, 5 posts and a 10-cent cap',()=>{
  const r=startRequest(page);
  const u=new URL('https://api.apify.com'+r.path);
  assert.equal(u.pathname,'/v2/acts/KoJrdxJCTtpon81KY/runs');
  assert.equal(u.searchParams.get('maxTotalChargeUsd'),'0.10');
  assert.equal(u.searchParams.get('timeout'),'120');
  assert.equal(u.searchParams.get('restartOnError'),'false');
  assert.equal(u.searchParams.get('waitForFinish'),'0');
  assert.deepEqual(r.body,{startUrls:[{url:page}],resultsLimit:5,captionText:false});
  assert.throws(()=>startRequest('https://example.com/page'));
});
test('canonical post URL excludes trackers and untrusted hosts',()=>{
  assert.equal(postLink(post.url),page+'/posts/12345');
  assert.equal(postLink('https://facebook.com/watch/?v=1234&fbclid=abc'),'https://www.facebook.com/watch?v=1234');
  assert.equal(postLink('https://facebook.com/reel/1234?fbclid=abc'),'https://www.facebook.com/reel/1234');
  assert.equal(postLink('https://evil.example/testnews/posts/12345'),null);
  assert.equal(postLink('https://www.facebook.com/testnews'),null);
});
test('only same-source, recent text with stable IDs is retained',()=>{
  const p=normalizePost(post,page,now);
  assert.ok(p);
  assert.equal(p.postId,'12345');
  assert.equal(p.published_at,'2026-12-24T04:00:00.000Z');
  assert.equal(normalizePost({...post,inputUrl:'https://facebook.com/otherpage'},page,now),null);
  assert.equal(normalizePost({...post,time:'2026-12-22T04:00:00Z'},page,now),null);
  assert.equal(normalizePost({...post,time:'2026-12-24T06:00:00Z'},page,now),null);
  assert.equal(normalizePost({...post,text:' '},page,now),null);
  assert.equal(normalizePost({...post,postId:''},page,now),null);
  assert.equal(normalizePost({...post,url:'https://example.com/post'},page,now),null);
  assert.equal(normalizePost({...post,inputUrl:undefined},page,now),null);
  assert.equal(normalizePost({...post,time:undefined,timestamp:now/1000},page,now)?.published_at,'2026-12-24T05:00:00.000Z');
});
test('existing Hindi matcher assigns active matching topic, ignores unrelated term',()=>{
  const p=normalizePost(post,page,now)!;
  const compiled=compileTopics([{id:'1',name_hi:'शिक्षा'},{id:'2',name_hi:'कृषि'}]);
  const matches=matchTopics(compiled,p.title+' '+p.body);
  assert.deepEqual(matches.map(m=>m.topic_id),['1']);
  assert.equal(matches[0].is_primary,true);
});
test('run ID must be opaque alphanumeric, never a path',()=>{
  assert.equal(runIdValid('a4reJN3arEnLs0Qg4'),true);
  for(const id of ['../secret','a/b/123456789','a?b=123456789',null,10]) assert.equal(runIdValid(id),false);
});
