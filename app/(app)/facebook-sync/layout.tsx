import { adminOnly } from '@/lib/guard';

export default async function Layout({ children }: { children: React.ReactNode }) {
  await adminOnly();
  return <>{children}</>;
}
