import { createServerClient } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';

// Reachable without a session. /reset-password additionally needs the short-lived recovery cookie set after a verified recovery code.
const PUBLIC = ['/login', '/register', '/verify-email', '/forgot-password', '/reset-password'];

export async function middleware(req: NextRequest) {
  const p = req.nextUrl.pathname;
  if (p.startsWith('/reset-password') && !req.cookies.get('sp_recovery')) return NextResponse.redirect(new URL('/forgot-password?error=expired', req.url));
  let res = NextResponse.next({ request: req });
  const s = createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    cookies: {
      getAll: () => req.cookies.getAll(),
      setAll: (l) => {
        l.forEach(({ name, value }) => req.cookies.set(name, value));
        res = NextResponse.next({ request: req });
        l.forEach(({ name, value, options }) => res.cookies.set(name, value, options));
      },
    },
  });
  const { data: { user } } = await s.auth.getUser();
  if (!user && !PUBLIC.some((x) => p.startsWith(x))) return NextResponse.redirect(new URL('/login', req.url));
  if (p.startsWith('/login') && req.cookies.get('sp_recovery')) res.cookies.delete('sp_recovery');
  return res;
}

// api and auth (callback, signout) handle their own checks.
export const config = { matcher: ['/((?!_next/|api/|auth/|favicon.ico).*)'] };
