-- Phase 5A-3: the experience library, résumés and application materials.
--
--   * experience_entries is the only source of facts about you. Résumés and
--     drafts quote it; nothing is generated from anywhere else.
--   * resumes: base résumés (yours, optionally with the PDF you send) and
--     tailored ones (a selection from a base for one application). The PDF
--     lives in the private "resumes" bucket under <user id>/.
--   * application_materials: cover letters and answers to application
--     questions, per application, plus a reusable answer library
--     (application_id NULL). Each is a draft until you approve it.
--   * applications.resume_id: the résumé you used or plan to use.
--
-- "Approved" always means the exact text that was approved: editing an
-- approved résumé or material puts it back to draft (trigger below), so no
-- code path can change approved text and keep the approval.
--
-- Additive only. Deletes nothing and changes no existing row (existing
-- applications get resume_id NULL; their resume_version and cover_letter
-- text stay as they are). The only change to an existing object is the
-- activity_log entity_type CHECK, which gains three values.

-- ---------------------------------------------------------------------------
-- Experience library
-- ---------------------------------------------------------------------------

create table public.experience_entries (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references auth.users (id) on delete cascade,
  kind          text not null check (kind in ('role','project','education','certification','award','other')),
  title         text not null check (length(trim(title)) between 1 and 200),
  organization  text check (organization is null or length(organization) <= 200),
  location      text check (location is null or length(location) <= 200),
  start_date    date,
  end_date      date,
  is_current    boolean not null default false,
  summary       text check (summary is null or length(summary) <= 2000),
  highlights    text[] not null default '{}',
  technologies  text[] not null default '{}',
  url           text check (url is null or length(url) <= 500),
  position      integer not null default 0,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  constraint experience_entries_id_user_key unique (id, user_id),
  constraint experience_entries_dates check (end_date is null or start_date is null or end_date >= start_date),
  constraint experience_entries_current_has_no_end check (not is_current or end_date is null),
  constraint experience_entries_highlights_size check (cardinality(highlights) <= 30 and length(array_to_string(highlights, '')) <= 15000),
  constraint experience_entries_technologies_size check (cardinality(technologies) <= 60)
);

comment on table public.experience_entries is 'The only source of facts about the user. Résumés and drafts quote it.';

create index experience_entries_user_idx on public.experience_entries (user_id, kind, position);
create trigger experience_entries_updated_at before update on public.experience_entries
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Résumés
-- ---------------------------------------------------------------------------

create table public.resumes (
  id                uuid primary key default gen_random_uuid(),
  user_id           uuid not null references auth.users (id) on delete cascade,
  kind              text not null check (kind in ('base','tailored')),
  name              text not null check (length(trim(name)) between 1 and 120),
  base_resume_id    uuid,
  application_id    uuid,
  content           jsonb not null default '{}'::jsonb,
  file_path         text,
  file_name         text check (file_name is null or length(file_name) <= 255),
  file_size         integer check (file_size is null or file_size between 1 and 4194304),
  file_uploaded_at  timestamptz,
  status            text not null default 'draft' check (status in ('draft','approved')),
  approved_at       timestamptz,
  grounding         jsonb,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  constraint resumes_id_user_key unique (id, user_id),
  constraint resumes_base_has_no_source check (kind = 'tailored' or (base_resume_id is null and application_id is null)),
  constraint resumes_approved_stamped check ((status = 'approved') = (approved_at is not null)),
  constraint resumes_file_in_own_folder check (file_path is null or file_path like user_id::text || '/%'),
  constraint resumes_file_complete check ((file_path is null) = (file_name is null) and (file_path is null) = (file_size is null)),
  constraint resumes_base_owner_fk foreign key (base_resume_id, user_id)
    references public.resumes (id, user_id) on delete set null (base_resume_id),
  constraint resumes_application_owner_fk foreign key (application_id, user_id)
    references public.applications (id, user_id) on delete set null (application_id)
);

comment on column public.resumes.content is 'Selection from the experience library: headline, summary, entries (id + chosen highlights, quoted), technologies.';
comment on column public.resumes.file_path is 'Object path in the private "resumes" bucket, always under <user_id>/.';

create index resumes_user_idx on public.resumes (user_id, kind, updated_at desc);
create index resumes_application_idx on public.resumes (application_id) where application_id is not null;
create index resumes_base_idx on public.resumes (base_resume_id) where base_resume_id is not null;
create trigger resumes_updated_at before update on public.resumes
  for each row execute function public.set_updated_at();

alter table public.applications add column resume_id uuid;
comment on column public.applications.resume_id is 'The résumé used (or to be used) for this application.';
alter table public.applications
  add constraint applications_resume_owner_fk foreign key (resume_id, user_id)
    references public.resumes (id, user_id) on delete set null (resume_id);
create index applications_resume_idx on public.applications (resume_id) where resume_id is not null;

-- ---------------------------------------------------------------------------
-- Application materials: cover letters, answers, the answer library
-- ---------------------------------------------------------------------------

