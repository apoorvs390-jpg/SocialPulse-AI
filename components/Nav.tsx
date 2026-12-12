'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { visibleNav } from '@/lib/nav';

export default function Nav({ isAdmin }: { isAdmin: boolean }) {
  const p = usePathname();
  return <nav>{visibleNav(isAdmin).map(([n, h]) => <Link key={h} href={h} className={p === h ? 'on' : ''}>{n}</Link>)}</nav>;
}
