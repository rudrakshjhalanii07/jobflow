-- Milestone 2: applications pipeline.
--
-- 1. application_statuses: per-user, ordered, renameable pipeline stages.
--    Eight defaults (system_key set) are seeded for every user; custom ones
--    can be added. Defaults cannot be deleted (RLS); a status in use cannot
--    be deleted (FK).
-- 2. applications.status (fixed CHECK list) -> applications.status_id.
-- 3. Every status change is written to activity_log by a trigger, with the
--    labels copied into details so history survives renames and deletes.
-- 4. Interview and follow-up dates live in follow_up_reminders (kinds
--    'interview' and 'application_follow_up'); a trigger keeps
--    applications.next_interview_at / next_follow_up_at current for sorting.
-- 5. jobs.effective_relevance / relevance_rank (generated) for filtering and
--    sorting with the manual override applied.
-- 6. Composite (id, user_id) foreign keys so an application can only point
--    at its owner's job and status, and a reminder at its owner's application.
--
-- Data safety: applications had 0 rows when this was written. The backfill
-- below still maps every old value, so it is safe on a populated table:
--   * status discovered/shortlisted (job triage states) -> 'preparing';
--     every other old status -> the default with the same key.
--   * a non-empty custom_status becomes a custom status for that user (label
--     cut to 40 characters) and wins over status, so no text is lost.
--   * interview_at keeps its value as next_interview_at.
-- Every statement here is transactional (no CONCURRENTLY, no enum changes),
-- so the file applies completely or not at all.

-- ---------------------------------------------------------------------------
-- 1. application_statuses
-- ---------------------------------------------------------------------------

create table public.application_statuses (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references auth.users (id) on delete cascade,
  label        text not null check (length(trim(label)) between 1 and 40),
  system_key   text check (system_key is null or system_key in (
                 'preparing','applied','outreach_sent','interview','offer','rejected','withdrawn','archived')),
  is_closed    boolean not null default false,
  position     integer not null default 0,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  unique (id, user_id),
  unique (user_id, system_key)
);

create unique index application_statuses_label_uidx on public.application_statuses (user_id, lower(trim(label)));
create index application_statuses_user_position_idx on public.application_statuses (user_id, position);
create trigger application_statuses_updated_at before update on public.application_statuses
  for each row execute function public.set_updated_at();

alter table public.application_statuses enable row level security;
create policy "application_statuses: owner selects" on public.application_statuses
  for select to authenticated using (user_id = (select auth.uid()));
create policy "application_statuses: owner inserts" on public.application_statuses
  for insert to authenticated with check (user_id = (select auth.uid()) and system_key is null);
create policy "application_statuses: owner updates" on public.application_statuses
  for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
-- Defaults (system_key not null) can be renamed and reordered, never deleted.
create policy "application_statuses: owner deletes custom" on public.application_statuses
  for delete to authenticated using (user_id = (select auth.uid()) and system_key is null);

-- A default status keeps its system_key: it marks the row as a default and
-- 'applied' drives the automatic applied date.
create or replace function public.application_statuses_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.system_key is distinct from old.system_key then
    raise exception 'system_key cannot be changed' using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger application_statuses_guard before update on public.application_statuses
  for each row execute function public.application_statuses_guard();

create or replace function public.seed_application_statuses(uid uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.application_statuses (user_id, label, system_key, is_closed, position)
  values
    (uid, 'Preparing',     'preparing',     false, 10),
    (uid, 'Applied',       'applied',       false, 20),
    (uid, 'Outreach sent', 'outreach_sent', false, 30),
    (uid, 'Interview',     'interview',     false, 40),
    (uid, 'Offer',         'offer',         false, 50),
    (uid, 'Rejected',      'rejected',      true,  60),
    (uid, 'Withdrawn',     'withdrawn',     true,  70),
    (uid, 'Archived',      'archived',      true,  80)
  on conflict (user_id, system_key) do nothing;
$$;

revoke execute on function public.seed_application_statuses(uuid) from public, anon, authenticated;

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id) values (new.id)
  on conflict (id) do nothing;
  perform public.seed_application_statuses(new.id);
  return new;
end;
$$;

revoke execute on function public.handle_new_user() from public, anon, authenticated;

select public.seed_application_statuses(id) from auth.users;

-- ---------------------------------------------------------------------------
-- 2. applications: status -> status_id, ownership-safe foreign keys
-- ---------------------------------------------------------------------------

alter table public.jobs add constraint jobs_id_user_key unique (id, user_id);
alter table public.applications add constraint applications_id_user_key unique (id, user_id);

alter table public.applications add column status_id uuid;

-- Free-text custom statuses become real custom statuses.
insert into public.application_statuses (user_id, label, is_closed, position)
select user_id, label, false, 100 + (row_number() over (partition by user_id order by label))::int
from (
  select distinct on (user_id, lower(left(trim(custom_status), 40)))
    user_id, left(trim(custom_status), 40) as label
  from public.applications
  where length(trim(coalesce(custom_status, ''))) > 0
  order by user_id, lower(left(trim(custom_status), 40)), left(trim(custom_status), 40)
) c
where not exists (
  select 1 from public.application_statuses s
  where s.user_id = c.user_id and lower(trim(s.label)) = lower(c.label)
);

update public.applications a
set status_id = s.id
from public.application_statuses s
where s.user_id = a.user_id
  and length(trim(coalesce(a.custom_status, ''))) > 0
  and lower(trim(s.label)) = lower(left(trim(a.custom_status), 40));

