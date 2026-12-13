-- Phase 5F (interviews and offers) and the scheduled HN apply-link check.
--
--   * interview_prep: one prep sheet per application: your research on the
--     company, the questions you want to ask, and free notes. The facts JobFlow
--     puts next to it (posting stack, library highlights, approved answers,
--     people at the company) are read live and never copied here. Notes for
--     a single round stay on that interview's date (follow_up_reminders.note).
--   * offers: one offer per application, with its money in the offer's own
--     currency. JobFlow never converts currencies by itself: the comparison
--     page takes the rates you type, and stores none.
--   * activity_log: entity_type gains 'offer'.
--   * pg_cron: POST /api/link-check daily at 04:53 UTC (10:23 in India),
--     after discovery. Same Vault secrets as collection and discovery.
--
-- Additive only. Deletes nothing and changes no existing row. The only change
-- to an existing object is the activity_log entity_type CHECK, which gains
-- one value. Transactional: applies completely or not at all.

-- ---------------------------------------------------------------------------
-- Interview prep
-- ---------------------------------------------------------------------------

create table public.interview_prep (
  application_id    uuid primary key,
  user_id           uuid not null references auth.users (id) on delete cascade,
  research          text check (research is null or char_length(research) <= 20000),
  questions_to_ask  text check (questions_to_ask is null or char_length(questions_to_ask) <= 10000),
  notes             text check (notes is null or char_length(notes) <= 20000),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  constraint interview_prep_application_owner_fk foreign key (application_id, user_id)
    references public.applications (id, user_id) on delete cascade
);

comment on table public.interview_prep is 'Your prep sheet for an application''s interviews. Only what you wrote; facts shown beside it are read live from the library.';

create index interview_prep_user_idx on public.interview_prep (user_id);
create trigger interview_prep_updated_at before update on public.interview_prep
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Offers
-- ---------------------------------------------------------------------------

create table public.offers (
  id                   uuid primary key default gen_random_uuid(),
  user_id              uuid not null references auth.users (id) on delete cascade,
  application_id       uuid not null,
  currency             text not null check (currency ~ '^[A-Z]{3}$'),
  base_amount          numeric(14,2) not null check (base_amount >= 0),
  base_period          text not null default 'year' check (base_period in ('year','month','hour')),
  bonus_amount         numeric(14,2) check (bonus_amount is null or bonus_amount >= 0),
  signing_bonus        numeric(14,2) check (signing_bonus is null or signing_bonus >= 0),
  equity_summary       text check (equity_summary is null or char_length(equity_summary) <= 500),
  equity_annual_value  numeric(14,2) check (equity_annual_value is null or equity_annual_value >= 0),
  benefits             text check (benefits is null or char_length(benefits) <= 4000),
  workplace_type       text check (workplace_type is null or workplace_type in ('remote','hybrid','onsite')),
  location             text check (location is null or char_length(location) <= 200),
  employment_type      text check (employment_type is null or employment_type in ('full_time','part_time','contractor','contract','freelance','internship','temporary')),
  start_date           date,
  decision_deadline    date,
  received_on          date not null default current_date,
  status               text not null default 'pending' check (status in ('pending','negotiating','accepted','declined','expired')),
  notes                text check (notes is null or char_length(notes) <= 10000),
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  constraint offers_id_user_key unique (id, user_id),
  constraint offers_one_per_application unique (application_id),
  constraint offers_application_owner_fk foreign key (application_id, user_id)
    references public.applications (id, user_id) on delete cascade
);

comment on table public.offers is 'Offers as you received them, in their own currency. Bonus is the yearly target; equity_annual_value is your own estimate per year.';

create index offers_user_idx on public.offers (user_id, status);
create trigger offers_updated_at before update on public.offers
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Activity log: offers are their own kind of record
-- ---------------------------------------------------------------------------

alter table public.activity_log drop constraint activity_log_entity_type_check;
alter table public.activity_log add constraint activity_log_entity_type_check
  check (entity_type in ('job','application','company','contact','outreach','reminder','profile','source','experience','resume','material','submission','mail','offer'));

-- ---------------------------------------------------------------------------
-- Row Level Security: owner-only, like every other table.
-- ---------------------------------------------------------------------------

alter table public.interview_prep enable row level security;
alter table public.offers         enable row level security;

do $$
declare
  t text;
begin
  foreach t in array array['interview_prep','offers']
  loop
    execute format('create policy "%1$s: owner selects" on public.%1$I for select to authenticated using (user_id = (select auth.uid()))', t);
    execute format('create policy "%1$s: owner inserts" on public.%1$I for insert to authenticated with check (user_id = (select auth.uid()))', t);
    execute format('create policy "%1$s: owner updates" on public.%1$I for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()))', t);
    execute format('create policy "%1$s: owner deletes" on public.%1$I for delete to authenticated using (user_id = (select auth.uid()))', t);
  end loop;
end
$$;

-- ---------------------------------------------------------------------------
-- Daily HN apply-link check
-- ---------------------------------------------------------------------------

create or replace function private.request_link_check()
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
    raise exception 'JobFlow link check is not set up: create the Vault secrets jobflow_collect_url and jobflow_ingest_secret';
  end if;
  return net.http_post(
    url                  := regexp_replace(trim(v_url), '/api/collect/?$', '/api/link-check'),
    body                 := jsonb_build_object('trigger', 'schedule'),
    headers              := jsonb_build_object(
                              'Content-Type', 'application/json',
                              'Authorization', 'Bearer ' || trim(v_secret)),
    timeout_milliseconds := 30000
  );
end;
$$;

revoke all on function private.request_link_check() from public, anon, authenticated;

-- Daily at 04:53 UTC (10:23 in India): after discovery (03:41), off the hour.
select cron.schedule('jobflow-link-check', '53 4 * * *', $cron$select private.request_link_check()$cron$);
