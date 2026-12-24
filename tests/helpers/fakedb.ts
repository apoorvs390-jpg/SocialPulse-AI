// Small in-memory stand-in for the Supabase client (select/insert/upsert/update/delete with eq/is/in/gte/lt filters). No network.
export function fakeDb(tables: Record<string, any[]>, rpcs: Record<string, (a: any) => any> = {}) {
  const calls: string[] = [], errors: Record<string, string> = {};
  let seq = 0;
  const match = (row: any, f: any[]) => f.every(([m, c, v]) => (m === 'eq' ? row[c] === v : m === 'is' ? row[c] == null : m === 'in' ? v.includes(row[c]) : m === 'gte' ? row[c] >= v : m === 'lt' ? row[c] < v : true));
  const run = async (st: any) => {
    calls.push(`${st.t}.${st.op}`);
    if (errors[st.t]) return { data: null, error: { message: errors[st.t] }, count: null };
    const rows = (tables[st.t] ||= []);
    if (st.op === 'select') { const hit = rows.filter((r) => match(r, st.f)); return { data: st.head ? null : hit.slice(0, st.lim ?? 1e9), error: null, count: st.count ? hit.length : null }; }
    if (st.op === 'insert') { const add = ([] as any[]).concat(st.rows).map((r: any) => ({ id: r.id ?? `id${++seq}`, ...r })); rows.push(...add); return { data: add, error: null }; }
    if (st.op === 'upsert') {
      const keys: string[] = String(st.opts?.onConflict || 'id').split(','), fresh: any[] = [];
      for (const r of ([] as any[]).concat(st.rows)) { const ex = rows.find((x) => keys.every((k) => x[k] === r[k])); if (ex) { if (!st.opts?.ignoreDuplicates) Object.assign(ex, r); } else { const n = { id: r.id ?? `id${++seq}`, ...r }; rows.push(n); fresh.push(n); } }
      return { data: fresh, error: null };
    }
    if (st.op === 'update') { rows.filter((r) => match(r, st.f)).forEach((r) => Object.assign(r, st.patch)); return { data: null, error: null }; }
    if (st.op === 'delete') { tables[st.t] = rows.filter((r) => !match(r, st.f)); return { data: null, error: null }; }
    return { data: null, error: null };
  };
  const from = (t: string) => {
    const st: any = { t, op: 'select', f: [] as any[], head: false, count: false }, q: any = {};
    q.select = (_c?: string, o?: any) => { if (o?.count) st.count = true; if (o?.head) st.head = true; return q; };
    for (const m of ['eq', 'is', 'in', 'gte', 'lt']) q[m] = (c: string, v: any) => { st.f.push([m, c, v]); return q; };
    q.order = () => q; q.range = () => q; q.limit = (n: number) => { st.lim = n; return q; };
    q.insert = (r: any) => { st.op = 'insert'; st.rows = r; return q; }; q.upsert = (r: any, o: any) => { st.op = 'upsert'; st.rows = r; st.opts = o; return q; };
    q.update = (p: any) => { st.op = 'update'; st.patch = p; return q; }; q.delete = () => { st.op = 'delete'; return q; };
    q.then = (a: any, b: any) => run(st).then(a, b);
    return q;
  };
  const rpc = async (fn: string, args: any) => { calls.push('rpc:' + fn); return rpcs[fn] ? rpcs[fn](args) : { data: null, error: null }; };
  return { tables, calls, errors, from, rpc };
}
