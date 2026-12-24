import test from 'node:test';
import assert from 'node:assert/strict';
import { instagramUsername, handleInstagram, instagramPostUrl, selectInstagramPosts, fetchInstagramPosts } from '../lib/instagram-collection';
import { compileTopics } from '../lib/classify';

const id='17841400000000001', token='EA_fake_unit_test_token_1234567890';
const now=Date.parse('2026-12-24T10:00:00Z');
const pub=new Date(now-3600000).toISOString();
const sample={id:'17841400000000022',caption:'उत्तर प्रदेश में कृषि और शिक्षा का विकास',timestamp:pub,permalink:'https://www.instagram.com/p/GoodPost_1/?igsh=example'};
const compiled=compileTopics([{id:'a',name_hi:'कृषि'},{id:'b',name_hi:'शिक्षा'}]);

test('accepts official profile URLs and usernames only; numeric account ID alone is not a username',()=>{
  assert.equal(instagramUsername('@DDNews'),'ddnews');
  assert.equal(instagramUsername('https://www.instagram.com/NDTV/?igsh=x'),'ndtv');
  assert.equal(handleInstagram({account_id:'17841400000000001'}),null);
  assert.equal(handleInstagram({username:'@news',account_id:id}),'news');
  for(const raw of ['https://example.com/ndtv','https://instagram.com.evil.test/news','https://www.instagram.com/p/abc/','https://www.instagram.com:123/news','https://abc@instagram.com/news','bluebottle){media}','@a..b','accounts','foo/bar','http://instagram.com/news'])assert.equal(instagramUsername(raw),null,raw);
});
test('accepts canonical Instagram post links, drops tracking and rejects other domains or paths',()=>{
  assert.equal(instagramPostUrl(sample.permalink),'https://www.instagram.com/p/GoodPost_1/');
  assert.equal(instagramPostUrl('https://instagram.com/reel/abc'),'https://www.instagram.com/reel/abc/');
  for(const raw of ['https://evil.test/p/foo','https://instagram.com/stories/user/5','https://instagram.com/user','http://instagram.com/p/a','https://user@instagram.com/p/a'])assert.equal(instagramPostUrl(raw),null);
});
test('imports only recent matched caption text; deduplicates IDs and canonical links',()=>{
  const items=[sample,{...sample,id:'17841400000000023',caption:'Unrelated event'},
    {...sample,id:'17841400000000024',timestamp:new Date(now-25*3600000).toISOString()},
    {...sample,id:'17841400000000025',caption:''},
    {...sample,id:'17841400000000026',timestamp:new Date(now+3600000).toISOString()},
    {...sample,id:'17841400000000027',permalink:'https://evil.test/p/foo'},
    sample,{...sample,id:'17841400000000028'}];
  const result=selectInstagramPosts(items,compiled,now);
  assert.equal(result.length,1);
  assert.equal(result[0].mediaId,sample.id);
  assert.equal(result[0].matches.length,2);
  assert.equal(result[0].url,'https://www.instagram.com/p/GoodPost_1/');
  assert.equal(result[0].body,sample.caption);
});
test('limits raw results to 10 and respects excluded topic terms',()=>{
  const items=Array.from({length:16},(_,i)=>({...sample,id:String(BigInt('17841400000000000')+BigInt(i+100)),permalink:'https://www.instagram.com/p/Test'+i+'/'}));
  assert.equal(selectInstagramPosts(items,compiled,now).length,10);
  const excluded=compileTopics([{id:'a',name_hi:'कृषि',topic_keywords:[{keyword:'शिक्षा',is_excluded:true}]}]);
  assert.equal(selectInstagramPosts([sample],excluded,now).length,0);
});
test('requests one bounded Meta GET using authorization header and no media downloads',async()=>{
  let calls=0;
  const fake:typeof fetch=async(input,init)=>{
    calls++; const u=new URL(String(input));
    assert.equal(u.origin,'https://graph.facebook.com');
    assert.equal(u.pathname,'/v27.0/'+id);
    assert.equal(u.searchParams.get('fields'),'business_discovery.username(ndtv){id,username,media.limit(10){id,caption,timestamp,permalink}}');
    assert.equal(u.searchParams.has('access_token'),false);
    assert.equal(init?.method,'GET');assert.equal(init?.redirect,'error');
    assert.equal(new Headers(init?.headers).get('authorization'),'Bearer '+token);
    return Response.json({id,business_discovery:{id:'17841400000000002',username:'ndtv',media:{data:[sample]}}});
  };
  assert.deepEqual(await fetchInstagramPosts(id,token,'ndtv',fake),{ok:true,items:[sample]});
  assert.equal(calls,1);
  await fetchInstagramPosts(id,token,'ndtv){media}',fake);assert.equal(calls,1);
});
test('invalid, rate-limited, wrong-identity or unexpected provider responses cannot import or leak token',async()=>{
  for(const [code,kind] of [[190,'token_invalid'],[4,'rate_limited'],[200,'failed'],[100,'failed']] as const){
    const result=await fetchInstagramPosts(id,token,'ndtv',async()=>Response.json({error:{code,message:token}},{status:400}));
    assert.equal(result.ok,false);if(result.ok===false)assert.equal(result.kind,kind);
    assert.ok(!JSON.stringify(result).includes(token));
  }
  for(const body of [{id}, {id,business_discovery:{id,username:'wrong',media:{data:[sample]}}}, {id,business_discovery:{id,username:'ndtv',media:{}}}]){
    assert.equal((await fetchInstagramPosts(id,token,'ndtv',async()=>Response.json(body))).ok,false);
  }
  const result=await fetchInstagramPosts(id,token,'ndtv',async()=>{throw Error(token);});
  assert.equal(result.ok,false);assert.ok(!JSON.stringify(result).includes(token));
});
test('a valid empty media list is successful, not an import error',async()=>{
  assert.deepEqual(await fetchInstagramPosts(id,token,'ndtv',async()=>Response.json({id,business_discovery:{id:'17841400000000002',username:'ndtv',media:{data:[]}}})),{ok:true,items:[]});
});
