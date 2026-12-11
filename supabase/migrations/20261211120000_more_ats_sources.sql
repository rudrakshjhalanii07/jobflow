-- Broader board coverage (DEVELOPMENT.md, "Broader board coverage"):
-- jobs.source and source_configs.source_type accept three more public ATS
-- sources: 'workable' (built), 'recruitee' and 'personio' (next, through
-- their public XML feeds). One migration for the three, so the live schema
-- changes once.
--
-- Data safety: widens two CHECK constraints and updates one column comment.
-- Every value allowed before is still allowed, in the same order. No row is
-- read, changed or deleted; no table, column, index, trigger, function,
-- cron job or RLS policy changes. Transactional: applies completely or not
-- at all. Undo: the same two constraints with the old lists (refused while a
-- row uses a new value).

alter table public.jobs drop constraint jobs_source_check;
alter table public.jobs add constraint jobs_source_check check (source in (
  'manual','manual_url','linkedin_email','linkedin_url',
  'greenhouse','lever','ashby','remotive','arbeitnow',
  'career_page','hn','other',
  'workable','recruitee','personio'));

alter table public.source_configs drop constraint source_configs_source_type_check;
alter table public.source_configs add constraint source_configs_source_type_check check (source_type in (
  'greenhouse','lever','ashby','remotive','arbeitnow','gmail_linkedin_alerts','career_page','hn',
  'workable','recruitee','personio'));

comment on column public.source_configs.board_key is 'greenhouse:<board>, lever[:eu]:<site>, ashby:<org>, workable:<account>, recruitee:<company>, personio:<company>, hn:whoishiring. One row per board per user.';
