// Free-quota guard. Counts one request per call; refuses and suspends the provider when a configured limit is reached.
// Counters are not atomic (read then write): concurrent calls can overshoot by a request or two.
export async function consume(s: any, provider: string, daily?: number | null, monthly?: number | null) {
  const day = new Date().toISOString().slice(0, 10), month = day.slice(0, 8) + '01';
  const { data } = await s.from('api_usage').select('day,count').eq('provider', provider).gte('day', month);
  const d = (data || []).find((r: any) => r.day === day)?.count || 0, m = (data || []).reduce((a: number, r: any) => a + r.count, 0);
  if ((daily && d >= daily) || (monthly && m >= monthly)) {
    await s.from('provider_configs').update({ enabled: false, status: 'suspended_quota', last_error: 'Configured free limit reached; provider suspended. Nothing was purchased.' }).eq('provider', provider);
    return { ok: false, reason: 'Configured free limit reached; provider suspended. Nothing was purchased.' };
  }
  await s.from('api_usage').upsert({ provider, day, count: d + 1 });
  return { ok: true, reason: '' };
}
