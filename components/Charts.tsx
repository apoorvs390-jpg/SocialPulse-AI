// Dependency-free SVG/CSS charts (server-rendered, light theme). They draw only the numbers they are given.
export function BarList({ items, color = '#4F46E5' }: { items: { label: string; value: number }[]; color?: string }) {
  const max = Math.max(1, ...items.map((i) => i.value));
  if (!items.length) return <div className='em'>No data in this period.</div>;
  return <div>{items.map((i) => <div className='bar' key={i.label}><span title={i.label}>{i.label}</span><i style={{ width: `${(i.value / max) * 50}%`, background: color }} />{i.value.toLocaleString()}</div>)}</div>;
}

export function LineChart({ points }: { points: { label: string; value: number }[] }) {
  if (points.length < 1) return <div className='em'>No data in this period.</div>;
  const w = 520, h = 140, max = Math.max(1, ...points.map((p) => p.value)), x = (i: number) => (points.length === 1 ? w / 2 : (i / (points.length - 1)) * w), y = (v: number) => h - 8 - (v / max) * (h - 24);
  return (
    <svg viewBox={`0 0 ${w} ${h + 16}`} width='100%' role='img' aria-label='Daily relevant news'>
      <polyline fill='none' stroke='#4F46E5' strokeWidth='2.5' points={points.map((p, i) => `${x(i).toFixed(1)},${y(p.value).toFixed(1)}`).join(' ')} />
      {points.map((p, i) => <circle key={i} cx={x(i)} cy={y(p.value)} r='3' fill='#4F46E5'><title>{`${p.label}: ${p.value}`}</title></circle>)}
      <text x='0' y={h + 12} fontSize='10' fill='#64748B'>{points[0].label}</text>
      <text x={w} y={h + 12} fontSize='10' fill='#64748B' textAnchor='end'>{points[points.length - 1].label}</text>
    </svg>
  );
}

export function Donut({ parts }: { parts: { label: string; value: number; color: string }[] }) {
  const total = parts.reduce((a, p) => a + p.value, 0), c = 2 * Math.PI * 40;
  if (!total) return <div className='em'>No data in this period.</div>;
  let off = 0;
  return (
    <div style={{ display: 'flex', gap: 16, alignItems: 'center', flexWrap: 'wrap' }}>
      <svg viewBox='0 0 120 120' width='120' role='img' aria-label='Distribution'>
        {parts.map((p) => { const l = (p.value / total) * c, e = <circle key={p.label} r='40' cx='60' cy='60' fill='none' stroke={p.color} strokeWidth='18' strokeDasharray={`${l} ${c - l}`} strokeDashoffset={-off} transform='rotate(-90 60 60)' />; off += l; return e; })}
      </svg>
      <div>{parts.map((p) => <div key={p.label}><b style={{ color: p.color }}>●</b> {p.label}: {p.value.toLocaleString()}</div>)}</div>
    </div>
  );
}
