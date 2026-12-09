-- JobFlow initial schema.
--
-- Single-user personal CRM, but every row is still owned by a user and
-- protected by Row Level Security, so the anon/publishable key can never
-- read anything without a valid session.
--
-- Conventions
--   * UUID primary keys (gen_random_uuid()).
--   * Every user-owned table has user_id -> auth.users, created_at, updated_at.
--   * Enumerations are text + CHECK constraints (easier to evolve than enums).
--   * Business rules (matching, dedup, normalisation) live in TypeScript;
--     the database enforces integrity: ownership, uniqueness, valid states.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- profiles: one row per auth user, holds the master professional profile and
-- job-search preferences. Matching thresholds live in match_settings so they
-- are user-configurable without a migration.
-- ---------------------------------------------------------------------------

create table public.profiles (
  id                  uuid primary key references auth.users (id) on delete cascade,
  full_name           text,
  headline            text,
  location            text,
  timezone            text,
  years_experience    numeric(4,1) check (years_experience is null or years_experience >= 0),
  summary             text,
  linkedin_url        text,
  github_url          text,
  portfolio_url       text,
  target_roles        text[] not null default '{}',
  employment_types    text[] not null default '{}',
  workplace_types     text[] not null default '{}',
  preferred_locations text[] not null default '{}',
  salary_min          integer check (salary_min is null or salary_min >= 0),
  salary_currency     text,
  salary_period       text check (salary_period is null or salary_period in ('year','month','hour','project')),
  match_settings      jsonb not null default '{}'::jsonb,
  follow_up_settings  jsonb not null default '{}'::jsonb,
  onboarded_at        timestamptz,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

create trigger profiles_updated_at before update on public.profiles
  for each row execute function public.set_updated_at();

-- Create the profile row automatically when a user signs up.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id) values (new.id)
  on conflict (id) do nothing;
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------------
-- profile_technologies: the user's stack, by category. tech_slug refers to
-- the TypeScript dictionary (lib/matching/dictionary.ts). Custom technologies
-- not in the dictionary carry their own label and aliases.
-- ---------------------------------------------------------------------------

create table public.profile_technologies (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users (id) on delete cascade,
  tech_slug   text not null check (tech_slug ~ '^[a-z0-9][a-z0-9_.+#-]*$'),
  category    text not null check (category in ('core','secondary','learning','excluded')),
  custom_label   text,
  custom_aliases text[] not null default '{}',
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (user_id, tech_slug)
);

create index profile_technologies_user_idx on public.profile_technologies (user_id);
create trigger profile_technologies_updated_at before update on public.profile_technologies
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- companies
-- ---------------------------------------------------------------------------

create table public.companies (
  id               uuid primary key default gen_random_uuid(),
  user_id          uuid not null references auth.users (id) on delete cascade,
  name             text not null check (length(trim(name)) > 0),
  normalized_name  text not null,
  website          text,
  domain           text,
  industry         text,
  employee_range   text,
  funding_stage    text,
  location         text,
  notes            text,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (user_id, normalized_name)
);

create index companies_user_idx on public.companies (user_id);
create index companies_domain_idx on public.companies (user_id, domain) where domain is not null;
create trigger companies_updated_at before update on public.companies
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- jobs: one row per distinct opportunity. Duplicate protection is layered:
--   1. (user_id, source, external_id)  same listing from the same source
--   2. (user_id, canonical_url)        same posting URL after normalisation
--   3. (user_id, fingerprint)          same company + title + location
-- The ingestion service (lib/ingestion) checks all three before inserting and
-- these constraints are the race-safe backstop.
--
-- relevance is written by the matching engine; relevance_override is the
-- user's manual decision and always wins in the UI.
-- triage_status is the discovery-side state; the application pipeline lives in
-- the applications table and is never created automatically.
-- ---------------------------------------------------------------------------

