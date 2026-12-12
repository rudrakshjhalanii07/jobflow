-- Phase 5C, 5D and 5E: prefill snapshots, Gmail updates, contacts and outreach.
--
--   * application_submissions (5C): what the local prefill put in an
--     application form, captured when you clicked Submit yourself (or when
--     you asked for a snapshot). Screenshots live in the private
--     "submissions" bucket under <user id>/.
--   * mail_messages (5D): emails from senders JobFlow knows about, matched to
--     an application or an outreach thread. Each may carry a suggested status
--     change, which waits for you: nothing moves until you accept it.
--   * outreach (5E): a recipient address, the Gmail thread and draft
--     bookkeeping, and the grounding check. JobFlow asks for a Gmail draft
--     only after you approve the text and press the button; it never sends.
--   * profiles: phone and contact email, for application forms.
--
-- Additive only. Deletes nothing and changes no existing row. The only change
-- to an existing object is the activity_log entity_type CHECK, which gains
-- two values.

-- ---------------------------------------------------------------------------
-- Profile: what application forms ask for that JobFlow didn't keep yet
-- ---------------------------------------------------------------------------

alter table public.profiles
  add column phone          text check (phone is null or char_length(phone) between 3 and 40),
  add column contact_email  text check (contact_email is null or (char_length(contact_email) <= 320 and contact_email like '%_@_%'));

comment on column public.profiles.phone is 'Phone number for application forms, as you write it.';
comment on column public.profiles.contact_email is 'Email for application forms and outreach; empty means your sign-in email.';

-- ---------------------------------------------------------------------------
-- 5C: submission snapshots
-- ---------------------------------------------------------------------------

create table public.application_submissions (
  id               uuid primary key default gen_random_uuid(),
  user_id          uuid not null references auth.users (id) on delete cascade,
  application_id   uuid not null,
  trigger          text not null check (trigger in ('submit_click','manual')),
  page_url         text not null check (char_length(page_url) between 1 and 2000),
  ats              text not null check (ats in ('greenhouse','lever','ashby','other')),
  fields           jsonb not null default '[]'::jsonb,
  left_for_you     jsonb not null default '[]'::jsonb,
  resume_id        uuid,
  material_ids     uuid[] not null default '{}',
  screenshot_path  text,
  captured_at      timestamptz not null default now(),
  created_at       timestamptz not null default now(),
  constraint application_submissions_id_user_key unique (id, user_id),
  constraint application_submissions_fields_size check (jsonb_typeof(fields) = 'array' and pg_column_size(fields) <= 500000),
  constraint application_submissions_left_size check (jsonb_typeof(left_for_you) = 'array' and pg_column_size(left_for_you) <= 100000),
  constraint application_submissions_screenshot_in_own_folder check (screenshot_path is null or screenshot_path like user_id::text || '/%'),
  constraint application_submissions_application_owner_fk foreign key (application_id, user_id)
    references public.applications (id, user_id) on delete cascade,
  constraint application_submissions_resume_owner_fk foreign key (resume_id, user_id)
    references public.resumes (id, user_id) on delete set null (resume_id)
);

comment on table public.application_submissions is 'What the local prefill filled in a form, captured when you submitted it yourself. JobFlow never submits.';
comment on column public.application_submissions.fields is '[{label, name, type, value, source}] as the form held them at capture time. Passwords are never captured.';

create index application_submissions_application_idx on public.application_submissions (application_id, captured_at desc);
create index application_submissions_resume_idx on public.application_submissions (resume_id) where resume_id is not null;

-- ---------------------------------------------------------------------------
-- 5E: outreach gains a recipient, Gmail bookkeeping and a grounding check
-- ---------------------------------------------------------------------------

alter table public.outreach add constraint outreach_id_user_key unique (id, user_id);

alter table public.outreach
  add column to_email                text check (to_email is null or (char_length(to_email) <= 320 and to_email like '%_@_%')),
  add column gmail_thread_id         text check (gmail_thread_id is null or gmail_thread_id ~ '^[A-Za-z0-9_-]{1,100}$'),
  add column draft_requested_at      timestamptz,
  add column gmail_draft_created_at  timestamptz,
  add column grounding               jsonb;

comment on column public.outreach.draft_requested_at is 'You pressed "Create Gmail draft". The Apps Script creates it on its next run; it never sends.';
comment on column public.outreach.gmail_thread_id is 'The Gmail thread of the draft (or of the email it replies to).';

alter table public.outreach
  add constraint outreach_draft_needs_approval check (draft_requested_at is null or status <> 'draft'),
  add constraint outreach_draft_is_email check (draft_requested_at is null or channel = 'email');

create index outreach_draft_queue_idx on public.outreach (user_id, draft_requested_at) where draft_requested_at is not null;

-- Approval follows the text here too.
create or replace function public.outreach_reset_approval()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.status = 'approved' and new.status = 'approved'
     and (new.body is distinct from old.body or new.subject is distinct from old.subject or new.to_email is distinct from old.to_email) then
    new.status = 'draft';
    new.approved_at = null;
    new.draft_requested_at = null;
  end if;
  return new;
