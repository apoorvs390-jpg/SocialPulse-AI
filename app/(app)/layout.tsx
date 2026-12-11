import { sb } from '@/lib/supabase-server';
import Nav from '@/components/Nav';
import { redirect } from 'next/navigation';

export const dynamic = 'force-dynamic';

export default async function Shell({ children }: { children: React.ReactNode }) {
  const s = sb();
  const { data: { user } } = await s.auth.getUser();
  if (!user) redirect('/login');
  const { data: p } = await s.from('profiles').select('role').eq('id', user.id).single();
  return (
    <div className='app'>
      <aside><div className='brand'>◆ SocialPulse AI</div><Nav /></aside>
      <main>
        <header>
          <span className='mu'>{user.email}</span>
          <span className='pill' style={{ background: '#E0F2FE', color: '#075985' }}>role: {p?.role ?? 'none'}</span>
          <span className='mu'>Meta / X / AI integrations: not implemented</span>
          <form action='/auth/signout' method='post'><button className='sm'>Sign out</button></form>
        </header>
        {children}
      </main>
    </div>
  );
}
