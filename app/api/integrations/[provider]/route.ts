import { NextResponse } from 'next/server';
import { requireAdmin, sameOrigin, svc } from '@/lib/admin';
import { syncYoutube } from '@/lib/social-sync';
import { HANDLE_PAGE_SIZE,pageNumber,searchText } from '@/lib/handle-pagination';
import { parseYoutubeSyncRequest } from '@/lib/youtube-sync-request';

export const maxDuration = 60;
export const dynamic = 'force-dynamic';

type RouteArgs = { params: { provider: string } };
const denied = () => NextResponse.json({ error: 'Admin only' }, { status: 403 });
const unsupported = (provider: string) => NextResponse.json({
  provider, status: 'not_implemented',
  message: 'No live collection adapter exists for this provider yet.'
}, { status: 501 });

function quotaDay() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit'
  }).formatToParts(new Date());
  const pick = (type: string) => parts.find(p => p.type === type)?.value;
  return `${pick('year')}-${pick('month')}-${pick('day')}`;
}

export async function GET(req: Request, { params }: RouteArgs) {
  if (!(await requireAdmin())) return denied();
  if (params.provider !== 'youtube_api') return unsupported(params.provider);
  const s = svc();
  const query=new URL(req.url).searchParams;
  const directory=query.get('directory')==='1';
  const [config, state, quota, handles, listing] = await Promise.all([
    s.from('provider_configs').select('enabled,status,last4,sync_minutes,daily_limit,monthly_limit')
      .eq('provider', 'youtube_api').maybeSingle(),
    s.from('socialpulse_youtube_state_v1')
      .select('retention_enabled,last_started_at,last_completed_at,lease_until').eq('id', 1).maybeSingle(),
    s.from('socialpulse_youtube_usage_v1').select('search_calls,other_calls')
      .eq('quota_day', quotaDay()).maybeSingle(),
    s.from('social_handles').select('id', { count: 'exact', head: true })
      .eq('active', true).ilike('platform', 'youtube'),
    directory?s.rpc('list_social_handles_v1',{p_platform:'youtube',p_active:null,p_search:searchText(query.get('q')),p_page:pageNumber(query.get('page')),p_size:HANDLE_PAGE_SIZE}):Promise.resolve({data:null,error:null})
  ]);
  if (config.error || state.error || quota.error || handles.error || listing.error || (directory&&!listing.data)) {
    return NextResponse.json({ error: 'Cannot read YouTube sync status. Check database setup.' }, { status: 500 });
  }
  return NextResponse.json({
    configured: !!config.data?.last4,
    enabled: config.data?.enabled === true,
    retentionReady: state.data?.retention_enabled === true,
    lastStarted: state.data?.last_started_at || null,
    lastCompleted: state.data?.last_completed_at || null,
    locked: Date.parse(state.data?.lease_until || '') > Date.now(),
    activeHandles: handles.count ?? 0,
    searchRequests: quota.data?.search_calls ?? 0,
    otherRequests: quota.data?.other_calls ?? 0,
    quotaDay: quotaDay(),
    syncMinutes: config.data?.sync_minutes ?? 60,
    ...(directory?{directoryRows:listing.data.rows,directoryCount:listing.data.matched}: {})
  });
}

export async function POST(req: Request, { params }: RouteArgs) {
  if (!sameOrigin(req) || !(await requireAdmin())) return denied();
  if (params.provider !== 'youtube_api') return unsupported(params.provider);
  const parsed = parseYoutubeSyncRequest(await req.text(), req.headers.get('content-type'));
  if (parsed.ok===false) return NextResponse.json({error:'Select a valid YouTube handle or run the rotating sync.'},{status:400});
  const result = await syncYoutube(svc(), { force: true, budgetMs: 30000, handleId: parsed.handleId });
  return NextResponse.json(result, {
    status: ['retention_not_ready','handle_unavailable'].includes(result.status) ? 409 :
      result.status === 'error' ? 502 : 200
  });
}
