-- Advisor fixes after the initial schema.

-- handle_new_user() runs only as the auth.users trigger. It must not be
-- callable through the REST API (/rest/v1/rpc/handle_new_user).
revoke execute on function public.handle_new_user() from public, anon, authenticated;

-- Cover every foreign key with an index.
create index applications_company_idx            on public.applications (company_id);
create index follow_up_reminders_application_idx on public.follow_up_reminders (application_id);
create index follow_up_reminders_outreach_idx    on public.follow_up_reminders (outreach_id);
create index job_sightings_source_run_idx        on public.job_sightings (source_run_id);
create index outreach_company_idx                on public.outreach (company_id);
create index outreach_contact_idx                on public.outreach (contact_id);
create index source_runs_source_config_idx       on public.source_runs (source_config_id);
