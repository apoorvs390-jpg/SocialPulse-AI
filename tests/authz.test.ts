import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { visibleNav, NAV_ITEMS } from '../lib/nav';

const src = (p: string) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const ADMIN_HREFS = ['/handles', '/facebook-sync', '/instagram-sync', '/rss-feeds', '/api-configuration', '/users'];

test('regular users do not see any admin-only navigation item', () => {
  const hrefs = visibleNav(false).map(([, h]) => h);
  for (const h of ADMIN_HREFS) assert.ok(!hrefs.includes(h), h);
  assert.ok(hrefs.includes('/') && hrefs.includes('/news'));
});
test('admins see every item', () => assert.equal(visibleNav(true).length, NAV_ITEMS.length));

test('every admin-only page enforces the role on the server', () => {
  for (const f of ['app/(app)/facebook-sync/layout.tsx', 'app/(app)/instagram-sync/layout.tsx', 'app/(app)/api-configuration/layout.tsx', 'app/(app)/rss-feeds/layout.tsx', 'app/(app)/users/layout.tsx']) assert.match(src(f), /await adminOnly\(\)/, f);
  assert.match(src('app/(app)/[slug]/page.tsx'), /ADMIN_ONLY[\s\S]*adminOnly/);
});
test('every admin-only API route checks requireAdmin()', () => {
  for (const f of ['app/api/facebook-sync/route.ts', 'app/api/instagram-sync/route.ts', 'app/api/config/route.ts', 'app/api/config/test/route.ts', 'app/api/smtp/route.ts', 'app/api/smtp/test/route.ts', 'app/api/users/route.ts', 'app/api/email/template/route.ts', 'app/api/sync/route.ts', 'app/api/integrations/[provider]/route.ts']) {
    const s = src(f);
    assert.ok(/requireAdmin\(\)/.test(s) || /role !== 'admin'/.test(s), f);
  }
});
test('state-changing admin routes also check same-origin', () => {
  for (const f of ['app/api/facebook-sync/route.ts', 'app/api/instagram-sync/route.ts', 'app/api/config/route.ts', 'app/api/smtp/route.ts', 'app/api/users/route.ts', 'app/api/sync/route.ts']) assert.match(src(f), /sameOrigin\(req\)/, f);
});
test('the service-role client is never imported by client components', () => {
  for (const f of ['app/(app)/facebook-sync/page.tsx', 'app/(app)/instagram-sync/page.tsx', 'components/SmtpPanel.tsx', 'components/ProfileMenu.tsx', 'components/Nav.tsx', 'app/(app)/profile/page.tsx', 'app/(app)/users/page.tsx', 'app/(app)/api-configuration/page.tsx']) assert.ok(!/lib\/admin|SERVICE_ROLE/.test(src(f)), f);
});
test('the header no longer shows role badges or the integrations banner', () => {
  const s = src('app/(app)/layout.tsx');
  assert.ok(!/role:|pill|not implemented/i.test(s));
  assert.match(s, /ProfileMenu/);
});
test('profile menu offers My Profile, Account Settings and Sign out', () => {
  const s = src('components/ProfileMenu.tsx');
  for (const t of ['My Profile', 'Account Settings', 'Sign out', '/auth/signout']) assert.ok(s.includes(t), t);
});
test('no secret-bearing env var is exposed through NEXT_PUBLIC_', () => {
  for (const f of ['.env.example']) assert.ok(!/NEXT_PUBLIC_[A-Z_]*(SERVICE|SECRET|ENCRYPTION|PASSWORD)/.test(src(f)), f);
});
