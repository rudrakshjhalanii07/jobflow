-- Milestone 3, step 2: scheduled collection.
--
-- pg_cron calls the deployed app's POST /api/collect every two hours through
-- pg_net. The database only triggers: fetching, dedup and matching stay in
-- Next.js. The URL and the bearer secret live in Supabase Vault, not here, so
-- this file holds nothing specific to one deployment. Set them once:
--
--   select vault.create_secret('https://<your-app>/api/collect', 'jobflow_collect_url');
--   select vault.create_secret('<INGEST_WEBHOOK_SECRET>', 'jobflow_ingest_secret');
--
-- Until both exist, each scheduled run fails with a message saying so
-- (visible in cron.job_run_details) and nothing is sent.

create extension if not exists pg_net with schema extensions;
create extension if not exists pg_cron with schema pg_catalog;

-- Not exposed through the Data API (only "public" is).
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create or replace function private.request_collection()
returns bigint
language plpgsql
set search_path = ''
as $$
declare
  v_url    text;
  v_secret text;
begin
  select decrypted_secret into v_url    from vault.decrypted_secrets where name = 'jobflow_collect_url';
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'jobflow_ingest_secret';
  if coalesce(v_url, '') = '' or coalesce(v_secret, '') = '' then
    raise exception 'JobFlow collection is not set up: create the Vault secrets jobflow_collect_url and jobflow_ingest_secret';
  end if;

  -- Asynchronous: returns a request id at once; the answer lands in
  -- net._http_response (kept six hours). The endpoint answers 202 straight
  -- away and collects in the background, so the timeout only covers a cold start.
  return net.http_post(
    url                  := v_url,
    body                 := jsonb_build_object('trigger', 'schedule'),
    headers              := jsonb_build_object(
                              'Content-Type', 'application/json',
                              'Authorization', 'Bearer ' || trim(v_secret)),
    timeout_milliseconds := 30000
  );
end;
$$;

revoke all on function private.request_collection() from public, anon, authenticated;

-- Every two hours, at 17 minutes past (off the top of the hour, when shared
-- schedulers are busiest). Scheduling the same name again replaces the job.
select cron.schedule('jobflow-collect', '17 */2 * * *', $cron$select private.request_collection()$cron$);

-- Each source's runs, newest first (Sources page in step 4; run history).
create index if not exists source_runs_config_started_idx
  on public.source_runs (source_config_id, started_at desc)
  where source_config_id is not null;
