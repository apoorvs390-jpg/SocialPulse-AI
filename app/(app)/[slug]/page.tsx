export default function Soon({ params }: { params: { slug: string } }) {
  return (
    <div className='card'>
      <h3>{decodeURIComponent(params.slug)}</h3>
      <p className='mu'>Not implemented yet. This module is scheduled for a later phase; its database tables already exist.</p>
    </div>
  );
}
