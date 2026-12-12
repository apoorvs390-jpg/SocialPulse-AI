'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';

const P: [string, string][] = [['Dashboard', '/'], ['Live News Feed', '/news'], ['Topic Manager', '/topics'], ['Handle Manager', '/handles'], ['RSS Feeds', '/rss-feeds'], ['News Monitoring', '/monitoring'], ['AI Analysis', '/ai-analysis'], ['Poster Studio', '/poster-studio'], ['Caption Studio', '/caption-studio'], ['Calendar', '/calendar'], ['Publishing', '/publishing'], ['Analytics', '/analytics'], ['Reports / Archive', '/reports'], ['API Configuration', '/api-configuration'], ['Users / Settings', '/settings']];

export default function Nav() {
  const p = usePathname();
  return <nav>{P.map(([n, h]) => <Link key={h} href={h} className={p === h ? 'on' : ''}>{n}</Link>)}</nav>;
}
