-- Run ONCE in the Supabase SQL editor AFTER the site is deployed. Replace the two placeholders first.
-- This makes Supabase call your site every 15 minutes, even when your computer and browser are closed.
create extension if not exists pg_cron;
create extension if not exists pg_net;

select cron.schedule(
  'socialpulse-rss-sync',
  '*/15 * * * *',
  $$ select net.http_post(
       url := 'https://YOUR-SITE.vercel.app/api/cron/sync',
       headers := jsonb_build_object('Authorization', 'Bearer YOUR_CRON_SECRET', 'Content-Type', 'application/json'),
       body := '{}'::jsonb
     ) $$
);
-- To stop it:  select cron.unschedule('socialpulse-rss-sync');
