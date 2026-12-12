import SmtpPanel from '@/components/SmtpPanel';

// Adds the administrator-only SMTP section above the provider cards. The panel renders nothing for non-admins.
export default function Layout({ children }: { children: React.ReactNode }) {
  return <><SmtpPanel />{children}</>;
}