create table public.application_materials (
  id                 uuid primary key default gen_random_uuid(),
  user_id            uuid not null references auth.users (id) on delete cascade,
  application_id     uuid,
  kind               text not null check (kind in ('cover_letter','answer')),
  question           text check (question is null or length(question) <= 1000),
  body               text not null default '' check (length(body) <= 20000),
  status             text not null default 'draft' check (status in ('draft','approved')),
  approved_at        timestamptz,
  origin             text not null default 'manual' check (origin in ('manual','template','library')),
  template_key       text check (template_key is null or length(template_key) <= 60),
  library_answer_id  uuid,
  grounding          jsonb,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  constraint application_materials_id_user_key unique (id, user_id),
  constraint application_materials_question_only_for_answers check (kind = 'answer' or question is null),
  constraint application_materials_answer_has_question check (kind <> 'answer' or length(trim(coalesce(question, ''))) > 0),
  constraint application_materials_library_is_answers check (application_id is not null or kind = 'answer'),
  constraint application_materials_approved_stamped check ((status = 'approved') = (approved_at is not null)),
  constraint application_materials_application_owner_fk foreign key (application_id, user_id)
    references public.applications (id, user_id) on delete cascade,
  constraint application_materials_library_owner_fk foreign key (library_answer_id, user_id)
    references public.application_materials (id, user_id) on delete set null (library_answer_id)
);

comment on column public.application_materials.application_id is 'NULL for answers in the reusable answer library.';
comment on column public.application_materials.library_answer_id is 'The library answer this one was copied from, if any.';

create index application_materials_application_idx on public.application_materials (application_id, kind, created_at) where application_id is not null;
create index application_materials_library_idx on public.application_materials (user_id, updated_at desc) where application_id is null;
create index application_materials_library_source_idx on public.application_materials (library_answer_id) where library_answer_id is not null;
create trigger application_materials_updated_at before update on public.application_materials
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Approval follows the text: editing approved content makes it a draft again.
-- An update may approve and edit together only when it sets the approval
-- itself (status changes from draft to approved in the same statement).
-- ---------------------------------------------------------------------------

create or replace function public.material_reset_approval()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.status = 'approved' and new.status = 'approved'
     and (new.body is distinct from old.body or new.question is distinct from old.question) then
    new.status = 'draft';
    new.approved_at = null;
  end if;
  return new;
end;
$$;
revoke execute on function public.material_reset_approval() from public, anon, authenticated;

create or replace function public.resume_reset_approval()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.status = 'approved' and new.status = 'approved'
     and (new.content is distinct from old.content or new.file_path is distinct from old.file_path
          or new.file_size is distinct from old.file_size or new.name is distinct from old.name) then
    new.status = 'draft';
    new.approved_at = null;
  end if;
  return new;
end;
$$;
revoke execute on function public.resume_reset_approval() from public, anon, authenticated;

create trigger application_materials_reset_approval before update on public.application_materials
  for each row execute function public.material_reset_approval();
create trigger resumes_reset_approval before update on public.resumes
  for each row execute function public.resume_reset_approval();

-- ---------------------------------------------------------------------------
-- Activity log: the new kinds of record
-- ---------------------------------------------------------------------------

alter table public.activity_log drop constraint activity_log_entity_type_check;
alter table public.activity_log add constraint activity_log_entity_type_check
  check (entity_type in ('job','application','company','contact','outreach','reminder','profile','source','experience','resume','material'));

-- ---------------------------------------------------------------------------
-- Row Level Security: owner-only, like every other table.
-- ---------------------------------------------------------------------------

alter table public.experience_entries     enable row level security;
alter table public.resumes                enable row level security;
alter table public.application_materials  enable row level security;

do $$
declare
  t text;
begin
  foreach t in array array['experience_entries','resumes','application_materials']
  loop
    execute format('create policy "%1$s: owner selects" on public.%1$I for select to authenticated using (user_id = (select auth.uid()))', t);
    execute format('create policy "%1$s: owner inserts" on public.%1$I for insert to authenticated with check (user_id = (select auth.uid()))', t);
    execute format('create policy "%1$s: owner updates" on public.%1$I for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()))', t);
    execute format('create policy "%1$s: owner deletes" on public.%1$I for delete to authenticated using (user_id = (select auth.uid()))', t);
  end loop;
end
$$;

-- ---------------------------------------------------------------------------
-- Storage: a private bucket for résumé PDFs. Each user reads and writes only
-- their own folder (<user id>/...). No public URLs; the app hands out
-- short-lived signed links.
-- ---------------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('resumes', 'resumes', false, 4194304, array['application/pdf'])
on conflict (id) do nothing;

create policy "resumes: owner reads" on storage.objects for select to authenticated
  using (bucket_id = 'resumes' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "resumes: owner uploads" on storage.objects for insert to authenticated
  with check (bucket_id = 'resumes' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "resumes: owner replaces" on storage.objects for update to authenticated
  using (bucket_id = 'resumes' and (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (bucket_id = 'resumes' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "resumes: owner deletes" on storage.objects for delete to authenticated
  using (bucket_id = 'resumes' and (storage.foldername(name))[1] = (select auth.uid())::text);
