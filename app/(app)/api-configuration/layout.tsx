import SmtpPanel from '@/components/SmtpPanel';
import { adminOnly } from '@/lib/guard';

// Server-side gate: non-admins are redirected before anything renders. Adds the SMTP section above the provider cards.
export default async function Layout({ children }: { children: React.ReactNode }) {
  await adminOnly();
  return <><SmtpPanel />{children}</>;
}
