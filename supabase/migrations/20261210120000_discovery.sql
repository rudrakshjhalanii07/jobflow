-- Phases 2 and 3: board lifecycle, screening before storing, automated
-- discovery (docs/ARCHITECTURE.md).
--
-- 1. jobs.source and source_configs.source_type accept 'hn' (Hacker News
--    hiring posts).
-- 2. source_configs gains a lifecycle: status (active / dormant / review /
--    paused / rejected), board_key (one row per board per user), the company,
--    how and when it was found and verified, confidence, and adaptive
--    cadence (next_run_at, last_yield_at). `enabled` stays, kept equal to
--    status = 'active' by a trigger, so nothing reading it breaks.
-- 3. company_leads: companies found in public sources, and what the resolver
--    found for each (boards, or none and why). One row per company per user.
-- 4. screened_postings: automatically found postings that clearly failed
--    the relevance or eligibility screen. Not jobs; kept for dedup and
--    re-screened when the profile or rules change. History is never deleted.
-- 5. pg_cron: daily discovery (POST /api/discover), same Vault secrets as
--    collection.
--
-- Data safety: adds columns, two tables, indexes, one trigger and one cron
-- job; widens two CHECK constraints. Deletes nothing. Existing rows: every
-- source_configs row gets status 'active' (enabled) or 'paused' (disabled),
-- which is what `enabled` already says; no other existing row changes. No
-- job, application, status, reminder, activity or RLS policy is modified.
-- New tables get the same owner-only RLS policies as every user table.
-- Transactional: applies completely or not at all.

-- ---------------------------------------------------------------------------
-- 1. 'hn' as a source
-- ---------------------------------------------------------------------------

alter table public.jobs drop constraint jobs_source_check;
alter table public.jobs add constraint jobs_source_check check (source in (
  'manual','manual_url','linkedin_email','linkedin_url',
  'greenhouse','lever','ashby','remotive','arbeitnow',
  'career_page','hn','other'));

alter table public.source_configs drop constraint source_configs_source_type_check;
alter table public.source_configs add constraint source_configs_source_type_check check (source_type in (
  'greenhouse','lever','ashby','remotive','arbeitnow','gmail_linkedin_alerts','career_page','hn'));

-- ---------------------------------------------------------------------------
-- 2. Board lifecycle
-- ---------------------------------------------------------------------------

alter table public.source_configs
  add column status         text not null default 'active'
    check (status in ('active','dormant','review','paused','rejected')),
  add column board_key      text check (board_key is null or board_key ~ '^[a-z]+(:[a-z]+)?:[a-z0-9._-]+$'),
  add column company_id     uuid references public.companies (id) on delete set null,
  add column confidence     text check (confidence is null or confidence in ('high','medium','low')),
  add column discovered_via jsonb,
  add column verified_at    timestamptz,
  add column next_run_at    timestamptz,
  add column last_yield_at  timestamptz,
  add column stats          jsonb not null default '{}'::jsonb;

comment on column public.source_configs.status is 'active: collected; dormant: verified, nothing relevant and open, re-checked monthly; review: the owner decides; paused: stopped by the owner; rejected: never suggested again.';
comment on column public.source_configs.board_key is 'greenhouse:<board>, lever[:eu]:<site>, ashby:<org>, hn:whoishiring. One row per board per user.';
comment on column public.source_configs.last_yield_at is 'Last time the board had a relevant posting open to the owner; drives cadence and dormancy.';

update public.source_configs set status = 'paused' where not enabled;

create unique index source_configs_board_key_uidx on public.source_configs (user_id, board_key) where board_key is not null;
create index source_configs_due_idx on public.source_configs (user_id, status, next_run_at);

-- Keep the legacy flag equal to the lifecycle.
create or replace function public.source_configs_sync_enabled()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.enabled := (new.status = 'active');
  return new;
end;
$$;
revoke execute on function public.source_configs_sync_enabled() from public, anon, authenticated;

create trigger source_configs_sync_enabled
  before insert or update of status, enabled on public.source_configs
  for each row execute function public.source_configs_sync_enabled();

