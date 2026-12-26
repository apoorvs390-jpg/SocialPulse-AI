// No raw channel IDs/URLs in this endpoint: manual sync accepts only a stored
// handle UUID. The worker checks the current active YouTube row under its lease.
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function parseYoutubeSyncRequest(raw:string,contentType:string|null):{ok:true;handleId?:string}|{ok:false}{
  // The existing bodyless POST still runs the rotating sync.
  if(!raw.trim())return {ok:true};
  if(raw.length>1024||!contentType?.toLowerCase().startsWith('application/json'))return {ok:false};
  try {
    const b=JSON.parse(raw);
    if(!b||typeof b!=='object'||Array.isArray(b))return {ok:false};
    if(Object.keys(b).length===0)return {ok:true};
    if(Object.keys(b).length!==1||typeof b.handleId!=='string'||!UUID.test(b.handleId))return {ok:false};
    return {ok:true,handleId:b.handleId};
  } catch {return {ok:false};}
}