create table public.jobs (
  id                  uuid primary key default gen_random_uuid(),
  user_id             uuid not null references auth.users (id) on delete cascade,
  company_id          uuid references public.companies (id) on delete set null,
  source              text not null check (source in (
                        'manual','manual_url','linkedin_email','linkedin_url',
                        'greenhouse','lever','ashby','remotive','arbeitnow',
                        'career_page','other')),
  external_id         text,
  title               text not null check (length(trim(title)) > 0),
  company_name        text not null check (length(trim(company_name)) > 0),
  description         text,
  description_html    text,
  apply_url           text,
  source_url          text,
  canonical_url       text,
  location            text,
  workplace_type      text check (workplace_type is null or workplace_type in ('remote','hybrid','onsite')),
  employment_type     text check (employment_type is null or employment_type in ('full_time','part_time','contract','freelance','internship','temporary')),
  experience_min      numeric(4,1),
  experience_max      numeric(4,1),
  salary_min          integer,
  salary_max          integer,
  salary_currency     text,
  salary_period       text check (salary_period is null or salary_period in ('year','month','hour','project')),
  published_at        timestamptz,
  expires_at          timestamptz,
  closed_at           timestamptz,
  fingerprint         text not null,
  relevance           text check (relevance is null or relevance in ('highly_relevant','relevant','review','irrelevant')),
  relevance_override  text check (relevance_override is null or relevance_override in ('highly_relevant','relevant','review','irrelevant')),
  triage_status       text not null default 'new' check (triage_status in ('new','shortlisted','archived','ignored')),
  notes               text,
  source_metadata     jsonb not null default '{}'::jsonb,
  raw                 jsonb,
  first_seen_at       timestamptz not null default now(),
  last_seen_at        timestamptz not null default now(),
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  check (experience_min is null or experience_max is null or experience_min <= experience_max),
  check (salary_min is null or salary_max is null or salary_min <= salary_max)
);

create unique index jobs_source_external_uidx on public.jobs (user_id, source, external_id) where external_id is not null;
create unique index jobs_canonical_url_uidx on public.jobs (user_id, canonical_url) where canonical_url is not null;
create unique index jobs_fingerprint_uidx on public.jobs (user_id, fingerprint);
create index jobs_user_created_idx on public.jobs (user_id, created_at desc);
create index jobs_user_published_idx on public.jobs (user_id, published_at desc nulls last);
create index jobs_user_relevance_idx on public.jobs (user_id, coalesce(relevance_override, relevance));
create index jobs_user_triage_idx on public.jobs (user_id, triage_status);
create index jobs_company_idx on public.jobs (company_id);
create trigger jobs_updated_at before update on public.jobs
  for each row execute function public.set_updated_at();

-- Every time a job is seen (any source, any run) a sighting is recorded, so a
-- job that appears on Greenhouse and in a LinkedIn alert keeps both origins.
create table public.job_sightings (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references auth.users (id) on delete cascade,
  job_id        uuid not null references public.jobs (id) on delete cascade,
  source        text not null,
  external_id   text,
  url           text,
  source_run_id uuid,
  seen_at       timestamptz not null default now(),
  created_at    timestamptz not null default now()
);

create unique index job_sightings_uidx on public.job_sightings (job_id, source, coalesce(external_id, ''), coalesce(url, ''));
create index job_sightings_user_idx on public.job_sightings (user_id);

-- Technologies detected in a job description by the rule engine.
create table public.job_technologies (
  job_id      uuid not null references public.jobs (id) on delete cascade,
  user_id     uuid not null references auth.users (id) on delete cascade,
  tech_slug   text not null,
  mentions    integer not null default 1 check (mentions > 0),
  in_title    boolean not null default false,
  optional    boolean not null default false,
  created_at  timestamptz not null default now(),
  primary key (job_id, tech_slug)
);

create index job_technologies_user_tech_idx on public.job_technologies (user_id, tech_slug);

-- The outcome of matching a job against the profile. Replaces AI scoring.
create table public.job_matches (
  job_id             uuid primary key references public.jobs (id) on delete cascade,
  user_id            uuid not null references auth.users (id) on delete cascade,
  relevance          text not null check (relevance in ('highly_relevant','relevant','review','irrelevant')),
  matched_core       text[] not null default '{}',
  matched_secondary  text[] not null default '{}',
  matched_learning   text[] not null default '{}',
  excluded_hits      text[] not null default '{}',
  missing            text[] not null default '{}',
  reasons            text[] not null default '{}',
  rule_version       integer not null,
  computed_at        timestamptz not null default now()
);

create index job_matches_user_idx on public.job_matches (user_id, relevance);