end;
$$;
revoke execute on function public.outreach_reset_approval() from public, anon, authenticated;

create trigger outreach_reset_approval before update on public.outreach
  for each row execute function public.outreach_reset_approval();

-- ---------------------------------------------------------------------------
-- 5D: emails matched to applications and outreach
-- ---------------------------------------------------------------------------

create table public.mail_messages (
  id                    uuid primary key default gen_random_uuid(),
  user_id               uuid not null references auth.users (id) on delete cascade,
  gmail_message_id      text not null check (gmail_message_id ~ '^[A-Za-z0-9_-]{1,100}$'),
  gmail_thread_id       text not null check (gmail_thread_id ~ '^[A-Za-z0-9_-]{1,100}$'),
  from_email            text not null check (char_length(from_email) between 3 and 320),
  from_name             text check (from_name is null or char_length(from_name) <= 200),
  subject               text not null default '' check (char_length(subject) <= 1000),
  snippet               text not null default '' check (char_length(snippet) <= 1000),
  received_at           timestamptz not null,
  kind                  text not null check (kind in ('received','rejection','interview','assessment','offer','reply','other')),
  application_id        uuid,
  outreach_id           uuid,
  contact_id            uuid,
  match                 jsonb not null default '{}'::jsonb,
  suggested_status_key  text check (suggested_status_key is null or suggested_status_key in ('applied','assessment','interview','offer','rejected')),
  suggestion_state      text not null default 'none' check (suggestion_state in ('none','pending','accepted','dismissed')),
  decided_at            timestamptz,
  created_at            timestamptz not null default now(),
  constraint mail_messages_id_user_key unique (id, user_id),
  constraint mail_messages_gmail_unique unique (user_id, gmail_message_id),
  constraint mail_messages_suggestion_shape check ((suggested_status_key is null) = (suggestion_state = 'none')),
  constraint mail_messages_decided_stamped check ((suggestion_state in ('accepted','dismissed')) = (decided_at is not null)),
  constraint mail_messages_match_size check (jsonb_typeof(match) = 'object' and pg_column_size(match) <= 20000),
  constraint mail_messages_application_owner_fk foreign key (application_id, user_id)
    references public.applications (id, user_id) on delete set null (application_id),
  constraint mail_messages_outreach_owner_fk foreign key (outreach_id, user_id)
    references public.outreach (id, user_id) on delete set null (outreach_id),
  constraint mail_messages_contact_owner_fk foreign key (contact_id, user_id)
    references public.contacts (id, user_id) on delete set null (contact_id)
);

comment on table public.mail_messages is 'Emails from known senders, matched to an application or outreach. Only a snippet is kept, never the full email.';
comment on column public.mail_messages.match is 'How the email was matched and read: {by, reasons, candidates, contact}.';

create index mail_messages_user_received_idx on public.mail_messages (user_id, received_at desc);
create index mail_messages_pending_idx on public.mail_messages (user_id) where suggestion_state = 'pending';
create index mail_messages_application_idx on public.mail_messages (application_id, received_at desc) where application_id is not null;
create index mail_messages_thread_idx on public.mail_messages (user_id, gmail_thread_id);
create index mail_messages_outreach_idx on public.mail_messages (outreach_id) where outreach_id is not null;
create index mail_messages_contact_idx on public.mail_messages (contact_id) where contact_id is not null;

-- ---------------------------------------------------------------------------
-- Activity log: the new kinds of record
-- ---------------------------------------------------------------------------

alter table public.activity_log drop constraint activity_log_entity_type_check;
alter table public.activity_log add constraint activity_log_entity_type_check
  check (entity_type in ('job','application','company','contact','outreach','reminder','profile','source','experience','resume','material','submission','mail'));

-- ---------------------------------------------------------------------------
-- Row Level Security: owner-only, like every other table.
-- ---------------------------------------------------------------------------

alter table public.application_submissions enable row level security;
alter table public.mail_messages           enable row level security;

do $$
declare
  t text;
begin
  foreach t in array array['application_submissions','mail_messages']
  loop
    execute format('create policy "%1$s: owner selects" on public.%1$I for select to authenticated using (user_id = (select auth.uid()))', t);
    execute format('create policy "%1$s: owner inserts" on public.%1$I for insert to authenticated with check (user_id = (select auth.uid()))', t);
    execute format('create policy "%1$s: owner updates" on public.%1$I for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()))', t);
    execute format('create policy "%1$s: owner deletes" on public.%1$I for delete to authenticated using (user_id = (select auth.uid()))', t);
  end loop;
end
$$;

-- ---------------------------------------------------------------------------
-- Storage: a private bucket for submission screenshots, own folder only.
-- No update policy: a snapshot is never replaced.
-- ---------------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('submissions', 'submissions', false, 10485760, array['image/png'])
on conflict (id) do nothing;

create policy "submissions: owner reads" on storage.objects for select to authenticated
  using (bucket_id = 'submissions' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "submissions: owner uploads" on storage.objects for insert to authenticated
  with check (bucket_id = 'submissions' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "submissions: owner deletes" on storage.objects for delete to authenticated
  using (bucket_id = 'submissions' and (storage.foldername(name))[1] = (select auth.uid())::text);
