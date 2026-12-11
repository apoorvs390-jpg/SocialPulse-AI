// Public origin used in email links. Set NEXT_PUBLIC_SITE_URL in Vercel; falls back to the browser's current origin (never localhost in production).
export const siteOrigin = () =>
  (process.env.NEXT_PUBLIC_SITE_URL || (typeof window !== 'undefined' ? window.location.origin : '')).replace(/\/+$/, '');
