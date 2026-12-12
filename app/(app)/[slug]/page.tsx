import { adminOnly } from '@/lib/guard';

const ADMIN_ONLY = ['handles'];

export default async function Soon({ params }: { params: { slug: string } }) {
  if (ADMIN_ONLY.includes(params.slug)) await adminOnly();
  return (
    <div className='card'>
      <h3>{decodeURIComponent(params.slug)}</h3>
      <p className='mu'>Not implemented yet. This module is scheduled for a later phase; its database tables already exist.</p>
    </div>
  );
}
