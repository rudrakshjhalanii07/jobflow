-- Phase 1: work eligibility (docs/ARCHITECTURE.md, "Eligibility classifier").
--
-- 1. profiles: where the owner lives, may work, needs sponsorship and would
--    relocate. All nullable or empty by default: nothing is assumed, and the
--    classifier stays off until the owner fills them in (Settings).
-- 2. profiles.is_test_account: provenance for accounts. True only for
--    accounts whose email is on the reserved `example.test` domain (RFC 2606),
--    the same rule the e2e harness enforces (e2e/env.ts). Set by the
--    database, never by the client: a trigger fills it on insert and refuses
--    client changes.
-- 3. jobs.submitted_via: provenance for jobs. 'app_form' (the owner's add-job
--    form), 'ingest_webhook' (/api/ingest), 'collector' (/api/collect). Set by
--    server code from now on. Existing rows stay NULL ("unknown"): their
--    origin is not inferred after the fact.
-- 4. jobs.eligibility / eligibility_override / effective_eligibility
--    (generated), mirroring relevance. The classifier writes eligibility; the
--    owner's override always wins and is never touched by the classifier.
-- 5. job_eligibility: the classifier's verdict per job with reasons, signals
--    and rule version. One row per job (primary key), so reruns update in
--    place and never duplicate. Separate from job_matches so classifying
--    eligibility never rewrites relevance.
--
-- Data safety: this file adds columns, one table, two indexes and one
-- trigger. It deletes nothing, and the only existing rows it changes are
-- the profiles of accounts on @example.test (is_test_account = true; their
-- updated_at moves). No job, application, status, reminder or activity row is
-- modified. Existing RLS policies are left as they are; the new table gets
-- the same owner-only policies as every other user table. Every statement
-- is transactional, so the file applies completely or not at all.

-- ---------------------------------------------------------------------------
-- 1. profiles: eligibility answers
-- ---------------------------------------------------------------------------

alter table public.profiles
  add column residence_country           text check (residence_country is null or residence_country ~ '^[A-Z]{2}$'),
  add column work_authorized_countries   text[] not null default '{}'
    check (cardinality(work_authorized_countries) = 0
           or array_to_string(work_authorized_countries, ',') ~ '^[A-Z]{2}(,[A-Z]{2})*$'),
  add column needs_sponsorship_elsewhere boolean,
  add column relocation                  text check (relocation is null or relocation in ('none','within_authorized','anywhere'));

comment on column public.profiles.residence_country is 'ISO 3166-1 alpha-2 code of the country the owner lives in.';
comment on column public.profiles.work_authorized_countries is 'ISO 3166-1 alpha-2 codes of countries where the owner may work without sponsorship.';
comment on column public.profiles.relocation is 'none: stay put; within_authorized: move within authorized countries; anywhere: also abroad (with sponsorship where needed).';

-- ---------------------------------------------------------------------------
-- 2. profiles.is_test_account
-- ---------------------------------------------------------------------------

alter table public.profiles add column is_test_account boolean not null default false;
comment on column public.profiles.is_test_account is 'Set by the database from the auth email (@example.test). Test data is reported separately and never counted as the owner''s.';

-- Security invoker on purpose: current_user must be the caller's role for the
-- update guard. Profiles are only inserted by handle_new_user (security
-- definer, so it may read auth.users); clients have no insert policy.
create or replace function public.profiles_test_account_flag()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    new.is_test_account := exists (
      select 1 from auth.users u where u.id = new.id and lower(u.email) like '%@example.test'
    );
  elsif new.is_test_account is distinct from old.is_test_account
        and current_user in ('anon', 'authenticated') then
    raise exception 'is_test_account is managed by the database'
      using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke execute on function public.profiles_test_account_flag() from public, anon, authenticated;

create trigger profiles_test_account_flag
  before insert or update on public.profiles
  for each row execute function public.profiles_test_account_flag();

update public.profiles p
   set is_test_account = true
  from auth.users u
 where u.id = p.id
   and lower(u.email) like '%@example.test'
   and not p.is_test_account;

-- ---------------------------------------------------------------------------
-- 3. jobs.submitted_via
-- ---------------------------------------------------------------------------

alter table public.jobs
  add column submitted_via text check (submitted_via is null or submitted_via in ('app_form','ingest_webhook','collector'));
comment on column public.jobs.submitted_via is 'Which door the job came in by. NULL for rows created before this column existed or inserted directly.';

-- ---------------------------------------------------------------------------
-- 4. jobs: eligibility, override, effective value
-- ---------------------------------------------------------------------------

alter table public.jobs
  add column eligibility          text check (eligibility is null or eligibility in ('eligible','likely','unclear','not_eligible')),
  add column eligibility_override text check (eligibility_override is null or eligibility_override in ('eligible','likely','unclear','not_eligible'));
alter table public.jobs
  add column effective_eligibility text generated always as (coalesce(eligibility_override, eligibility)) stored;

create index jobs_user_effective_eligibility_idx on public.jobs (user_id, effective_eligibility);

-- ---------------------------------------------------------------------------
-- 5. job_eligibility
-- ---------------------------------------------------------------------------

create table public.job_eligibility (
  job_id        uuid primary key,
  user_id       uuid not null references auth.users (id) on delete cascade,
  verdict       text not null check (verdict in ('eligible','likely','unclear','not_eligible')),
  reasons       text[] not null default '{}',
  signals       jsonb not null default '{}'::jsonb,
  rule_version  integer not null,
  computed_at   timestamptz not null default now(),
  -- A verdict can only belong to its owner's job.
  foreign key (job_id, user_id) references public.jobs (id, user_id) on delete cascade
);
create index job_eligibility_user_idx on public.job_eligibility (user_id, verdict);

alter table public.job_eligibility enable row level security;
create policy "job_eligibility: owner selects" on public.job_eligibility for select to authenticated using (user_id = (select auth.uid()));
create policy "job_eligibility: owner inserts" on public.job_eligibility for insert to authenticated with check (user_id = (select auth.uid()));
create policy "job_eligibility: owner updates" on public.job_eligibility for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "job_eligibility: owner deletes" on public.job_eligibility for delete to authenticated using (user_id = (select auth.uid()));
