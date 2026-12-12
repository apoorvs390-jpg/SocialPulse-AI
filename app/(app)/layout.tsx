import Nav from '@/components/Nav';
import ProfileMenu from '@/components/ProfileMenu';
import { getMe } from '@/lib/guard';

export const dynamic = 'force-dynamic';

export default async function Shell({ children }: { children: React.ReactNode }) {
  const m = await getMe();
  return (
    <div className='app'>
      <aside><div className='brand'>◆ SocialPulse AI</div><Nav isAdmin={m.role === 'admin'} /></aside>
      <main>
        <header style={{ justifyContent: 'flex-end' }}>
          <ProfileMenu name={m.name} email={m.user.email || ''} />
        </header>
        {children}
      </main>
    </div>
  );
}
