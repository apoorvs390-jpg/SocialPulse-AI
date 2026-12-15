-- Run ONCE in the Supabase SQL editor AFTER the site is deployed. Replace the two placeholders first.
-- Supabase calls your site every 5 minutes, even when your computer and browser are closed. Each call is time-boxed and
-- only fetches feeds that are due (per-feed interval), most overdue first, so frequent calls are cheap and let a backlog clear quickly.
create extension if not exists pg_cron;
create extension if not exists pg_net;

select cron.schedule(
  'socialpulse-rss-sync',
  '*/5 * * * *',
  $$ select net.http_post(
       url := 'https://YOUR-SITE.vercel.app/api/cron/sync',
       headers := jsonb_build_object('Authorization', 'Bearer YOUR_CRON_SECRET', 'Content-Type', 'application/json'),
       body := '{}'::jsonb,
       timeout_milliseconds := 60000
     ) $$
);
-- Already scheduled with the old 15-minute rule? Re-running cron.schedule with the same name updates it.
-- To stop it:  select cron.unschedule('socialpulse-rss-sync');