update public.applications a
set status_id = s.id
from public.application_statuses s
where s.user_id = a.user_id
  and a.status_id is null
  and s.system_key = case a.status
    when 'discovered' then 'preparing'
    when 'shortlisted' then 'preparing'
    else a.status
  end;

alter table public.applications alter column status_id set not null;
alter table public.applications
  add constraint applications_status_fk foreign key (status_id, user_id)
  references public.application_statuses (id, user_id);
-- NO ACTION, not RESTRICT: a status in use still cannot be deleted, but the
-- check runs at the end of the statement, so deleting a user (which cascades
-- to both statuses and applications) is not blocked.
alter table public.applications
  add constraint applications_job_owner_fk foreign key (job_id, user_id)
  references public.jobs (id, user_id) on delete cascade;

drop index if exists public.applications_user_status_idx;
alter table public.applications drop column status;
alter table public.applications drop column custom_status;
alter table public.applications rename column interview_at to next_interview_at;

alter table public.applications
  add constraint applications_resume_version_len check (resume_version is null or length(resume_version) <= 200),
  add constraint applications_salary_expectation_len check (salary_expectation is null or length(salary_expectation) <= 200),
  add constraint applications_cover_letter_len check (cover_letter is null or length(cover_letter) <= 50000),
  add constraint applications_notes_len check (notes is null or length(notes) <= 20000);

create index applications_user_status_idx on public.applications (user_id, status_id);
create index applications_status_idx on public.applications (status_id, user_id);
create index applications_user_updated_idx on public.applications (user_id, updated_at desc);

-- ---------------------------------------------------------------------------
-- 3. Status history: every insert and status change goes to activity_log.
-- Runs as the caller, so the activity_log RLS insert policy still applies.
-- ---------------------------------------------------------------------------

create or replace function public.applications_status_stamp()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.status_id is distinct from old.status_id then
    new.status_changed_at = now();
  end if;
  return new;
end;
$$;

create trigger applications_status_stamp before update of status_id on public.applications
  for each row execute function public.applications_status_stamp();

create or replace function public.applications_log_status()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  to_label   text;
  from_label text;
begin
  select label into to_label from public.application_statuses where id = new.status_id;
  if tg_op = 'INSERT' then
    insert into public.activity_log (user_id, entity_type, entity_id, job_id, application_id, action, details)
    values (new.user_id, 'application', new.id, new.job_id, new.id, 'application.created',
            jsonb_build_object('to_status_id', new.status_id, 'to', to_label));
  elsif new.status_id is distinct from old.status_id then
    select label into from_label from public.application_statuses where id = old.status_id;
    insert into public.activity_log (user_id, entity_type, entity_id, job_id, application_id, action, details)
    values (new.user_id, 'application', new.id, new.job_id, new.id, 'application.status_changed',
            jsonb_build_object('from_status_id', old.status_id, 'from', from_label,
                               'to_status_id', new.status_id, 'to', to_label));
  end if;
  return null;
end;
$$;

create trigger applications_log_insert after insert on public.applications
  for each row execute function public.applications_log_status();
create trigger applications_log_status after update of status_id on public.applications
  for each row execute function public.applications_log_status();

-- ---------------------------------------------------------------------------
-- 4. Interview and follow-up dates (follow_up_reminders) and the derived
-- next_interview_at / next_follow_up_at on applications.
-- ---------------------------------------------------------------------------

alter table public.follow_up_reminders
  add constraint follow_up_reminders_application_owner_fk foreign key (application_id, user_id)
  references public.applications (id, user_id) on delete cascade;
alter table public.follow_up_reminders
  add constraint follow_up_reminders_title_len check (length(trim(title)) between 1 and 200),
  add constraint follow_up_reminders_note_len check (note is null or length(note) <= 4000);

-- Runs as the caller (RLS applies). Inlined rather than calling a helper, so
-- no extra function is exposed through the REST API.
create or replace function public.follow_up_reminders_sync_application()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  app_id uuid;
begin
  foreach app_id in array array[
    case when tg_op in ('UPDATE','DELETE') then old.application_id end,
    case when tg_op in ('INSERT','UPDATE') then new.application_id end
  ]
  loop
    continue when app_id is null;
    update public.applications a
    set next_interview_at = (
          select min(r.due_at) from public.follow_up_reminders r
          where r.application_id = a.id and r.kind = 'interview' and r.status in ('pending','notified')),
        next_follow_up_at = (
          select min(r.due_at) from public.follow_up_reminders r
          where r.application_id = a.id and r.kind = 'application_follow_up' and r.status in ('pending','notified'))
    where a.id = app_id;
  end loop;
  return null;
end;
$$;

create trigger follow_up_reminders_sync_application
  after insert or update or delete on public.follow_up_reminders
  for each row execute function public.follow_up_reminders_sync_application();

create index applications_user_next_interview_idx on public.applications (user_id, next_interview_at);
create index applications_user_next_follow_up_idx on public.applications (user_id, next_follow_up_at);

-- ---------------------------------------------------------------------------
-- 5. jobs: effective relevance for filtering and sorting.
-- ---------------------------------------------------------------------------

alter table public.jobs
  add column effective_relevance text generated always as (coalesce(relevance_override, relevance)) stored,
  add column relevance_rank smallint generated always as (
    case coalesce(relevance_override, relevance)
      when 'highly_relevant' then 4
      when 'relevant' then 3
      when 'review' then 2
      when 'irrelevant' then 1
      else 0
    end) stored;

drop index if exists public.jobs_user_relevance_idx;
create index jobs_user_effective_relevance_idx on public.jobs (user_id, effective_relevance);
create index jobs_user_employment_idx on public.jobs (user_id, employment_type);
create index jobs_user_company_idx on public.jobs (user_id, company_id);
