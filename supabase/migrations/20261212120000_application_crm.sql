-- Phase 5A-1: the application tracker grows the stages and people of a real
-- job search.
--
--   * Three new fixed stages: Interested (before Preparing), Ready for review
--     (the approval gate before anything is submitted) and Assessment (between
--     Applied and Interview). Every existing user gets them; new users get the
--     full set from the seed.
--   * Applications keep the employer, the recruiting agency, the recruiter and
--     the way you applied as separate facts. The job's own discovery source is
--     untouched (jobs.source).
--   * An undisclosed client is never stored as an employer: the database
--     refuses an application that is both "employer undisclosed" and linked to
--     an employer company.
--
-- Additive only. It deletes nothing, and changes no existing row: existing
-- statuses keep their labels and positions (the new ones slot in between),
-- existing applications get employer_disclosed = true and NULL elsewhere.
-- No policy changes: the new columns are covered by the existing owner-only
-- policies on applications, and the new statuses by those on
-- application_statuses.

-- ---------------------------------------------------------------------------
-- Stages
-- ---------------------------------------------------------------------------

alter table public.application_statuses drop constraint application_statuses_system_key_check;
alter table public.application_statuses add constraint application_statuses_system_key_check
  check (system_key is null or system_key in (
    'interested','preparing','ready_for_review','applied','assessment',
    'outreach_sent','interview','offer','rejected','withdrawn','archived'));

-- New users: the whole pipeline, evenly spaced.
create or replace function public.seed_application_statuses(uid uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.application_statuses (user_id, label, system_key, is_closed, position)
  values
    (uid, 'Interested',       'interested',       false,  10),
    (uid, 'Preparing',        'preparing',        false,  20),
    (uid, 'Ready for review', 'ready_for_review', false,  30),
    (uid, 'Applied',          'applied',          false,  40),
    (uid, 'Assessment',       'assessment',       false,  50),
    (uid, 'Outreach sent',    'outreach_sent',    false,  60),
    (uid, 'Interview',        'interview',        false,  70),
    (uid, 'Offer',            'offer',            false,  80),
    (uid, 'Rejected',         'rejected',         true,   90),
    (uid, 'Withdrawn',        'withdrawn',        true,  100),
    (uid, 'Archived',         'archived',         true,  110)
  on conflict (user_id, system_key) do nothing;
$$;
revoke execute on function public.seed_application_statuses(uuid) from public, anon, authenticated;

-- Existing users: add the three stages next to the stages they belong with,
-- without moving any existing status. Positions may tie; the app orders ties
-- by label and renumbers on the next reorder. A user who already has a
-- custom status with the same name keeps theirs and gets no duplicate.
insert into public.application_statuses (user_id, label, system_key, is_closed, position)
select a.user_id, n.label, n.system_key, false, n.position
from (
  select user_id,
         max(position) filter (where system_key = 'preparing') as preparing,
         max(position) filter (where system_key = 'interview') as interview
  from public.application_statuses
  group by user_id
) a
cross join lateral (values
  ('Interested',       'interested',       coalesce(a.preparing, 10) - 5),
  ('Ready for review', 'ready_for_review', coalesce(a.preparing, 10) + 5),
  ('Assessment',       'assessment',       coalesce(a.interview, 40) - 5)
) as n (label, system_key, position)
where not exists (
  select 1 from public.application_statuses s
  where s.user_id = a.user_id and lower(trim(s.label)) = lower(n.label)
)
on conflict (user_id, system_key) do nothing;

-- ---------------------------------------------------------------------------
-- Employer, agency, recruiter, channel
-- ---------------------------------------------------------------------------

-- Composite keys so an application can only point at the same user's rows.
alter table public.companies add constraint companies_id_user_key unique (id, user_id);
alter table public.contacts  add constraint contacts_id_user_key  unique (id, user_id);

alter table public.applications
  add column agency_company_id    uuid,
  add column employer_disclosed   boolean not null default true,
  add column recruiter_contact_id uuid,
  add column channel              text check (channel is null or channel in ('direct','agency','referral','platform','other'));

comment on column public.applications.company_id is 'The employer. NULL when the employer is unknown or undisclosed.';
comment on column public.applications.agency_company_id is 'The recruiting agency or intermediary, if any. Never the employer.';
comment on column public.applications.employer_disclosed is 'False when an agency has not named its client. The employer is then never filled in.';
comment on column public.applications.recruiter_contact_id is 'The recruiter handling this application (agency or in-house).';
comment on column public.applications.channel is 'How you applied: direct, agency, referral, platform or other. Separate from where the job was found (jobs.source).';

alter table public.applications
  add constraint applications_agency_owner_fk foreign key (agency_company_id, user_id)
    references public.companies (id, user_id) on delete set null (agency_company_id),
  add constraint applications_recruiter_owner_fk foreign key (recruiter_contact_id, user_id)
    references public.contacts (id, user_id) on delete set null (recruiter_contact_id),
  add constraint applications_undisclosed_has_no_employer check (employer_disclosed or company_id is null),
  add constraint applications_agency_not_employer check (agency_company_id is null or company_id is null or agency_company_id <> company_id);

create index applications_agency_idx on public.applications (agency_company_id) where agency_company_id is not null;
create index applications_recruiter_idx on public.applications (recruiter_contact_id) where recruiter_contact_id is not null;

-- Follow-up lists read pending reminders by due date.
create index follow_up_reminders_user_pending_due_idx on public.follow_up_reminders (user_id, due_at)
  where status in ('pending','notified');
