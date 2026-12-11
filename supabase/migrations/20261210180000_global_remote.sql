-- Global remote eligibility (eligibility rules version 2).
--
-- 1. profiles.accepts_contractor: the owner takes international contractor
--    arrangements (Deel, employer of record, independent contractor). On by
--    default; turned off in Settings.
-- 2. profiles.home_city: only used in reasons ("in Lyon, your city").
-- 3. jobs.eligibility_route and job_eligibility.route: how a job would be
--    taken, apart from the verdict: 'remote' (from home), 'in_country'
--    (on-site/hybrid where the owner may work) or 'abroad' (relocation with
--    a visa sponsor or relocation help). NULL when unknown or not checked.
--    Discover's default view leaves 'abroad' out; it has its own tab.
-- 4. jobs.employment_type also allows 'contractor' (an ongoing independent
--    contractor engagement), apart from 'contract' (fixed term).
--
-- Data safety: this file adds four columns and one index, and replaces one
-- CHECK constraint with a wider one (every existing value stays valid). It
-- deletes nothing and updates no rows: existing profiles read the
-- accepts_contractor default (true), and the new route columns start NULL
-- until the eligibility backfill is run. No job, application, status,
-- reminder, match, override or activity row is modified. RLS policies are
-- unchanged; the new columns sit on tables whose owner-only policies already
-- cover them. Transactional: it applies completely or not at all.

-- ---------------------------------------------------------------------------
-- 1-2. profiles
-- ---------------------------------------------------------------------------

alter table public.profiles
  add column accepts_contractor boolean not null default true,
  add column home_city          text check (home_city is null or char_length(home_city) between 1 and 80);

comment on column public.profiles.accepts_contractor is 'Takes international contractor arrangements (Deel, employer of record, independent contractor). Default true.';
comment on column public.profiles.home_city is 'The owner''s city, used only to explain eligibility ("in Lyon, your city").';

-- ---------------------------------------------------------------------------
-- 3. routes
-- ---------------------------------------------------------------------------

alter table public.jobs
  add column eligibility_route text check (eligibility_route is null or eligibility_route in ('remote','in_country','abroad'));
comment on column public.jobs.eligibility_route is 'How the job would be taken: remote from home, in a country where the owner may work, or abroad (relocation). Written by the eligibility classifier.';

create index jobs_user_eligibility_route_idx on public.jobs (user_id, eligibility_route);

alter table public.job_eligibility
  add column route text check (route is null or route in ('remote','in_country','abroad'));

-- ---------------------------------------------------------------------------
-- 4. employment_type: add 'contractor'
-- ---------------------------------------------------------------------------

alter table public.jobs drop constraint jobs_employment_type_check;
alter table public.jobs
  add constraint jobs_employment_type_check
  check (employment_type is null or employment_type in ('full_time','part_time','contractor','contract','freelance','internship','temporary'));