-- ---------------------------------------------------------------------------
-- 3. company_leads
-- ---------------------------------------------------------------------------

create table public.company_leads (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references auth.users (id) on delete cascade,
  name            text not null check (length(trim(name)) > 0),
  normalized_name text not null,
  website         text,
  domain          text,
  -- Board keys linked directly from the source.
  ats_keys        text[] not null default '{}',
  -- [{source, url, posted_by_company, seen_at}]
  evidence        jsonb not null default '[]'::jsonb,
  -- Free public signals only: {authors: [...], emails: [...]}. Never contacted automatically.
  contacts        jsonb not null default '{}'::jsonb,
  status          text not null default 'new' check (status in ('new','resolved','no_board','failed')),
  board_keys      text[] not null default '{}',
  resolution      jsonb,
  attempts        integer not null default 0,
  last_checked_at timestamptz,
  next_check_at   timestamptz,
  first_seen_at   timestamptz not null default now(),
  last_seen_at    timestamptz not null default now(),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (user_id, normalized_name)
);

create trigger company_leads_updated_at before update on public.company_leads
  for each row execute function public.set_updated_at();
create index company_leads_due_idx on public.company_leads (user_id, status, next_check_at);

-- ---------------------------------------------------------------------------
-- 4. screened_postings
-- ---------------------------------------------------------------------------

create table public.screened_postings (
  id               uuid primary key default gen_random_uuid(),
  user_id          uuid not null references auth.users (id) on delete cascade,
  source           text not null,
  external_id      text not null,
  source_config_id uuid references public.source_configs (id) on delete set null,
  canonical_url    text,
  company_name     text not null,
  title            text not null,
  location         text,
  relevance        text check (relevance is null or relevance in ('highly_relevant','relevant','review','irrelevant')),
  eligibility      text check (eligibility is null or eligibility in ('eligible','likely','unclear','not_eligible')),
  reasons          text[] not null default '{}',
  -- Hash of the rules and profile the screening used; a different key means re-screen.
  screen_key       text not null,
  first_seen_at    timestamptz not null default now(),
  last_seen_at     timestamptz not null default now(),
  screened_at      timestamptz not null default now(),
  unique (user_id, source, external_id)
);

create index screened_postings_config_idx on public.screened_postings (source_config_id) where source_config_id is not null;

-- ---------------------------------------------------------------------------
-- RLS: owner-only, as for every user table
-- ---------------------------------------------------------------------------

alter table public.company_leads     enable row level security;
alter table public.screened_postings enable row level security;

do $$
declare
  t text;
begin
  foreach t in array array['company_leads','screened_postings']
  loop
    execute format('create policy "%1$s: owner selects" on public.%1$I for select to authenticated using (user_id = (select auth.uid()))', t);
    execute format('create policy "%1$s: owner inserts" on public.%1$I for insert to authenticated with check (user_id = (select auth.uid()))', t);
    execute format('create policy "%1$s: owner updates" on public.%1$I for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()))', t);
    execute format('create policy "%1$s: owner deletes" on public.%1$I for delete to authenticated using (user_id = (select auth.uid()))', t);
  end loop;
end
$$;

-- ---------------------------------------------------------------------------
-- 5. Daily discovery
-- ---------------------------------------------------------------------------

-- Same Vault secrets as collection; the discover endpoint sits next to /api/collect.
create or replace function private.request_discovery()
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
    raise exception 'JobFlow discovery is not set up: create the Vault secrets jobflow_collect_url and jobflow_ingest_secret';
  end if;
  return net.http_post(
    url                  := regexp_replace(trim(v_url), '/api/collect/?$', '/api/discover'),
    body                 := jsonb_build_object('trigger', 'schedule'),
    headers              := jsonb_build_object(
                              'Content-Type', 'application/json',
                              'Authorization', 'Bearer ' || trim(v_secret)),
    timeout_milliseconds := 30000
  );
end;
$$;

revoke all on function private.request_discovery() from public, anon, authenticated;

-- Daily at 03:41 UTC (09:11 in India), between collection runs.
select cron.schedule('jobflow-discover', '41 3 * * *', $cron$select private.request_discovery()$cron$);