-- ---------------------------------------------------------------------------
-- applications: created only by an explicit user action. One per job.
-- ---------------------------------------------------------------------------

create table public.applications (
  id                 uuid primary key default gen_random_uuid(),
  user_id            uuid not null references auth.users (id) on delete cascade,
  job_id             uuid not null unique references public.jobs (id) on delete cascade,
  company_id         uuid references public.companies (id) on delete set null,
  status             text not null default 'shortlisted' check (status in (
                       'discovered','shortlisted','preparing','applied','outreach_sent',
                       'interview','offer','rejected','withdrawn','archived')),
  custom_status      text,
  applied_at         timestamptz,
  resume_version     text,
  cover_letter       text,
  salary_expectation text,
  notes              text,
  interview_at       timestamptz,
  next_follow_up_at  timestamptz,
  status_changed_at  timestamptz not null default now(),
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);

create index applications_user_status_idx on public.applications (user_id, status);
create index applications_user_applied_idx on public.applications (user_id, applied_at);
create trigger applications_updated_at before update on public.applications
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- contacts
-- ---------------------------------------------------------------------------

create table public.contacts (
  id                  uuid primary key default gen_random_uuid(),
  user_id             uuid not null references auth.users (id) on delete cascade,
  company_id          uuid references public.companies (id) on delete set null,
  name                text not null check (length(trim(name)) > 0),
  designation         text,
  role                text check (role is null or role in (
                        'founder','co_founder','cto','head_of_engineering','engineering_manager',
                        'technical_recruiter','talent_acquisition','hr','other')),
  email               text,
  email_source        text,
  linkedin_url        text,
  source              text,
  verification_status text not null default 'unverified' check (verification_status in ('unverified','verified','invalid')),
  notes               text,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

create index contacts_user_idx on public.contacts (user_id);
create index contacts_company_idx on public.contacts (company_id);
create unique index contacts_user_email_uidx on public.contacts (user_id, lower(email)) where email is not null;
create trigger contacts_updated_at before update on public.contacts
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- outreach: drafts and history. Nothing here is ever sent automatically;
-- status moves to 'sent' only when the user marks it.
-- ---------------------------------------------------------------------------

create table public.outreach (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references auth.users (id) on delete cascade,
  application_id  uuid references public.applications (id) on delete set null,
  contact_id      uuid references public.contacts (id) on delete set null,
  company_id      uuid references public.companies (id) on delete set null,
  channel         text not null check (channel in ('email','linkedin')),
  kind            text not null check (kind in (
                    'recruiter_email','founder_email','linkedin_connection',
                    'linkedin_follow_up','application_follow_up','other')),
  subject         text,
  body            text not null default '',
  status          text not null default 'draft' check (status in ('draft','approved','sent','replied','cancelled')),
  template_key    text,
  gmail_draft_id  text,
  approved_at     timestamptz,
  sent_at         timestamptz,
  replied_at      timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

create index outreach_user_status_idx on public.outreach (user_id, status);
create index outreach_application_idx on public.outreach (application_id);
create trigger outreach_updated_at before update on public.outreach
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- follow_up_reminders
-- ---------------------------------------------------------------------------

create table public.follow_up_reminders (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references auth.users (id) on delete cascade,
  application_id  uuid references public.applications (id) on delete cascade,
  outreach_id     uuid references public.outreach (id) on delete cascade,
  kind            text not null check (kind in ('application_follow_up','outreach_follow_up','interview','check_status','custom')),
  title           text not null,
  due_at          timestamptz not null,
  status          text not null default 'pending' check (status in ('pending','notified','done','dismissed')),
  notified_at     timestamptz,
  completed_at    timestamptz,
  note            text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

create index follow_up_reminders_user_due_idx on public.follow_up_reminders (user_id, status, due_at);
create trigger follow_up_reminders_updated_at before update on public.follow_up_reminders
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- activity_log: append-only history of meaningful actions.
-- ---------------------------------------------------------------------------

create table public.activity_log (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references auth.users (id) on delete cascade,
  entity_type     text not null check (entity_type in ('job','application','company','contact','outreach','reminder','profile','source')),
  entity_id       uuid,
  job_id          uuid references public.jobs (id) on delete cascade,
  application_id  uuid references public.applications (id) on delete cascade,
  action          text not null,
  details         jsonb not null default '{}'::jsonb,
  created_at      timestamptz not null default now()
);

create index activity_log_user_created_idx on public.activity_log (user_id, created_at desc);
create index activity_log_application_idx on public.activity_log (application_id, created_at desc);
create index activity_log_job_idx on public.activity_log (job_id, created_at desc);

-- ---------------------------------------------------------------------------
-- source_configs / source_runs: what to collect and what happened.
-- ---------------------------------------------------------------------------

create table public.source_configs (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references auth.users (id) on delete cascade,
  source_type  text not null check (source_type in (
                 'greenhouse','lever','ashby','remotive','arbeitnow','gmail_linkedin_alerts','career_page')),
  name         text not null,
  config       jsonb not null default '{}'::jsonb,
  enabled      boolean not null default true,
  last_run_at  timestamptz,
  last_status  text,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  unique (user_id, source_type, name)
);

create trigger source_configs_updated_at before update on public.source_configs
  for each row execute function public.set_updated_at();

create table public.source_runs (
  id               uuid primary key default gen_random_uuid(),
  user_id          uuid not null references auth.users (id) on delete cascade,
  source_config_id uuid references public.source_configs (id) on delete set null,
  source_type      text not null,
  trigger          text not null default 'manual' check (trigger in ('manual','schedule','webhook','n8n')),
  idempotency_key  text,
  status           text not null default 'running' check (status in ('running','success','partial','failed')),
  started_at       timestamptz not null default now(),
  finished_at      timestamptz,
  fetched_count    integer not null default 0,
  inserted_count   integer not null default 0,
  updated_count    integer not null default 0,
  duplicate_count  integer not null default 0,
  error_count      integer not null default 0,
  errors           jsonb not null default '[]'::jsonb,
  created_at       timestamptz not null default now()
);

create unique index source_runs_idempotency_uidx on public.source_runs (user_id, idempotency_key) where idempotency_key is not null;
create index source_runs_user_started_idx on public.source_runs (user_id, started_at desc);

alter table public.job_sightings
  add constraint job_sightings_source_run_fk foreign key (source_run_id)
  references public.source_runs (id) on delete set null;

-- ---------------------------------------------------------------------------
-- Row Level Security: every table is owner-only.
-- (select auth.uid()) is evaluated once per statement, not once per row.
-- ---------------------------------------------------------------------------

alter table public.profiles              enable row level security;
alter table public.profile_technologies  enable row level security;
alter table public.companies             enable row level security;
alter table public.jobs                  enable row level security;
alter table public.job_sightings         enable row level security;
alter table public.job_technologies      enable row level security;
alter table public.job_matches           enable row level security;
alter table public.applications          enable row level security;
alter table public.contacts              enable row level security;
alter table public.outreach              enable row level security;
alter table public.follow_up_reminders   enable row level security;
alter table public.activity_log          enable row level security;
alter table public.source_configs        enable row level security;
alter table public.source_runs           enable row level security;

create policy "profiles: owner reads"   on public.profiles for select to authenticated using (id = (select auth.uid()));
create policy "profiles: owner updates" on public.profiles for update to authenticated using (id = (select auth.uid())) with check (id = (select auth.uid()));

do $$
declare
  t text;
begin
  foreach t in array array[
    'profile_technologies','companies','jobs','job_sightings','job_technologies','job_matches',
    'applications','contacts','outreach','follow_up_reminders','source_configs','source_runs'
  ]
  loop
    execute format('create policy "%1$s: owner selects" on public.%1$I for select to authenticated using (user_id = (select auth.uid()))', t);
    execute format('create policy "%1$s: owner inserts" on public.%1$I for insert to authenticated with check (user_id = (select auth.uid()))', t);
    execute format('create policy "%1$s: owner updates" on public.%1$I for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()))', t);
    execute format('create policy "%1$s: owner deletes" on public.%1$I for delete to authenticated using (user_id = (select auth.uid()))', t);
  end loop;
end
$$;

-- The activity log is append-only from the client's point of view.
create policy "activity_log: owner selects" on public.activity_log for select to authenticated using (user_id = (select auth.uid()));
create policy "activity_log: owner inserts" on public.activity_log for insert to authenticated with check (user_id = (select auth.uid()));
