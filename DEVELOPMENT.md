# JobFlow: development notes

Architecture, decisions and progress for JobFlow, a private, single-user job
search CRM. Read this before changing anything structural.

## Principles

- **Automate discovery and organisation; never act on the user's behalf.**
  Nothing creates an application, sends an email or sends a LinkedIn message
  without an explicit click.
- **Rule-based matching, no paid AI.** Matching is deterministic TypeScript
  (regex + keyword dictionary + configurable thresholds). See "Why no AI" below.
- **Next.js owns business logic, Supabase owns data, schedulers only
  trigger.** Collection runs in Next.js behind two authenticated endpoints:
  `POST /api/collect` (fetch the configured job boards) and
  `POST /api/ingest` (accept jobs someone else fetched). `pg_cron`, the Gmail
  script or n8n only call them, so any of them can be swapped or switched off.
- **Real data only.** No mock jobs, no placeholder metrics. Unbuilt modules say
  so plainly (`components/planned-module.tsx`).

## Stack

| Layer | Choice | Notes |
| --- | --- | --- |
| App | Next.js 16.4 (App Router), React 19, TypeScript strict | Cache Components + Partial Prefetching on (scaffold default; mandatory in the next major) |
| UI | Tailwind 4, shadcn/ui (Base UI flavour), Lucide | Base UI uses `render={<Link/>}` instead of `asChild` |
| Data | Supabase Postgres + Auth, RLS on every table | Your own Supabase project (the free tier is enough) |
| Validation | Zod 4 | Every Server Action and the ingestion contract |
| Tests | Vitest, Playwright | Unit: matching, dedup, inference, list state, application rules. Browser: real Chrome against the live project as two test users |
| Scheduling | Supabase `pg_cron` + `pg_net`; Google Apps Script for Gmail alerts | Milestone 3. n8n optional later; see "Scheduler" |
| Package manager | pnpm 10 | |

## Layout

```
app/
  (auth)/            login, signup, auth actions (allowlisted sign-up)
  auth/              /auth/callback (email confirm, PKCE), /auth/signout
  onboarding/        two-step profile + stack setup
  (app)/             signed-in shell (sidebar) and every module page
    jobs/            discover list + table, /new manual entry, /[id] detail, actions.ts
    applications/    board + table, /[id] detail, actions.ts (all application and status writes)
    settings/        profile, stack, thresholds, pipeline, actions.ts
  api/ingest/        POST: authenticated batch ingestion (jobs fetched elsewhere)
  api/collect/       POST: authenticated; fetch every enabled source_config and ingest (pg_cron calls it)
proxy.ts             session refresh + optimistic redirect (Next 16 "proxy" = old middleware)
lib/
  auth.ts            Data Access Layer: getSession / requireUser / requireOnboardedUser
  domain.ts          enums shared with the DB CHECK constraints
  matching/          dictionary.ts, extract.ts, classify.ts (pure) + service.ts (DB)
  ingestion/         schema.ts (normalized job contract), normalize.ts, infer.ts, webhook.ts (pure)
                     + ingest.ts (one job) and run.ts (a batch as a source run) (DB)
  collectors/        SourceAdapter interface (types.ts), greenhouse.ts, lever.ts, http.ts (pure, fetch injected)
                     + collect.ts (runs every enabled source_config as a source run) (DB)
  jobs/filters.ts    job list URL state: filters, sort, view, paging (pure, tested)
  jobs/queries.ts    list/detail/overview queries
  applications/      schema.ts (list state, validation, status rules; pure, tested) + queries.ts
  list-params.ts     shared paging, URL building, search sanitising (pure, tested)
  clock.ts           requestTime(): the current time for a server render
  supabase/          server client, proxy client, admin.ts (secret key; ingestion only), database.types.ts
components/          shell, jobs, applications, list (paging, sort, view switch), settings, shadcn ui/
e2e/                 Playwright specs, global-setup.ts (resets the test users' data), env.ts, helpers.ts
supabase/migrations/ SQL migrations (source of truth for the schema)
```

## Key decisions

### Scheduler: `pg_cron`, not n8n (M3)

Collection has to run around the clock, including when the laptop is shut.
A local n8n (Docker or `npx n8n`) only runs while the machine is awake, and
a hosted one costs money and upkeep. Vercel Cron on the Hobby plan runs at
most once a day, which is too slow: applying in the first day or two after a
posting goes up matters.

So: Supabase `pg_cron` calls the deployed app's `POST /api/collect` through
`pg_net` every two hours (free, any schedule, already in the stack), and a
Google Apps Script timer forwards LinkedIn alert emails to `POST /api/ingest`,
since a database can't read a mailbox. All logic stays in Next.js, so
switching to n8n or Vercel Cron later changes only who calls the endpoints.

The cron job (`jobflow-collect`, at :17 past every second hour) runs
`private.request_collection()`, which reads the app URL and the bearer
secret from Supabase Vault (`jobflow_collect_url`, `jobflow_ingest_secret`),
so the migration holds nothing deployment-specific. Without both secrets the
job fails with a message saying so (`cron.job_run_details`) and sends nothing.

### Collectors (M3)

- **One interface.** A `SourceAdapter` (`lib/collectors/types.ts`) validates
  its `source_configs.config` and fetches and maps one board to normalized
  jobs. It never touches the database and takes `fetch` as a parameter, so
  it is tested with a fake. Adding a source is one file plus a line in
  `lib/collectors/index.ts`.
- **Greenhouse**: `boards-api.greenhouse.io/v1/boards/{board}/jobs?content=true`,
  config `{ "board": "vercel", "companyName"?: "..." }`. Content arrives
  HTML-escaped once and is unescaped before `htmlToText`. No employment type
  or pay in the API; those are inferred from the text when possible.
- **Lever**: `api.lever.co/v0/postings/{site}?mode=json` (or `api.eu.lever.co`
  with `"region": "eu"`), config `{ "site": "palantir", "companyName": "Palantir" }`;
  Lever doesn't return the company name, so it is required. Description,
  titled lists ("Nice to have", …) and the closing text are joined into one
  document. Workplace, commitment and pay map directly; pay with a bi-weekly
  or weekly interval is left off rather than converted.
- **Runs.** `POST /api/collect` answers 202 at once and collects in `after()`
  (`maxDuration` 300 s; no new work after 240 s). Each enabled config with a
  collector is one `source_runs` row (`trigger` schedule or manual), least
  recently run first; one failing board never stops the others, and its
  error (e.g. "board not found") is stored on the run and in
  `source_configs.last_status`. `{"wait": true}` returns the results instead,
  `{"sourceConfigId": "..."}` runs one source.
- **Cheap reruns.** Postings already stored from the same source (by
  `external_id`) are only marked seen (`last_seen_at`, in bulk); only new ones
  go through `ingestJob` (four at a time). A rerun of a 300-posting board is
  a few seconds. New postings left over at the time limit are picked up next run.
- **Closing** (`lib/collectors/closing.ts`). A board job missing from two
  consecutive complete runs gets `jobs.closed_at` and a `job.closed` activity
  entry; if it shows up again it is reopened (`job.reopened`). A job
  belongs to a board through the metadata key its mapper writes
  (`source_metadata.board` / `site` / `org`). No extra state: a complete run
  stamps `last_seen_at` on every posting on the board, so "missing twice" is
  `last_seen_at` older than the start of the board's previous successful or
  partial run (minus 10 minutes for clock skew). A run counts as complete
  only if the board was fetched and every stored posting was marked seen; a
  failed fetch or lookup closes nothing. Closed jobs leave Discover's Matches
  and Review tabs and the Overview counts; Everything, Shortlisted and the
  job page show them with a "Closed" mark. The run's `updated_count` is
  closed + reopened. HN jobs are never closed (a monthly thread, not a list
  of open postings), and dormant boards aren't collected, so their jobs
  stay as they are.
- **HN apply-link check** (`lib/discovery/link-check.ts`, `pnpm check-links`,
  dry run by default, `--write` to apply). HN jobs can't be closed by board
  closing, so each is checked on two signals: the HN post through the
  official HN API (deleted, or edited to say "[FILLED]", "no longer hiring",
  ...), and an apply link to one ATS posting through that ATS's API
  (Greenhouse and Lever per posting, Ashby by reading the board). Either one
  closes the job, with a `job.closed` activity entry. A careers page or
  company site answering 404/410 only flags the link (a moved page says
  nothing about the role); a check that can't be made (network, robots.txt,
  5xx) changes nothing. The verdict is kept in `source_metadata.link_check`,
  and the job page shows it. A job the check closed is reopened if the
  evidence goes away; jobs closed any other way are never reopened by it.
- **Raw payload** is kept without the description fields (stored separately).
  `description_html` from boards is stored, never rendered as HTML.

### Ingest endpoint (M3)

`POST /api/ingest` with `Authorization: Bearer $INGEST_WEBHOOK_SECRET` and
`{ trigger, sourceType, idempotencyKey?, jobs: [...] }` (up to 100 jobs in the
normalized shape of `lib/ingestion/schema.ts`). Each call is one row in
`source_runs`; a repeat `idempotencyKey` returns the first run's result
without reprocessing. Bad jobs are reported per index and don't fail the
batch, which answers 200 so callers don't retry saved work.

It writes with the Supabase secret key (`lib/supabase/admin.ts`), which
bypasses RLS, for `JOBFLOW_OWNER_USER_ID` only; every ingestion query is
scoped by that user id. The secret is compared in constant time. Missing
configuration answers 503 rather than running half-set-up.

### Why no AI (and where it could help later)

Rule-based matching covers the actual question, "does this posting use my
stack?", well, and it is free, fast, explainable (each job lists the reasons
for its category) and testable. Paid AI would add cost and non-determinism to
the core loop for little gain.

Places where a model could genuinely help later, all optional:

1. Pulling structured fields (salary, years, visa) from messy prose where the
   regexes in `lib/ingestion/infer.ts` miss.
2. Drafting personalised outreach from templates (milestone 4 uses plain
   placeholders).
3. Semantic similarity for postings that describe a stack without naming it.

The seam is `Matcher` in `lib/matching/service.ts`: an alternative or
additional scorer can be added behind the same interface without touching
ingestion or the UI.

### Matching engine

- `dictionary.ts`: about 75 technologies, each with aliases and guards:
  case-sensitive aliases (`Go`, `React`, `JS`), `notBefore`/`notAfter`
  (React vs React Native, JS in "Next JS"), `lineContext` (Go only near
  programming words), `requiresAny` (Express only when Node/JS is present).
  Custom boundaries make `C++`, `C#`, `.NET`, `Node.js` work and keep `SQL`
  from firing inside `PostgreSQL`.
- `extract.ts`: splits descriptions into sentences, tracks "Nice to have /
  Bonus / Preferred" sections and inline "is a plus", and records mentions,
  title hits and optional-only technologies.
- `classify.ts`: Highly relevant ≥ 2 core; Relevant ≥ 1 core or ≥ 2
  secondary; Review = partial overlap, a thin description, or a developer
  title with no named stack; else Irrelevant. Excluded technologies apply a
  configurable policy (default: one category down). Optional technologies count
  as matches (configurable) but never as "missing". All thresholds are stored
  per user in `profiles.match_settings`.
- `RULE_VERSION` is stored on every `job_matches` row; bump it when rules
  change so stale matches can be found and recomputed.
- Saving the stack or thresholds re-matches every job (`rematchAllJobs`).
- The user's manual override (`jobs.relevance_override`) always wins in the UI
  and in filters.

### Ingestion and dedup

Every source goes through `ingestJob()` (`lib/ingestion/ingest.ts`):
Zod-validate the normalized job → `prepareJob` (canonical URL, fingerprint,
inferred fields) → find existing → insert or touch → record sighting → match →
activity log.

Duplicates are caught at three layers, each backed by a unique index:

1. `(user_id, source, external_id)`: same listing, same source.
2. `(user_id, canonical_url)`: tracking parameters stripped. LinkedIn,
   Greenhouse, Lever and Ashby URLs are reduced to their job id, so a LinkedIn
   alert link and a pasted LinkedIn URL collide.
3. `(user_id, fingerprint)`: sha256 of normalised company (legal suffixes
   dropped) + title (Sr/Senior, Full-stack/Fullstack, parentheticals dropped) +
   location key (Bangalore = Bengaluru, any remote = remote).

A re-seen job gets `last_seen_at` bumped and a `job_sightings` row, so one job
can carry several origins. If it arrives with a description it lacked, it is
filled in and re-matched. Unique-violation races fall back to "duplicate".
Ingestion is safe to rerun.

### Eligibility and provenance (Phase 1 of docs/ARCHITECTURE.md)

Eligibility answers "could the owner actually take this job?", separately
from relevance. Same style as matching: deterministic rules, readable reasons,
a manual override, no AI and no paid service.

- `lib/eligibility/geo.ts`: about 85 countries with names, aliases, major
  cities and regions (EMEA, APAC, LATAM, EU, …), US states and Canadian
  provinces. Upper-case codes (`US`, `UK`, `EU`) are matched case-sensitively,
  so "join us" is never the US. Ambiguous names ("Georgia", "Cambridge") are
  left out on purpose: an unknown place gives "unclear", not a wrong country.
- `extract.ts`: structured fields first (Lever `country` and `workplaceType`,
  Greenhouse `offices`, from the stored `raw` payload), then the location
  field split into alternatives, then the posting text: "must be based in",
  "… only", "authorized to work in", citizenship, clearance, and sponsorship
  offered / refused (negated offers such as "cannot provide visa sponsorship"
  count as refusals).
- `classify.ts` (rules in docs/ARCHITECTURE.md): each location alternative
  gets a verdict and the best one wins; text requirements then cap it
  (citizenship always; location and authorization only for remote roles, since
  for on-site roles they describe the location itself). Output: eligible /
  likely / unclear / not eligible, with reasons, plus a route (remote /
  in_country / abroad). Remote with no stated scope is "unclear"; so is a
  remote job limited only by time zones. Rule version 2 adds international
  contractor arrangements (Deel, employer of record, "contractors worldwide";
  `extract.ts` skips negated and "outside the US" wording), relocation help as
  a route abroad, and treats a board's office list alone as unclear, never as
  not eligible.
- Profile fields: `residence_country`, `work_authorized_countries`,
  `needs_sponsorship_elsewhere`, `relocation`, `accepts_contractor` (default
  true) and `home_city` (only used in reasons). Until countries are set the
  classifier is off and nothing is hidden for its location. Unknown
  sponsorship is read as "needs sponsorship".
- Storage: `job_eligibility` (one row per job: verdict, reasons, signals,
  route, `ELIGIBILITY_RULE_VERSION`) and `jobs.eligibility` /
  `jobs.eligibility_route`; `jobs.eligibility_override`
  wins through the generated `jobs.effective_eligibility`. Classifying never
  touches relevance or the override. An identical result is not rewritten; a
  changed verdict is logged to `activity_log` (`job.eligibility_changed`, with
  the old value), so reruns keep history and never duplicate.
- When it runs: on ingestion (form, webhook, collector), when a re-seen job
  gains a description, when the owner saves "Where you can work" in Settings
  (re-checks every job), and from `pnpm backfill:eligibility`.

Provenance, so test data and real submissions are never told apart by
guesswork (such as a missing location):

- Jobs: `jobs.submitted_via` is set by the server on every insert:
  `app_form` (the add-job form), `ingest_webhook` (`/api/ingest`),
  `collector` (`/api/collect`). `IngestOptions.submittedVia` is required, so
  no caller can leave it out. Rows created before this column (and rows
  inserted directly, as some e2e tests do) stay NULL: unknown, not inferred.
- Accounts: `profiles.is_test_account` is set by the database from the auth
  email (`@example.test`, RFC 2606 reserved, the same rule `e2e/env.ts`
  enforces). A trigger fills it on insert and rejects changes from clients.
  RLS already keeps each account's jobs to itself, so test jobs never reach
  the owner's dashboard; the flag is what separates them in reports.

Discover's default view (`discoverGate` in `lib/jobs/filters.ts`, unit-tested):

- Automatically found jobs: highly relevant or relevant, and eligible or
  likely (or not checked yet, so a failed check never hides a job).
- Jobs the owner submitted through the form (`submitted_via = app_form`) are
  always shown, whatever their relevance or eligibility.
- Tabs: Matches (default), Review (`relevance=review`), Everything
  (`show=all`). A relevance or eligibility filter you pick replaces that part
  of the default. Shortlisted shows everything you starred, ungated. Overview
  counts use the same rule and say how many relevant jobs are hidden as not
  open or unclear.

### Applications pipeline (M2)

- **Created only on purpose.** Two explicit paths: `createApplication` (the
  form on a job's page) and `startApplications` (the Start buttons on
  Shortlisted). Collecting, matching or shortlisting never creates
  one; a browser test checks this. One application per job (unique `job_id`).
- **Statuses are data.** `application_statuses` holds each user's pipeline:
  eleven defaults since Phase 5A-1 (Interested, Preparing, Ready for review,
  Applied, Assessment, Outreach sent, Interview, Offer, Rejected, Withdrawn,
  Archived; `system_key` set) seeded by
  `handle_new_user()`, plus any custom ones. Defaults can be renamed, reordered
  and marked closed, never deleted (RLS). A status in use cannot be deleted
  (FK). `is_closed` splits "in progress" from "closed" on the board and in
  Overview. Positions are renumbered 10, 20, 30… on every reorder or insert.
- **History is enforced by the database.** Triggers on `applications` write
  `application.created` and every `application.status_changed` to
  `activity_log`, with the from/to labels copied in, so history survives
  renames and no code path can skip it. Detail edits (`application.updated`,
  with the changed field names) and date changes are logged by the actions.
- **Applied date is a calendar day**, stored as midnight UTC like a date
  input. Moving to Applied with no date fills in today in the profile's time
  zone; saves compare applied dates by day so an unchanged form never rewrites
  or logs it.
- **Interview and follow-up dates** are rows in `follow_up_reminders`
  (`interview`, `application_follow_up`), so M4 reminders build on the same
  data. A trigger keeps `applications.next_interview_at` / `next_follow_up_at`
  (earliest pending) current for sorting and the board.
- **Two foreign keys from applications to jobs** (`job_id` and the ownership
  key `(job_id, user_id)`). PostgREST cannot guess between them, so every embed
  names one: `jobs!applications_job_id_fkey(...)`. Same for reminders:
  `follow_up_reminders!follow_up_reminders_application_id_fkey`.

### Lists: filters, sorting, views, pagination (M2)

- All list state lives in the URL and is parsed by one pure function per list
  (`parseJobListState`, `parseApplicationListState`). The list and table views
  of jobs, and the board and table of applications, call the same query with
  the same state, so they always show the same rows. Changing any filter or
  the sort resets to page 1; switching view keeps the page.
- Server-side pagination: `range()` + exact count, page sizes 10/25/50/100,
  `id` as the final sort key so rows never repeat between pages. A page past
  the end (PostgREST `PGRST103`) re-counts and offers the last page instead of
  an empty list.
- Job filters: search, relevance (uses the generated `effective_relevance`,
  override wins), triage status, workplace, employment type, experience (your
  years must fall in the job's range; open ends count), minimum pay (top of the
  posted range must reach it; jobs without pay are excluded; optional currency;
  the period is not converted), technologies (up to five, job must mention all;
  one aliased inner join per technology), date posted (published date, else
  date added), company (from the company directory) and source.
- The board shows the current page only, grouped by status; a note says so
  when there is more than one page. Drag and drop uses native HTML5 events;
  each card also has a "Move to" select for keyboard and touch.

### Auth and security

- Supabase Auth, email + password. Sign-up is allowed only for
  `JOBFLOW_ALLOWED_EMAILS`. After creating your account, also turn off sign-ups
  in Supabase (Authentication → Sign In / Providers) for defence in depth.
- `proxy.ts` refreshes the session and redirects signed-out visitors. This is
  optimistic only: every page and Server Action re-verifies through
  `lib/auth.ts` (`getClaims()`, JWT-verified), and RLS enforces ownership in
  the database regardless.
- RLS: every table has owner-only select/insert/update/delete policies;
  `activity_log` is append-only. `handle_new_user()` (the profile trigger) is
  not executable through the API.
- Only the publishable key reaches the browser. Server-only secrets (from M3)
  must never get a `NEXT_PUBLIC_` prefix.

### Cache Components

With `cacheComponents: true`, reading cookies outside `<Suspense>` is a build
error. So the shell (sidebar, headers) is static and prerendered, and every
session-dependent part renders inside a `<Suspense>` boundary. The sidebar's
`usePathname()` sits behind Suspense too, because the pathname is runtime data
on dynamic routes like `/jobs/[id]`. Server Actions call `refresh()` after
mutations; nothing uses `use cache` yet.

`createClient()` calls `await connection()` first. With Partial Prefetching,
cookie-backed content is resolved into the prefetched App Shell, and the
Supabase auth client compares token expiry with `Date.now()`, which Next
reports as "unstable value `Date.now()` while prerendering" on every route.
Session-dependent UI is per-request anyway, so it now renders at request time
and the warning is gone. Server components get the time from `requestTime()`
(`lib/clock.ts`) rather than calling `Date.now()` during render.

Next keeps recently visited routes mounted but hidden (React Activity). Browser
tests therefore use role queries (which skip hidden elements) or narrow
`getByLabel`/`getByText` with `.filter({ visible: true })`.

`notFound()` inside a Suspense boundary runs after the shell has streamed, so
the response status stays 200; the not-found UI renders and no data leaks
(covered by the isolation test).

### Fonts

Geist, Geist Mono and Newsreader are self-hosted (`app/fonts`, Latin, variable)
via `next/font/local`, so builds never depend on reaching Google Fonts.

## Database

Migrations live in `supabase/migrations/`. Filenames match the versions
recorded in the remote `supabase_migrations.schema_migrations` table.

| Table | Purpose |
| --- | --- |
| profiles | One per user: professional profile, preferences, `match_settings`, `onboarded_at` |
| profile_technologies | User stack: slug + category (core/secondary/learning/excluded), custom label/aliases |
| companies | Per-user company directory (unique by normalised name) |
| jobs | One row per distinct opportunity; source metadata and raw payload preserved |
| job_sightings | Every time a job is seen, from any source |
| job_technologies | Technologies detected in a job (mentions, in title, optional) |
| job_matches | Match outcome (replaces AI "job_scores") |
| job_eligibility | Eligibility verdict per job: reasons, signals, rule version (Phase 1) |
| application_statuses | Per-user pipeline stages: 8 defaults (`system_key`) + custom; label, position, `is_closed` (M2) |
| applications | Created only by explicit action; one per job; `status_id` → own status; derived `next_interview_at` / `next_follow_up_at` |
| follow_up_reminders | Application interview and follow-up dates (M2); general reminders in M4 |
| contacts, outreach | Milestone 4 |
| interview_prep | One prep sheet per application: your research, questions to ask, notes (5F) |
| offers | One offer per application, in its own currency: base and period, bonus, signing, equity, terms, status (5F) |
| experience_entries | The only source of facts about you: roles, projects, education…, with highlights and technologies (5A-3) |
| resumes | Base and tailored résumés: a quoted selection from the library, optional PDF in the private `resumes` bucket, draft/approved (5A-3) |
| application_materials | Cover letters and answers per application, plus the answer library (`application_id` NULL); draft/approved (5A-3) |
| activity_log | Append-only history |
| source_configs, source_runs | Milestone 3 collection config and run logs (with idempotency keys) |

Schema changes in `20261209140000_applications_pipeline.sql` (M2):

- New `application_statuses` (+ RLS: owner select/insert/update; insert only
  without `system_key`; delete only custom ones), `seed_application_statuses()`
  (security definer, not callable through the API), `handle_new_user()` now
  seeds statuses; existing users were backfilled.
- `applications.status` (CHECK list) and `custom_status` replaced by
  `status_id`. Backfill: discovered/shortlisted → Preparing, other values →
  the default of the same key, non-empty `custom_status` → a custom status that
  wins. `interview_at` renamed to `next_interview_at` (now derived).
- Triggers: `applications_status_stamp`, `applications_log_insert`,
  `applications_log_status`, `follow_up_reminders_sync_application`,
  `application_statuses_guard` (system_key immutable).
- Ownership: composite FKs `applications (job_id, user_id) → jobs`,
  `applications (status_id, user_id) → application_statuses` (NO ACTION, not
  RESTRICT, so deleting a user still cascades), `follow_up_reminders
  (application_id, user_id) → applications`. Length checks on text fields.
- `jobs.effective_relevance` and `jobs.relevance_rank` (generated, stored);
  new indexes for status, dates, employment type and company.
- Verified before applying: replayed on a disposable Postgres (PGlite) whose
  schema fingerprint matched the live project, with populated data covering
  every old status value; 57 checks (mapping, atomicity on failure, RLS and
  cross-user isolation, cascades, triggers). Applied with `supabase db push`.

Schema changes in `20261209230000_eligibility.sql` (Phase 1, applied
2026-12-09 after a verified local backup and the owner's confirmation):

- Adds `profiles.residence_country`, `work_authorized_countries`,
  `needs_sponsorship_elsewhere`, `relocation`, `is_test_account` (+ the
  `profiles_test_account_flag` trigger); `jobs.submitted_via`,
  `eligibility`, `eligibility_override`, generated `effective_eligibility`
  (+ index); new table `job_eligibility` with owner-only RLS and a composite
  FK `(job_id, user_id) → jobs`.
- Deletes nothing. The only existing rows it changes are `@example.test`
  profiles (`is_test_account = true`, so `updated_at` moves). Existing jobs
  keep every value; their provenance and eligibility start NULL.
- Verified on a disposable Postgres (PGlite) whose column and policy
  fingerprints matched the live project (209 columns, 56 policies), seeded
  with owner and test data: 26 checks, including unchanged contents of jobs,
  applications, statuses, reminders, activity, matches and companies; every
  existing policy unchanged and only the four `job_eligibility` policies
  added; a failure late in the file rolls back completely; clients cannot
  change `is_test_account`; verdicts can't be read across users or attached
  to another user's job; one verdict per job.
- Checked on live after applying:
  - all 56 existing policies and 16 triggers are unchanged, and the 4 new
    `job_eligibility` policies are on with RLS;
  - jobs (existing columns), applications, statuses, activity and matches
    are identical to the backup, and no job has a value in the new columns;
  - the owner's profile is byte-identical;
  - the 4 test profiles differ only in `updated_at`, and they are the only
    profiles flagged as test accounts;
  - the security advisors show nothing new.
- `apply_migration` (Supabase MCP) records a migration under the current
  clock time, not the file's version. The history row was renamed to
  `20261209230000` so that it matches the file and `supabase db push` won't
  apply it again. Check `list_migrations` after every apply made that way.

### Backups and recovery

The Supabase free plan keeps no backups, so before each live migration take a
local one. The pre-Phase 1 backup (2026-12-09) is in
`~/Backups/jobflow/2026-12-09-pre-eligibility/` on the owner's machine:
outside every Git repository, readable only by that macOS user, never
committed. Its `README.md` is the full recovery procedure.

- **Contents:** every row of the 15 app tables (JSON, read through the Data
  API); a minimal list of accounts (id, email and dates only, with no
  password hashes, tokens or Vault values); the full `public` catalog
  (columns, constraints, indexes, RLS flags, policies, functions, triggers and
  grants); the migrations as applied; the cron job, the Vault secret names
  and the extensions; and an undo script for the eligibility migration.
- **Verified:**
  - row counts equal live;
  - restored into a disposable Postgres, every table's content checksum
    equals live;
  - all nine schema fingerprints equal live;
  - migration followed by the undo gives back exactly the backed-up schema
    and data;
  - the generated restore SQL restores everything and adds nothing on a
    second run.
- **Recovery:**
  - A failed migration needs nothing, because it is one transaction.
  - To reverse it, run `undo/undo_20261209230000_eligibility.sql` in the SQL
    Editor, then revert the app code.
  - For lost rows, run `node tools/make-restore-sql.mjs . restore.sql
    [tables…]` and run the output. It only adds missing rows and never
    overwrites.

To change the schema, add a new migration file and apply it (Supabase CLI:
`supabase link --project-ref <your-project-ref> && supabase db push`), then
regenerate types into `lib/supabase/database.types.ts`
(`supabase gen types typescript --project-id <your-project-ref> > lib/supabase/database.types.ts`).

## Commands

```bash
pnpm install
cp .env.example .env.local   # then fill in
pnpm dev                     # http://localhost:3000
pnpm test                    # unit tests (matching, dedup, inference)
pnpm typecheck && pnpm lint
pnpm build && pnpm start
pnpm build && pnpm test:e2e  # browser tests (see below)
pnpm backfill:eligibility    # dry run: what the eligibility check would write
pnpm backfill:eligibility --write
```

`backfill:eligibility` runs the app's own TypeScript with plain Node (type
stripping, plus `scripts/ts-hooks.mjs` for `@/` imports and `server-only`),
so it needs no extra tooling. It needs `NEXT_PUBLIC_SUPABASE_URL` and
`SUPABASE_SECRET_KEY` from `.env.local`. It reports real and test accounts
separately, never writes to test accounts, skips accounts that haven't set up
eligibility, and is safe to rerun.

### Browser tests

`pnpm test:e2e` builds nothing itself: run `pnpm build` first. It starts
`pnpm start` on port 3100 and drives installed Google Chrome
(`E2E_BROWSER_CHANNEL` to change). It talks to the real Supabase project as two
dedicated test users whose credentials live only in `.env.local`:

```
E2E_A_EMAIL=e2e-a@example.test
E2E_A_PASSWORD=...
E2E_B_EMAIL=e2e-b@example.test
E2E_B_PASSWORD=...
```

`e2e/global-setup.ts` signs in as each test user and deletes that user's own
jobs, companies and custom statuses, resets default status names and clears
the eligibility answers (RLS
applies, and `env.ts` refuses any non-`@example.test` account), so runs are
repeatable and can't touch a real account. In a sandboxed shell, Node needs
`NODE_USE_ENV_PROXY=1` to reach Supabase and Chrome may need to run outside
the sandbox.

## Progress

### Milestone 1: Foundation ✅ (2026-12-09)

- Next.js 16 app, Tailwind 4, shadcn/ui, design tokens (ivory, charcoal, muted green).
- Supabase project, schema for all 14 tables, RLS, advisor-clean (security).
- Auth (allowlisted sign-up, sign-in, sign-out, email-confirm callback), proxy.
- Onboarding (profile, then stack pre-filled with the default full-stack profile).
- App shell with all ten nav items; unbuilt modules are labelled with their milestone.
- Manual job entry through the shared ingestion pipeline, with dedup and matching.
- Pulled forward from milestone 2, because manual entry needs them: the
  matching engine, technology dictionary, duplicate detection, Discover list
  with working filters, job detail, shortlist/archive/ignore, relevance
  override, notes, Settings (profile, stack, thresholds) and real Overview
  counts.

Verified: 43 unit tests; production build; 35-step browser run against the live
database (sign-in, onboarding, manual entry, three dedup paths, validation,
filters, triage, override, notes, rematch on stack change, mobile 390px, sign
out, no console errors); RLS probed through the REST API with a second user
(cannot read, update or insert another user's rows).

### Milestone 2: Job CRM and applications pipeline ✅ (2026-12-09)

- Intentional application creation from a job page (never automatic).
- Application lifecycle with 8 default statuses and custom statuses (add,
  rename, reorder, mark closed, delete when unused) in Settings → Pipeline;
  stored in the database, so they persist across sessions.
- Kanban board (drag and drop + "Move to" select) and table, backed by one
  query with shared filters (search, stage, status, follow-up due), sorting
  and pagination.
- Application detail: date applied, résumé version, cover letter, salary
  expectation, notes, interview and follow-up dates (add, mark done, remove),
  status history and activity, delete (keeps the job).
- Every status change is logged in `activity_log` by a database trigger.
- Jobs: table view beside the list (sortable headers), the six remaining
  filters (experience, employment type, salary, technologies, date posted,
  company), sorting, and server-side pagination for jobs and applications.
- Overview counts applications (and how many are in progress); the
  Applications nav item is live; jobs show their application status.
- Fixed on the way: the `Date.now()` prerender warning on every route (see
  Cache Components); filter selects get explicit accessible names.

Verified: 81 unit tests; typecheck, lint and production build clean; 11
Playwright tests in Chrome against the live project (lifecycle, board drag
and drop, board/table consistency, custom statuses across sign-out/in, every
job filter, table sorting, pagination including past-the-end, application
deletion, cross-user isolation in the UI and through the API, and the M1
regression flow: onboarding, manual entry, matching, dedup, triage, override,
notes), passing twice in a row with no console errors or server warnings;
screens checked at 1440px and 390px.

Remaining / follow-ups (not in M2 scope):

- Salary filter compares posted amounts as-is: no currency or period
  conversion (hourly vs yearly).
- The matcher does not understand negation ("No React" counts as React).
- The board pages like the table; a per-column "load more" may suit large
  pipelines better.
- Reminder notifications and a Follow-ups page are M4; Overview's
  "Follow-ups due" panel is still a placeholder.

### Milestone 3: Automation (in progress)

**Superseded:** the approved plan from here on is automated discovery, in
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) (eligibility, board lifecycle +
Ashby, HN discovery, Gmail alerts, contacts). The original list below is kept
for history; steps 1 and 2 are done.

#### Broader board coverage (from 2026-12-11)

Goal: more companies and relevant, eligible jobs from public, permitted
sources, without rebuilding the pipeline (collection, screening, dedup,
`job_sightings`, matching stay as they are) and without a flood of
irrelevant listings.

**Survey first (2026-12-11, read-only).** The 161 companies discovery had
found without a readable board were checked: the links in their HN post,
their homepage and careers page (static HTML, one careers link per site).

| What they use | Companies |
|---|---|
| Greenhouse short links (grnh.se) never followed | 4 |
| Workday | 4 |
| YC Work at a Startup | 4 |
| Notion page | 4 |
| Workable | 3 |
| Wellfound | 2 |
| SmartRecruiters, Recruitee, Rippling, Deel, Homerun, join.com | 1 each |
| Personio, BambooHR, Pinpoint, Breezy | 0 |
| No ATS visible: own careers page (often JavaScript), email-only post, or unreadable site (15) | ~130 |

So most of them use their own page or email, not another ATS: the earlier
"78% use an ATS JobFlow can't read" was wrong. HN skews to startups;
Personio, Recruitee and SmartRecruiters matter more for European and
enterprise companies, which a broader lead source would bring.

**Owner decisions (2026-12-11).**

- JobFlow respects robots.txt and access restrictions everywhere, for
  documented APIs too. **SmartRecruiters is skipped**: its Posting API is
  documented as usable without authentication, but
  `api.smartrecruiters.com/robots.txt` allows `/v1/companies/` to
  LinkedInBot only and disallows `/` for every other agent, and no
  published SmartRecruiters policy covers third-party use of public
  postings. Reconsider only if its documentation and terms establish it.
- Workday is not built: its careers-site JSON (`/wday/cxs/...`) is an
  undocumented internal endpoint. BambooHR (no public endpoint), Pinpoint
  and Breezy (feeds only described by third parties) and Rippling
  (undocumented) wait.
- Recruitee: its offers JSON API needs an employer-issued token from
  10 Feb 2027, an employer credential, so only its public XML feed is used.
- Order: (1) fix the resolver's short-link gap, (2) Workable, measured on
  real boards, (3) Recruitee, (4) Personio. No paid services.

**Stage 1: short links and robots.txt for API hosts (2026-12-11).**

- **robots.txt for every API request.** The careers-page scan already
  respected robots.txt; ATS and HN API calls did not check it.
  `apiAllowedByRobots` (`lib/discovery/web.ts`) now gates `getJson` in
  `lib/collectors/http.ts` (every adapter, board verification) and in the
  link check: one robots.txt read per host, cached 12 h (10 min when it
  couldn't be read), RFC 9309 reading (4xx = no rules, 5xx/network = disallow
  all). A disallowed board fails its run with a clear message. Checked
  against the live hosts: Greenhouse (`Disallow: /embed/`), Lever (allow),
  Ashby (401 = no rules), HN Algolia (404) and the HN Firebase API (allows
  `*.json`) all allow what JobFlow requests, so no working source changes.
- **Greenhouse short links (grnh.se).** Four companies' posts link only
  grnh.se, which the parser took for the company's website: the resolver
  then scanned grnh.se and guessed the slug "grnh". Now:
  - grnh.se (and deel.com, indeed.com, myworkdaysite.com, pastebin.com) are
    never a company's site;
  - short links are kept on the lead (`company_leads.evidence[].links`, in
    the existing jsonb: no migration) and the HN job's apply link is the
    short link the company wrote, not the HN post;
  - the resolver reads each short link's redirect (one request, no
    following, robots.txt respected, at most 3 per lead). A board there
    counts as the company's own link (same as an ATS link in its post); the
    company's own site there becomes the site to scan;
  - a stored website that isn't the company's own (the old grnh.se values)
    is ignored when resolving; the stored lead is not changed;
  - a lead seen again whose post has short links gains them in that post's
    evidence entry and is queued for resolving (additive only);
  - the link check follows a short apply link to the posting and judges
    that posting (closed when Greenhouse no longer has it).
- Tests: 10 new (`lib/discovery/short-links.test.ts`), 210 in total.

Real check (read-only, owner's profile, 2026-12-11), the four grnh.se leads:

| Company | Short link leads to | Result |
|---|---|---|
| Baton | `greenhouse:baton` | dormant: 2 postings, 1 kept (relevance relevant, eligibility unclear), 0 relevant and open |
| Peregrine | `greenhouse:peregrinetechnologies` | dormant: 56 postings, 21 kept (all eligibility unclear: US offices), 0 relevant and open |
| Rangeview | `greenhouse:rangeviewinc` | active: 18 postings, 10 kept, 1 relevant and open: an on-site El Segundo role, eligibility *likely* on the **abroad** route (relocation help offered, sponsorship not stated), so it lands in the Abroad tab |
| Coveo | its own careers page | no board found (its Greenhouse listing loads with JavaScript) |

Net: 3 boards found, 1 activated; no new job in the default view. Peregrine's
lead name was parsed from a post that opens with a sentence ("Backed by
Sequoia Capital, Peregrine is ..."); the board name still matched.
Corrections to the survey: Monumental, Autonomous (atg.science) and
EasyPost were not misses: their boards were found and dropped (nothing
relevant and open, or no postings). The 9 leads still `new` are waiting
for the first daily discovery run (03:41 UTC).

**Stage 2: Workable (2026-12-11; live).**

- **Access.** `GET https://apply.workable.com/api/v1/widget/accounts/<account>?details=true`:
  no key; Workable's help centre gives the same list as
  `www.workable.com/api/accounts/<account>?details=true`, which answers from
  apply.workable.com. robots.txt on both hosts allows it (www disallows only
  `/j/`, which JobFlow never fetches). The authenticated SPI v3 API is
  employer-only and not used. An unknown account answers 404.
- **Adapter** (`lib/collectors/workable.ts`): one request per board, every
  published job with its description (no pagination). Workable lists a job
  once per location under the same shortcode; those rows are merged into
  one job with every location. Locations become `City, Region, Country`,
  or `Remote (Country)` when Workable's remote flag is set (the flag being
  false says nothing about hybrid vs on-site, so no workplace is set then);
  employment type, department, function and country codes are kept. The
  posting and apply links are Workable's own. The account's name comes in
  the same answer and is used as the board-name identity signal (new
  `boardName` on a collected batch; Greenhouse still asks for it separately).
- **Wired in**: board keys `workable:<account>`; URLs recognised in posts and
  careers pages (`apply.workable.com/<account>[/j/<code>]`, the widget and
  documented APIs, legacy `<account>.workable.com`; Workable's own sites and
  account-less `/j/<code>` links are not boards); postings get one canonical
  URL (`apply.workable.com/j/<CODE>`) for cross-source dedup; closing uses
  `metadata.account`; the HN link check closes a job whose Workable posting
  left the board. Not added to slug guesses (Workable slugs often carry
  suffixes such as `stride-health-1`; guesses only ever reach review).
- **Retries (every adapter)**: `getJson` now retries a network error, 429 or
  502-504 twice (1 s, then 3 s; a Retry-After up to 10 s is honoured; longer
  ones aren't waited for) within the request's time limit. 404 and other
  errors are not retried. Each board run is still one `source_runs` row.
- **Migration** `20261211120000_more_ats_sources.sql`: `jobs.source` and
  `source_configs.source_type` also accept `workable`, `recruitee` and
  `personio` (one schema change for the three planned adapters). Nothing
  else changes. Applied 2026-12-11 with the owner's approval, after a fresh
  backup (01:39 UTC) verified with 47 checks: every table and schema
  fingerprint equal live; migration keeps every row; only the two CHECKs
  change; undo (`undo_20261211120000_more_ats_sources.sql`) restores schema
  and data. Checked on live afterwards: every table's checksum unchanged,
  both constraints list the new values, 68 policies, RLS on every table.
  History row renamed to `20261211120000`. Applied before the deploy: the
  new code writes `workable`, which the old constraints refuse.
- Tests: 13 new (`lib/collectors/workable.test.ts`), 223 in total.

Real check (read-only, owner's profile, 2026-12-11): the live HN thread and
YC job stories (207 posts, 204 companies) link 3 Workable boards.

| Company | Board | Postings | Kept by the screen | Relevant and open | Decision |
|---|---|---|---|---|---|
| Sumble | `workable:sumble-inc` | 10 (12 rows merged) | 0: 3 engineering roles are US/Canada-only remote (not open), the rest are sales, marketing, design | 0 | dormant |
| Polaron | `workable:polaron` | 1 | 1: Senior Software Engineer, London on-site (highly relevant, eligibility unclear, abroad route) | 0 | dormant |
| Stride Health | `workable:stride-health-1` | 2 | 1: Head of AI, Manchester on-site (review, unclear, abroad) | 0 | dormant |

All three were confirmed by both identity signals (the company's own post
and the board's name). Net for now: 3 companies, 13 postings read, no new
job in the default view, nothing irrelevant stored. The adapter's yield
depends on lead sources that bring Workable companies; HN brings few.

**Stages 3 and 4: Recruitee and Personio (2026-12-11).**

- **Access, Recruitee.** `GET https://<company>.recruitee.com/api/feeds/offers.xml`:
  the public XML job feed Recruitee documents for job boards, no key. The
  Careers Site JSON API (`/api/offers/`) needs an employer-issued
  `X-Careers-Sites-Token` from 10 Feb 2027 (401 without it); Recruitee's
  documentation says the XML feed and the jobs widget are not covered by
  that token, so JobFlow never calls the JSON API (a test checks this) and
  is unaffected by the deadline. A company on its own domain redirects
  robots.txt there (Hostaway: `Disallow: /v/` only); an unknown company
  answers 404.
- **Access, Personio.** `GET https://<company>.jobs.personio.de/xml?language=en`:
  the public XML feed Personio documents for publishing positions on other
  sites, no key (the same feed answers on `jobs.personio.com`). robots.txt:
  `Allow: /`. Unknown company: 404; nothing open: an empty list. The
  authenticated Personio API is employer-only and not used.
- **XML** (`lib/collectors/xml.ts`): a small reader (elements, CDATA,
  entities), no new dependency. `getXml` in `lib/collectors/http.ts` shares
  `getJson`'s robots.txt check and retries, and refuses an HTML answer (a
  page, not the feed).
- **Recruitee adapter** (`lib/collectors/recruitee.ts`): every published
  offer with description and requirements. Remote / hybrid / on-site flags
  become the workplace type; a remote offer's location is its countries
  (`Remote (United States)`; Recruitee lists the cities it hires around),
  otherwise `City, Region, Country`; employment type from
  `employment_type_code` (`*_fixed_term` = contract); salary with currency
  and period when posted; department, category, tags and country codes kept.
  Source URL is the offer on `<company>.recruitee.com/o/<slug>` (one
  canonical URL; it redirects to a company's own domain), apply URL is
  Recruitee's own apply link. The company name in the feed is the
  board-name identity signal.
- **Personio adapter** (`lib/collectors/personio.ts`): every position with
  Personio's combined description (or its sections with headings). Offices
  are names only, no country (`Berlin / Munich`); an office called "Remote"
  is the only workplace signal. Employment from `employmentType` with
  `schedule` (intern/trainee = internship, working student = part-time,
  fixed term = contract). Board name: the legal entity (`subcompany`) most
  positions name, preferring one that matches the company (groups list
  their subsidiaries).
- **Location length (every board adapter).** A location longer than the
  300-character field made the posting invalid: Hostaway's remote EMEA
  roles list ~30 countries, 1KOMMA5°'s nationwide roles 100+ offices.
  `joinLocations` keeps as many as fit, then "+N more"; the full list stays
  in the payload. Workable uses it too.
- **Wired in**: board keys `recruitee:<company>` and `personio:<company>`;
  URLs recognised in posts and careers pages (`<company>.recruitee.com`,
  `<company>.jobs.personio.de|.com`; the ATSs' own sites are not boards; a
  Recruitee company on its own domain is found only when a page links its
  recruitee.com address); canonical posting URLs for cross-source dedup
  (`recruitee` id = `<company>/<slug>`, `personio` id = position id);
  closing uses `metadata.company`; the HN link check reads the feed once per
  board and closes a job whose posting left it. Not added to slug guesses.
- **No migration**: `20261211120000_more_ats_sources.sql` (applied) already
  allows `recruitee` and `personio`.
- Tests: 19 new (`lib/collectors/xml-feeds.test.ts`), 242 in total.

Real check (read-only, owner's profile, 2026-12-11; nothing written).
These boards were picked by hand to exercise the adapters, not found by
discovery: HN leads brought 1 Recruitee company and no Personio company.

| Board | Postings | Kept by the screen | Strong (relevant and open) |
|---|---|---|---|
| `recruitee:hostaway` | 7 | 2 (remote Europe backend roles, eligibility unclear) | 0 |
| `recruitee:bunq` | 21 | 2 (Amsterdam hybrid, unclear) | 0 |
| `recruitee:channable` | 10 | 2 (Utrecht hybrid, unclear) | 0 |
| `personio:personio` | 58 | 15 (Munich/Berlin/London/Dublin, unclear) | 0 |
| `personio:1komma5grad` | 356 | 253 (mostly German-titled roles the matcher sends to review) | 0 |
| `personio:tado` | 0 (empty feed) | 0 | 0 |

Every posting read and validated (0 problems). The 253 kept on 1KOMMA5°
turned out to be an adapter bug, fixed below.

**Follow-up fixes (2026-12-11).**

- **Personio text in one language only.** `?language=en` returns a German-only
  position without its description (316 of 355 on 1KOMMA5°); the plain feed
  (the company's default language) returns an English-only one without
  (Personio's own board: 40 KB instead of 518 KB). With no text the matcher
  could only say "review", which caused the 253 kept above (231 of them
  "not enough description"). The adapter now reads the English feed and,
  only when some positions came without text, the default-language feed,
  filling those by position id. If that second feed fails, the English
  result stands with a note. 1KOMMA5°: 253 kept -> 23, nearly all
  engineering roles.
- **German titles (matching rules v3).** "Softwareentwickler (m/w/d)" named
  no role the title gate knew, so it was capped at review however well it
  matched; "Anlagenmechaniker", "Bauleiter", "Vertrieb" fell through to the
  description. The gate now reads German engineering roles (Entwickler,
  Programmierer, Informatiker; not a business, project or product
  "Entwickler") and other roles (trades, sales, accounting, project lead,
  apprenticeships). Checked on the owner's 203 stored jobs: no title changes
  kind. `RULE_VERSION` 3: the next discovery run re-screens screened
  postings; stored jobs are re-matched only when Settings are saved.
- **German places (eligibility rules v3).** The geo list already had
  Germany's biggest cities, so "Berlin: in Germany; no visa sponsorship
  mentioned" was already right; smaller offices ("Göttingen") and German
  country names ("Spanien") were "couldn't tell which country". Added
  Germany's larger cities and German names of nearby countries. Left out on
  purpose: Münster (an Irish province too), Freiburg (Fribourg,
  Switzerland), Potsdam (New York), Halle and Essen (ordinary words). Small
  towns stay unclear. Checked on the owner's 203 stored jobs: no verdict or
  route changes. `ELIGIBILITY_RULE_VERSION` 3.
- **Rejected boards can come back** (`lib/discovery/resurface.ts`), as the
  owner asked on 2026-12-10: only on new evidence or materially different
  roles, and only to review, never straight to active. A rejected board's
  stored evidence is never refreshed while it stays rejected, so it is what
  the owner rejected; a re-check compares against it. New evidence: an
  identity signal the rejected board lacked (the company's own site or post
  now links it, or the board's name now matches). Different roles: a
  relevant role open to the owner in a different place (other countries, or
  remote where the rejected roles were on-site) or with a better
  eligibility verdict; a new title in the same office does not count.
  Nothing relevant and open: stays rejected. Rejected boards are re-checked
  monthly with the dormant ones (only `verified_at` and `stats` change). A
  board that comes back keeps the rejected evidence in
  `discovered_via.resurfaced`, logs `source.resurfaced` in the activity
  log, and shows the reason on the Sources page. No migration.
- Tests: 9 new, 251 in total.

#### Target roles count: product manager roles (2026-12-12)

Until now relevance assumed engineering roles only: the title gate marked
product, design, sales and other roles irrelevant whatever the stack, and the
Target roles in Settings were saved but never read. The owner also wants
product manager roles.

- **Role families** (`roleFamilies`, `lib/matching/classify.ts`): each target
  role is read as a title: engineering or product. Entries that aren't roles
  ("Contract / freelance", "Early-stage startup") are ignored; no family at
  all means engineering, the old behaviour. Settings offers "Product manager".
- **Product titles** (`PRODUCT_TITLE`) are their own kind, checked before
  engineering ("Product Manager, Engineering Platform" is product). Product
  Engineer stays engineering; Product Designer and Product Marketing stay
  other roles. Bare abbreviations (APM, GPM, CPO) are not matched.
- **Scoring**: a targeted product role is judged by its title, not the stack
  (a PM posting names technologies for other reasons; an alert has no text):
  Relevant, or Highly relevant with a founder-fit signal (founding, 0→1,
  early-stage, technical PM, developer platform) or a mention of the core
  stack. Untargeted kinds stay irrelevant; engineering is unchanged.
- **Wired in**: the matcher loads the families (`Matcher.families`); the
  discovery screen key includes them, so postings screened out before are
  re-screened when a board is next collected; LinkedIn alert leads come from
  any targeted kind; saving the profile re-matches every job when the
  families change. `RULE_VERSION` 4.
- **Checked on the owner's data (read-only)**: 230 stored jobs, 0 relevance
  changes with or without product targeted (no PM role was ever stored).
  Screened-out postings: 57 product titles, 33 open to the owner. Board ones
  return when their board is collected; ones from LinkedIn alerts are not
  re-sent, so they stay screened out unless re-screened by hand.
- **`pnpm rescreen:alerts`** re-screens screened-out LinkedIn alert jobs with
  today's rules and profile (dry run by default; `--as-if="Product manager"`
  previews roles not chosen yet; `--write` stores the ones that pass through
  the normal ingestion, idempotent per screen key). Only what the alert said
  is used; the screened record stays as history. Dry run 2026-12-12: 27
  screened out; 0 pass with engineering only, 26 as if Product manager were
  targeted (all relevant, all eligible).
- Tests: 4 new, 263 in total. No migration.

#### Phase 4: LinkedIn job alerts via Gmail (2026-12-11; built)

LinkedIn alerts bring companies HN doesn't (European, larger, India-based),
which is where Workable, Recruitee and Personio boards are. JobFlow still
never fetches LinkedIn: it reads only what the alert email says.

- **Gmail side** (`integrations/gmail-linkedin-alerts/`): an Apps Script in
  the owner's Google account. `preview()` sends the 3 latest alerts as a
  dry run and logs every job with its screening; `install()` runs
  `sendNew()` hourly, which sends alerts from the last 3 days not sent yet
  (ids kept in script properties for 10 days; threads labelled
  `JobFlow/sent`), in batches of at most 10 emails and 3.5 MB. A failed call
  marks nothing sent, so the next hour retries. Free; runs while the laptop
  is off. Setup steps in its README.
- **Endpoint** `POST /api/alerts/linkedin`: same bearer secret as
  `/api/ingest`, owner only, at most 20 emails per call, `dryRun` writes
  nothing. Parsing happens here, in tested code, not in the script.
- **Parser** (`lib/alerts/linkedin.ts`): only LinkedIn's job-alert senders
  (`jobalerts-noreply@`, `jobs-noreply@`, `jobs-listings@linkedin.com`).
  The plain-text part first: each card is the lines before its
  `View job: .../jobs/view/<id>` link (title, company, location; "Actively
  recruiting", "Easy Apply" and the like kept as notes; pay kept as text).
  The HTML part as fallback: cut at each job's first link. Jobs are merged
  by LinkedIn id.
- **What is stored**: the job's clean link `linkedin.com/jobs/view/<id>`
  (dedups with a pasted LinkedIn URL), title, company, location, pay and
  notes, the alert's subject and Gmail message id. Never the email or its
  links, which can carry LinkedIn sign-in tokens.
- **Screening**: the same `screenJob` as discovered postings. Passes: a job
  (`source = linkedin_email`, through `runIngestBatch`, one source run per
  email, idempotent by Gmail message id). Clear failures: `screened_postings`.
  Alerts carry no description, so a passing job is Review unless its title
  names part of the stack ("Backend Developer (Node.js)" is Relevant).
- **Leads**: a company with an engineering title in an alert becomes a lead
  (`source = linkedin_alert`, not posted by the company). With no website or
  board link, the resolver can only guess board names, so such a board can
  reach the review queue at most, never active on its own.
- No migration: `jobs.source` already allows `linkedin_email`; leads and
  screened postings take any source.
- Tests: 7 new (`lib/alerts/linkedin.test.ts`), 258 in total. The fixtures
  follow LinkedIn's alert layout but are not real emails: the owner's
  `preview()` run is the real check. Dry run of the processing on the
  owner's profile: a Bengaluru engineer kept (Review, eligible), "Backend
  Developer (Node.js)" in India (Remote) kept (Relevant, eligible), a US-only
  Account Executive screened out (both reasons), a non-LinkedIn sender
  skipped.

#### Automated discovery, Phases 2 and 3: boards and discovery (live and deployed 2026-12-10)

Built:

- **Ashby adapter** (`lib/collectors/ashby.ts`): public posting API, listed
  postings only, locations (primary + secondary), workplace type,
  compensation.
- **HN source** (`lib/collectors/hn.ts`, `lib/discovery/hn.ts`): the latest
  "Who is hiring?" thread and 31 days of YC job stories via the Algolia API.
  Each post is a job (`source = 'hn'`, the HN post as listing, the ATS or
  careers link as apply URL) and a company lead (site, ATS links, author and
  emails written in the post, never contacted).
- **Resolver** (`lib/discovery/resolve.ts`): ATS links in the company's post
  → the company's own site (homepage → careers page → Greenhouse, Lever or
  Ashby link/embed; robots.txt respected, ≤4 pages per company) → slug
  guesses, only when nothing pointed at a board.
- **Verification and activation** (`lib/discovery/verify.ts`), exactly the
  owner's policy: active needs live postings + two identity signals (own
  site or own post, AND board name/slug matches) + one posting both relevant
  and open; one signal → review (only with such a posting); verified but
  nothing relevant and open → dormant; else not stored.
- **Screening before storing** (`lib/discovery/screen.ts`): relevance and
  eligibility come from their own classifiers and are reported separately;
  a posting is left out of `jobs` only if irrelevant or not eligible, and is
  then recorded in `screened_postings` with a key of the rules and profile
  used, so it is re-screened when either changes.
- **Collector**: due + active sources only; leads stored; adaptive cadence
  (2 h with a relevant open posting, 6 h if one in the last week, else
  daily); discovered boards go dormant after 30 days without one.
- `POST /api/discover` (daily pg_cron), `pnpm discover` (dry run by default),
  Sources page (review queue: approve / reject; pause / resume).
- **Relevance rule v2**: the title gates relevance. Non-engineering roles are
  irrelevant whatever the stack; titles naming no role are at most Review.
  Found by the first real dry run (sales and product roles at TypeScript
  companies came out "relevant").
- Tests: 34 new unit tests (discovery, Ashby, cadence, screening, title
  gate); migration replayed on PGlite with 39 checks.

First real dry run (2026-12-10, owner profile, nothing written): 197 HN posts
→ 195 companies → 43 with a supported board (24 from the post, 14 from the
careers page, 5 by slug) → 2 active, 6 review, 35 dormant. Relevant and open
to the owner: 6 HN posts, 5 postings on active boards, 22 on boards in
review. 152 companies had no board: 100 use another ATS or their own page,
45 posts had no link, 7 sites unreadable.

Applied 2026-12-10 with the owner's approval, after a verified local backup
(`~/Backups/jobflow/2026-12-10-pre-discovery/`: 16 tables + auth users,
checksums and nine schema fingerprints equal live, migrate + undo restores
both exactly; `undo/undo_20261210120000_discovery.sql`). Checked on live:
every existing table's checksum unchanged (source_configs' old columns
included), the 4 test boards `active`, 68 policies, RLS on the new tables,
both cron jobs, no new security advisor findings. History row renamed to
`20261210120000`; types updated (relationships added by hand, columns equal
the generator's output).

First real run (`pnpm discover --write`, owner only): 197 HN posts → 84 jobs
stored, 112 screened out; 195 companies → 43 boards (2 active, 6 review, 35
dormant); the active boards added 9 jobs and screened out 22. Discover's
default view: 11 jobs, all relevant and open to the owner. A second run
added nothing. Test accounts untouched (127 jobs, 4 boards, no leads or
screened rows).

Deployed from Git on 2026-12-10 (08:19 UTC). The previous deployment's
08:17 collection ran first and stored 4 Distru postings the screen had
rejected (old code: no screening, rules v1, no eligibility check); with the
owner's approval they were deleted (their rows are kept in a local copy),
and their screening records stay. Lesson: deploy before (or together with)
a migration that makes the old code's scheduled run behave differently.

Closing (2026-12-10): board jobs missing from two consecutive complete runs
get `closed_at` (see Collectors → Closing). No migration: the column already
existed. Checked read-only against live: 99 board jobs, none missing from
their board's latest run; the 84 HN jobs are out of scope.

Next: broader coverage. (The "78% use an ATS JobFlow can't read" written
here earlier was wrong: see "Broader board coverage" above for what those
companies actually use.)

#### Automated discovery, Phase 1: eligibility (live, 2026-12-09; backfill pending)

Owner decisions (2026-12-09), recorded for the later phases too:

- Screened-out postings (Phase 2): no job row; a lightweight "seen" record
  with source id, canonical URL, company, title, first seen and screening
  reason, used for dedup. Re-evaluated when the profile, technologies,
  location preferences or rules change. Screening history is never discarded.
- Automatic source activation (Phase 3): one relevant and location-eligible
  live posting is enough, provided the ATS board or careers page is verified,
  the company identity is confirmed and the board returns valid live
  postings. Uncertain identity, ownership or eligibility → Suggested/Review.
- Contacts (Phase 5): free public information only, in this order: recruiters
  and hiring managers named in postings; founders, CTOs and engineering
  managers on official company sites; public professional profiles and
  GitHub; published business emails. Pattern-guessed emails are stored as
  unverified leads and never shown as verified. No paid enrichment without
  approval.
- Discover: jobs the owner submits (form, pasted URL, LinkedIn URL) are always
  shown; automatic ones follow relevance and eligibility. Default view:
  Highly relevant and Relevant; Review in its own tab; Irrelevant never by
  default. No time-zone rule until the owner sets one.
- Test data: told apart by provenance (`is_test_account`, `submitted_via`),
  never by missing fields. It stays in place, isolated in the test accounts,
  and is left out of the owner's dashboard, analytics and backfill figures
  until a cleanup is explicitly approved.
- Live database changes need the owner's approval per phase: final migration
  and impact first, a verified backup, then explicit confirmation.

Done:

- [x] Classifier (`lib/eligibility/`), 18 unit tests on places, text and rules.
- [x] Provenance on every ingest path; `is_test_account`.
- [x] Settings → "Where you can work" (saves and re-checks every job).
- [x] Discover default view, tabs and eligibility filter; eligibility on job
      cards, the table and the job page, with reasons and an override;
      Overview counts and hidden-job links. 5 unit tests on the view rule.
- [x] Backfill script, dry run by default, real and test accounts reported
      apart.
- [x] Migration verified on a replay of the live schema (see Database).
- [x] e2e: `eligibility.spec.ts`; the pagination test now opts out of the
      default view (`show=all`), since its rows are inserted directly.
- [x] Local backup taken and verified (see Database → Backups and recovery);
      migration applied to live 2026-12-09 and checked; types regenerated.

Waiting for the owner:

- [ ] Owner enters eligibility in Settings; backfill run and reported.
- [ ] e2e and screenshots against the migrated database.
- [ ] Cleanup of test-account data (only when approved).

Original plan:

1. Deploy to Vercel from GitHub, with the authenticated ingest endpoint.
2. Greenhouse and Lever adapters behind one `SourceAdapter` interface,
   collected every two hours by `pg_cron`.
3. Google Apps Script forwarding LinkedIn alert emails.
4. Ashby, Remotive and Arbeitnow adapters; `source_configs` UI.

Also added: password reset. "Forgot password?" on sign-in →
`/forgot-password` sends the email from the app (PKCE, so open the link in the
same browser) → `/auth/callback` → `/reset-password`. A recovery email sent
from the Supabase dashboard can't work with PKCE, because the app never
created its code verifier; request resets from the app instead.

Step 1 ✅: `POST /api/ingest` (auth, validation, idempotent source runs,
per-job errors), deployed to Vercel from GitHub.

Step 2 ✅ (2026-12-09): Greenhouse and Lever collectors behind `SourceAdapter`,
`POST /api/collect`, and the `pg_cron` schedule
(`20261209190000_scheduled_collection.sql`). Verified: 15 unit tests on the
adapters (mapping, config errors, 404/HTTP/JSON/timeout errors); 637 real
postings (Greenhouse: Vercel; Lever: Palantir, Zoox) mapped and validated
with no rejects or leftover markup; a live run against the Supabase project
as an `@example.test` user (91 new jobs from two boards in one run, a
missing board failing on its own run, an unsupported source skipped; a rerun
inserted nothing and took 4 s; the 202 path collected in the background).

Until step 4 adds a Sources page, add boards in the SQL editor:

```sql
insert into public.source_configs (user_id, source_type, name, config) values
  ((select id from auth.users where email = 'you@example.com'), 'greenhouse', 'Vercel', '{"board": "vercel"}'),
  ((select id from auth.users where email = 'you@example.com'), 'lever', 'Palantir', '{"site": "palantir", "companyName": "Palantir"}');
```

Follow-ups: postings that disappear from a board are marked closed since
2026-12-10 (see Collectors → Closing); no per-board title filter (every posting is stored and matched, non-tech
roles land in Irrelevant).

### Milestone 4: Companies, contacts, outreach, follow-ups

Contacts, outreach and follow-ups: built in Phase 5E (below). Companies page:
built 2026-12-13 (see "Phase 5F" below).
### Milestone 5: Analytics, polish, deployment

### Phase 5A-1: application tracker and follow-ups ✅ (2026-12-12)

Phase 5 grows JobFlow from discovery into application management. 5A-1 is the
tracker and follow-up foundation; 5A-2 (duplicate and agency detection) and
5A-3 (experience library, resumes, grounded materials) come next. Nothing in
this phase submits, sends or merges anything.

- **Stages.** Three new fixed stages: Interested (where a new application
  starts), Ready for review (the gate later automation must stop at before
  anything is submitted) and Assessment. Full pipeline: Interested, Preparing,
  Ready for review, Applied, Assessment, Outreach sent, Interview, Offer,
  Rejected, Withdrawn, Archived. Existing users got the three next to the
  stages they belong with; nothing existing moved.
- **Start from the shortlist.** Shortlisted shows "Start application" on each
  job not yet in the pipeline, plus "Start all" for the page
  (`startApplications`). Still never automatic: shortlisting alone creates
  nothing. The job page's form now defaults to Interested.
- **Automatic follow-ups.** Moving an application into Applied with no pending
  follow-up adds one N days after the applied day, at 9:00 in your time zone
  (Settings → Application pipeline; default 7, 0 = off; stored in
  `profiles.follow_up_settings.afterApplyDays`). Moving into a closed stage
  dismisses pending follow-ups (status `dismissed`, kept as history).
  Interviews are never touched. Both are logged
  (`application.follow_up_scheduled`, `application.follow_ups_dismissed`).
  Pure rules in `lib/applications/schema.ts` (`followUpPlanForMove`,
  `followUpDueAt`, `followUpBucket`).
- **Follow-ups page and Overview.** `/follow-ups` lists pending interviews and
  follow-ups across applications, grouped Overdue / Today / Upcoming by your
  calendar day, with Done. Overview's "Follow-ups due" shows the same data.
- **Who's involved.** Each application records how you applied (`channel`:
  direct, agency, referral, platform, other), the employer (from the posting,
  another named company, or not disclosed), the recruiting agency and the
  recruiter (a contact). Employer, agency and the job's discovery source
  (`jobs.source`) stay separate. The database refuses an undisclosed employer
  that still has an employer company, and an agency that is also the employer.
  Clearing the recruiter unlinks the contact and keeps it.

Schema change `20261212120000_application_crm.sql` (applied 2026-12-12 with
the owner's approval):

- Adds system keys `interested`, `ready_for_review`, `assessment`; new seed
  for new users (11 stages, 10…110); inserts the three for existing users
  (positions relative to their Preparing and Interview; skipped where a custom
  status already has the name).
- `applications`: `agency_company_id`, `employer_disclosed` (default true),
  `recruiter_contact_id`, `channel`; composite owner FKs to `companies` and
  `contacts` (new `(id, user_id)` unique keys) that clear only their own
  column on delete; two CHECKs; three indexes.
- Additive: deletes nothing, changes no existing row, no policy changes.
- Verified before applying on PGlite (37 checks): the replayed schema's
  fingerprints equal live's; every existing row unchanged; policies, triggers
  and grants unchanged; stages placed right for default, reordered and
  custom-name pipelines; a new user gets 11; under RLS a user can't link
  another user's company, store an undisclosed employer, make the agency the
  employer, use an unknown channel, or create or delete fixed stages; a
  failure late in the file rolls back completely; the undo restores schema and
  data exactly. Harness and undo:
  `~/Backups/jobflow/2026-12-12-application-crm/`.
- Checked on live after applying: checksums of applications (new columns
  aside), existing statuses, companies, jobs, profiles and activity unchanged;
  15 new stages (3 × 5 users); 68 policies.

Tests: 292 unit tests (29 new in `lib/applications/crm.test.ts`); browser
tests in `e2e/crm.spec.ts` (start from the shortlist, follow-up scheduled /
shown / dismissed / off, agency + undisclosed client + recruiter). All 16
browser tests pass. Fixed alongside: Settings → Where you can work lost the
radio choices after a save that failed validation (React 19 resets a form
after its action), so a second save said "Choose one". A failed save now
returns what was submitted and the form uses it as its defaults.

### Phase 5A-2: agency and duplicate detection ✅ (2026-12-12)

Agency jobs are first-class opportunities. This step labels and warns; it
never filters, ranks down, hides or merges anything. No schema change: both
readings are computed when a page or action needs them.

- **Agency reading** (`lib/applications/agency.ts`, pure). Read from the
  posting's title and description only, never from the company's name:
  "on behalf of our client", "our client, X, is…", an agency describing
  itself, "hiring for a leading MNC", confidential-client wording, third-party
  payroll. Sentences where an employer says it does *not* accept agency
  submissions are skipped (Agoda ends every posting with one). Plural "our
  clients" (consultancies), "the staffing industry", "we are hiring for
  multiple roles" and C2H don't count. Three outcomes: agency (with the
  quoted sentences), none found, or no text to read (LinkedIn alerts carry
  no description, so JobFlow says it can't tell rather than calling them
  direct). The client is "disclosed" only when the posting writes a name right
  after "our client"; confidential wording always wins; a client is never
  guessed.
- **Duplicate detection** (`lib/applications/duplicates.ts`, pure). Above
  ingestion's exact dedup (source id, canonical URL, fingerprint), it compares
  role words (developer = engineer), seniority (senior vs junior never match),
  place (Bangalore = Bengaluru; a bare country is "unknown", not different),
  the real employer (an agency's named client counts as the employer; a
  confidential client is unknown), shared apply links and description text
  (word 3-grams). "Likely": same link, near-identical text, or same employer
  with the same role. "Possible": similar role at the same employer, or an
  undisclosed-client agency posting with the same role in the same place, or
  two postings sharing much of their text. Two listings on one company's own
  board are never flagged (that's the company's choice). A light first pass
  over every job shortlists by title or link (`shortlist`), and only those
  descriptions are loaded (`lib/applications/duplicate-check.ts`).
- **Where it shows.** Job page: "Who's hiring" (the agency reading with its
  quotes) and "Possible duplicates" (each with reasons, where it was found,
  its own agency reading and your application). Application page: the same
  list, and "Who's involved" pre-filled from the posting when nothing is
  recorded yet (channel agency, the posting company as the agency, client
  named or not disclosed), marked as a suggestion and saved only when you
  press Save.
- **Warnings.** Creating an application for a job that may be the same opening
  as one you already have an application for needs "Create anyway" (checked
  again on the server). "Start all" on Shortlisted holds such jobs back and
  says which; start them from the job page. Moving an application into
  Applied when you already applied to a possible duplicate is undone with a
  "Move anyway" action. Each override is logged as
  `application.duplicate_warning_overridden` with the stage (create / applied)
  and the matches (job, application, level, reasons, source), and shows in
  the application's activity.
- Relevance, eligibility, Discover's default view and the LinkedIn alert
  forwarding are untouched.

Measured on the owner's 256 jobs (read-only): 0 agency postings (193 read,
none found; 63 with no text, LinkedIn alerts among them), 1 duplicate pair
(Enveritas' backend role on HN and on its Greenhouse board: possible), none of
Agoda's many similar board listings flagged.

Tests: 17 unit tests in `lib/applications/agency-duplicates.test.ts` (309
total); browser tests in `e2e/duplicates.spec.ts` (warn at create, create
anyway, nothing merged, warn at Applied, move anyway, agency suggestion saved
only on Save). All 19 browser tests pass.

### Phase 5A-3: experience library, résumés and application materials ✅ (2026-12-12)

Everything JobFlow writes about you is quoted or checked against one place:
your experience library. Nothing is generated from anywhere else, nothing is
sent or submitted, and no AI is used (that's 5B). Résumé content never goes
in this repository: tests use fictional people and companies.

- **Experience** (`/experience`): roles, projects, education, certifications,
  awards. Each entry has dates, a summary, highlights (one per line) and
  technologies. The only source of facts.
- **Résumés** (`/resumes`): a base résumé starts with every entry and
  highlight; you untick what doesn't belong. Highlights are quotes and can't be
  retyped (edit the library instead; a quote that no longer matches is struck
  through and blocks approval). Optional PDF: checked for the `%PDF` header,
  ≤ 4 MB, stored under `<user id>/<résumé id>/` in the private `resumes`
  bucket, opened through `/resumes/[id]/file` (a 60-second signed link). Print
  view at `/resume-print/[id]` for "Save as PDF".
- **Tailoring** (application page → Materials): copies a base résumé for one
  application and reorders it toward the job's technologies
  (`job_technologies`). Work keeps its chronological order; other entries and
  highlights move up when they mention the job's stack. It never adds or
  rewords anything; what the job asks for that no entry mentions is listed as
  a gap, not added. `applications.resume_id` records the résumé used.
- **Cover letters**: a fixed template that quotes up to four highlights from
  the two most relevant entries, names the job's technologies you've used, and
  leaves `[[Write: why {company} and this role…]]` for you. An undisclosed
  client is never named (the agency is greeted instead).
- **Application questions**: your own, or 8 common ones (years, location, work
  authorisation, salary, notice, a relevant project, why this company, links)
  pre-filled from your profile or left as placeholders. A similar question you
  answered before offers that answer. The **answer library** (`/answers`)
  keeps reusable answers.
- **Grounding check** (`lib/materials/grounding.ts`, pure, deterministic). On
  every save and approval. Blocks: unfilled `[[placeholders]]`; numbers that
  appear nowhere in your facts or the job; technologies no experience entry
  mentions (your profile stack does not count); more years than your profile
  says; résumé quotes edited out of the library; missing entries. Warns only:
  an organisation name it can't find. Answers you approved in the library
  count for numbers and names, never for technologies, so a notice period is
  vouched for once and reused. A blocked draft can still be approved with
  "Approve anyway"; the overridden issues are logged.
- **Approval follows the text.** Database triggers put an approved résumé or
  material back to draft when its text, question, name or PDF changes, so no
  code path keeps an approval on different text.

Schema (`20261212180000_materials.sql`, additive only): three new tables with
owner-only RLS (12 policies) and composite `(id, user_id)` foreign keys;
`applications.resume_id`; two approval-reset trigger functions (not callable
through the API); `activity_log` gains `experience`, `resume`, `material`; a
private PDF-only bucket `resumes` (4 MB) with 4 storage policies that limit
each user to their own folder. Server Actions accept bodies up to 4.1 MB
(`next.config.ts`) for the PDF upload.

Before applying, the migration was replayed on PGlite against the live schema
(57 checks: schema matches live, a failure part-way leaves nothing behind, no
existing row changes, existing policies byte-identical, ownership and folder
rules hold under RLS, approval resets, undo restores schema and data exactly).
The harness and the undo script are in
`~/Backups/jobflow/2026-12-12-materials/` on the owner's machine. Applied live
2026-12-12: existing applications, jobs, activity and profiles were
byte-identical before and after, all 68 earlier policies unchanged, security
advisors show nothing new. The history row was renamed to `20261212180000`.
A bucket can only be dropped once its objects are gone, so undoing this needs
the PDFs removed through the Storage API first.

PostgREST can't embed the composite self-reference `resumes → resumes`, so a
tailored résumé's base name is a second query (`getResume`).

Tests: 23 unit tests in `lib/materials/materials.test.ts` (332 total);
browser tests in `e2e/materials.spec.ts` (library, base résumé and private
PDF, cover letter grounding and approval, answers and the library, tailoring,
another user can't read, open or download any of it). All 25 browser tests
pass. The old free-text cover letter box on an application now shows only
when it already holds text.

### Phases 5C, 5D, 5E: prefill, Gmail updates, contacts and outreach ✅ (2026-12-12)

Nothing in these phases submits an application, sends an email or moves an
application on its own. Each one prepares the work and stops at your click.

**5C: prefill on your computer** (`pnpm prefill <application id>`)

- It runs locally in a visible Chrome window, as the owner only (never a
  test account), with `.env.local`. It opens the job's apply link: Lever
  gets `/apply` and Ashby `/application`. An embedded Greenhouse form is
  found in its frame. LinkedIn links are refused; `--url=` takes the
  company's own form instead.
- It fills from your profile (name, split for first/last fields, email,
  phone, location, links) and from approved materials only. The résumé
  must be approved and have its PDF; it's uploaded as
  `First-Last-Resume.pdf` from a private temp folder. The cover letter and
  answers are used only if approved. An answer is used when its question
  clearly matches the field, and for radios and selects only when it
  matches a choice.
- It never fills demographic, equal-opportunity, consent, privacy,
  password or ID-number questions. Fields it can't fill are listed as
  "left for you", required ones first.
- It never presses anything. Filling is typing, choosing options and
  attaching files (`lib/prefill/fill.ts`). A unit test fails if the prefill
  code contains any click, key press, submit or dispatched event.
- **Submission snapshot.** A script in the page listens for your own
  Submit (form submit event or submit-like button click). At that moment it
  records every field's label and value (never passwords; file fields as
  file names), plus a full-page screenshot. Press Enter in the terminal to
  take one by hand. Snapshots go to `application_submissions`, with each
  value's source (profile, résumé, approved answer, "edited by you", you).
  Screenshots go to the private `submissions` bucket under `<user id>/`,
  opened through a 60-second signed link. The status doesn't change: move
  the application to Applied yourself.
- `--dry-run` reads the form headless and prints the plan; nothing is
  filled or saved.

**5D: Gmail via Apps Script** (`integrations/gmail-replies/`)

- `mailSync()` runs every 15 minutes in your Google account. It first asks
  `GET /api/mail/watch` for known addresses and domains (contacts,
  employers' and agencies' websites, outreach recipients), ATS and
  assessment sender domains, open applications' company names, and linked
  threads. It forwards only emails from those, as at most 20,000
  characters of plain text, to `POST /api/mail/inbound`.
- **Matching** (`lib/mail/match.ts`, pure), strongest first: a thread
  already linked, an outreach thread, a known contact, the company's own
  domain (never a free-mail one), then the company named in an ATS email
  (or in the subject of any other email). Several applications at one
  company are separated by job title; if that fails, the email is stored
  unlinked with its candidates and you pick one. An unmatched email isn't
  stored.
- **Reading** (`lib/mail/classify.ts`, pure, phrases with the quoted
  sentence). Rejection beats offer, which beats assessment, then
  interview, then received. The quoted thread under a reply is ignored.
- **Suggestions.** A matched email that would move the application forward
  gets a pending suggestion:
  - received → Applied, from a stage before it;
  - assessment, interview, offer → that stage, when it's further along;
  - rejection → Rejected, from any open stage.
  It shows on **Email updates** (`/inbox`), the application and Overview.
  Move runs the same `moveApplication` as the board (duplicate warning at
  Applied, automatic follow-ups, status history). Not now dismisses it.
  Both are logged.
- **Stored:** sender, subject, date, Gmail ids, kind, how it matched, and a
  snippet of up to 300 characters. Never the whole email.
- A named person writing from a company (not a robot address, not an ATS)
  is offered as a contact. Saving makes the contact verified, source gmail.
- **Drafts only.** `GET /api/mail/drafts` returns approved email outreach
  you pressed "Create Gmail draft" on. The script creates the draft as a
  reply in the thread when there is one, else as a new email, and reports
  the draft id. It then tracks each draft:
  - sent by you (a message from you in the thread after the draft) →
    outreach marked sent, follow-up scheduled, logged as automatic;
  - deleted → outreach back to Approved, with no draft request.
  The script has no send call; a unit test fails if one appears.
- All three endpoints use the `INGEST_WEBHOOK_SECRET` bearer and act for
  `JOBFLOW_OWNER_USER_ID` only.

**5E: contacts and outreach**

- **Contacts** (`/contacts`, `/contacts/[id]`): add or edit (name, company,
  title, role, email, LinkedIn link, notes). An email is verified only when
  you tick it or the address wrote to you; changing it makes it unverified
  again. Nothing is pattern-guessed. Sources: manual, gmail, job_posting.
  The job page lists addresses written in the posting (`lib/outreach/extract.ts`:
  privacy, legal and accommodation inboxes skipped; careers@ marked as an
  inbox), each savable as an unverified contact. Without a LinkedIn link, a
  people search on LinkedIn is offered for you to open.
- **Outreach** (`/outreach`, `/outreach/[id]`, and from an application,
  contact or email). Kinds: recruiter email, founder email, application
  follow-up, LinkedIn connection note (≤ 300 characters), LinkedIn message,
  other / reply. Templates (`lib/outreach/templates.ts`) work like cover
  letters: fixed wording, one highlight quoted from the library, shared
  stack, `[[placeholders]]`, and never an undisclosed client.
- The 5A-3 grounding check runs on every save and on approval; "Approve
  anyway" is logged. Editing approved text, subject or recipient puts it
  back to draft and cancels a pending Gmail draft request (database
  trigger).
- Sending is yours:
  - copy the text, open it in your mail app, or Create Gmail draft (email);
  - copy the text and open the contact's profile (LinkedIn);
  - then "I sent it".
  Sending schedules an outreach follow-up (Settings → Application
  pipeline → "Follow up after an email", default 5 days, 0 = off).
  "They replied" or Cancel dismisses it. Outreach follow-ups show on the
  Follow-ups page (new Outreach tab).
- Settings → profile gains Phone and "Email for applications" (empty =
  sign-in email), used only by the prefill.

Schema (`20261212200000_prefill_mail_outreach.sql`, additive only):

- `application_submissions` and `mail_messages`, owner-only RLS (8
  policies) and composite `(id, user_id)` foreign keys, so nothing can
  point at another user's application, contact or outreach.
- `outreach` gains `to_email`, `gmail_thread_id`, `draft_requested_at`,
  `gmail_draft_created_at`, `grounding`, plus:
  - a `(id, user_id)` key;
  - two CHECKs (a Gmail draft only for approved email);
  - an approval-reset trigger, not callable through the API.
- `profiles` gains `phone` and `contact_email`.
- `activity_log` gains `submission` and `mail`.
- A private PNG-only `submissions` bucket (10 MB) with 3 storage policies,
  limited to the user's own folder. There's no update policy, so a
  snapshot is never replaced.

Replayed on PGlite against the live schema (fingerprints taken 2026-12-12):
48 checks, all passing.

- The schema matches live, and a failure part-way leaves nothing behind.
- No existing row changes; existing policies are byte-identical.
- Ownership, folder rules, suggestion shape and approval reset hold under RLS.
- The undo restores schema and data exactly.

The replay caught one bug before it reached live: `outreach_contact_idx`
already existed (hardening migration), so the duplicate was removed. The
harness and the undo script are in
`~/Backups/jobflow/2026-12-12-prefill-mail-outreach/`.

Tests: 44 new unit tests in `lib/mail/mail.test.ts`,
`lib/outreach/outreach.test.ts` and `lib/prefill/prefill.test.ts` (376
total). `e2e/prefill.spec.ts` fills local copies of a Greenhouse-style and
a Lever-style form in real Chrome, served through `page.route`, so no ATS
is contacted. It checks:

- identity, résumé upload, cover letter, a radio answer and a text answer
  are filled;
- the free-text "why", gender and consent are left untouched;
- nothing is submitted;
- the snapshot captures the form as you sent it after your own Submit.

These two tests need no server or sign-in. `e2e/outreach.spec.ts` covers the
app side: a contact added unverified, outreach blocked by a placeholder then
approved, a Gmail draft requested and cancelled (nothing sent), "I sent it"
scheduling a follow-up and "They replied" dismissing it, an email suggestion
that moves the application only on Move, the sender saved as a verified
contact, phone and email in Settings, and user B seeing none of it. All 32
browser tests pass.

Applied live 2026-12-12 with the owner's approval. Before and after:

- checksums of applications, outreach, profiles (new columns aside),
  contacts, jobs, activity and follow-ups are identical;
- the 80 earlier policies and 4 storage policies are byte-identical;
- the security advisors show nothing new.

The history row was renamed to `20261212200000`, and the types were
regenerated from live. They are stricter (`NonNullable<Json>` for
non-null jsonb columns), which tightened two casts in the résumé actions
and the prefill script.

### Phase 5F, Companies, scheduled link check, daily digest (2026-12-13)

**Interviews and offers (5F).** Nothing here moves an application or contacts anyone.

- **Prep sheet** (application page → Interview prep). Your notes in three fields:
  what you found out, questions to ask them, and free notes
  (`interview_prep`, one row per application). Beside them, read live
  and never stored:
  - the posting's stack, marked against yours;
  - "gaps": required technologies that none of your library entries mention;
  - up to four library entries that cover the stack, with their own
    highlights quoted as written (`prepFacts`, `lib/interviews/schema.ts`);
  - your approved library answers;
  - your contacts at the employer or agency.
- **Round notes.** Each interview date has its own notes (who, format,
  what they asked, how it went), kept in `follow_up_reminders.note`. They
  stay readable after the date is marked done. **Interviews**
  (`/interviews`) lists every interview date: coming up (with whether prep
  has started), then past ones.
- **Offers** (application page → Offer, then `/offers`). One per
  application:
  - base pay per year, month or hour, plus yearly target bonus, signing
    bonus, equity terms and your own yearly equity estimate;
  - where, arrangement, received / answer-by / start dates, status
    (Deciding, Negotiating, Accepted, Declined, Expired) and notes.

  Recording an offer doesn't move the application to Offer. The comparison
  page shows yearly base, "each year" (base + bonus + equity estimate) and
  "first year" (+ signing), each in the offer's own currency. They're
  compared in the currency most offers use. JobFlow never looks rates up:
  you type each rate, and it lives only in the page URL (`?rate_USD=84.5`).
  Hourly pay is annualised at 2,080 h, and the page says so. Answer dates
  within three days are highlighted.
- **Analytics** (`/analytics`) is computed from applications and their
  status history (`activity_log` rows written by the status trigger), so
  nothing is estimated (`lib/analytics/compute.ts`):
  - sent, heard back (rejections count), reached interview, and median days
    to a first answer;
  - applications per week (12 weeks);
  - how far they got;
  - outcomes by source, by channel, and with or without an agency;
  - where everything is now.

  A later open stage implies the earlier ones. Rates are shown with their
  counts.

**Companies** (`/companies`, `/companies/[id]`).

- "Yours" lists companies with an application, a contact or outreach; "All"
  lists every company a job came from.
- A company's page has:
  - your applications there as the employer;
  - applications it handles as a recruiting agency, listed separately with
    the client (or "Client not disclosed"). They count for the employer,
    per the agency rules;
  - its jobs (open first), people, outreach, and emails matched to its
    applications or people.
- You can edit website, industry, HQ, size, funding stage and notes. A
  website sets the domain, which the Gmail watch list uses. The name stays
  as collected.
- The application page links the employer and agency to their pages.

**Scheduled HN link check.** `POST /api/link-check` (same bearer secret)
runs `pnpm check-links --write` for the owner. pg_cron job
`jobflow-link-check` runs it daily at 04:53 UTC (10:23 in India), after
discovery, through `private.request_link_check()` and the same Vault
secrets. Jobs are checked least-recently-checked first, so a run cut off at
240 s carries on from there the next day. Each run is logged as
`link_check.run` (counts only). The script still works by hand.

**Daily digest email** (`GET /api/digest?since=…`, read-only;
`integrations/daily-digest/`).

- Contents, in this order:
  - interviews in the next two days;
  - offers to answer within three days;
  - follow-ups due today or overdue;
  - emails waiting for a decision;
  - new jobs in Discover's default view since the last digest (15 listed);
  - link-check closures.
- An Apps Script in its own project sends it once a day, only to the
  account it runs as (`Session.getEffectiveUser()`). A unit test checks the
  script's one send call and its recipient. The Gmail replies script still
  has no send call.
- Quiet days send nothing unless `DIGEST_SEND_EMPTY` is set.

**Not built: Remotive.** Checked 2026-12-13:

- `remotive.com/robots.txt` has `Disallow: /api/*` for every user agent,
  and JobFlow respects robots.txt everywhere (owner decision), as with
  SmartRecruiters.
- The free API now returns 12 jobs in total (3 in software), delayed 24 h.

Schema (`20261213120000_interviews_offers_link_check.sql`, additive only):

- `interview_prep` and `offers`, with owner-only RLS (8 policies), composite
  `(application_id, user_id)` FKs (cascade on delete) and `updated_at`
  triggers;
- `activity_log.entity_type` gains `offer`;
- `private.request_link_check()` and the cron job.

Replayed on PGlite against live fingerprints (taken 2026-12-13): 35
checks, all passing. They cover:

- no existing row, policy or cron job changes;
- a failure part-way leaves nothing behind;
- ownership and value checks hold under RLS;
- the undo restores schema, data and cron exactly.

The harness and undo are in `~/Backups/jobflow/2026-12-13-interviews-offers/`.

Tests: 32 new unit tests (`lib/companies`, `lib/interviews`, `lib/analytics`,
`lib/digest`, link-check ordering; 408 total). `e2e/interviews.spec.ts`
covers the prep sheet, round notes, an offer that doesn't move the
application, Offers, Analytics, the company page, and user B seeing none of
it.

## Known limits

- "Today" and "this week" counts use the server clock (UTC on Vercel), not
  your timezone. The date line on Overview does use your timezone.
- Pages for a missing or someone else's record show "not found" with HTTP
  200 (streamed after the shell; no data is rendered).
- Supabase security advisor: "leaked password protection" is off (an Auth
  setting in the dashboard). Everything else is clean.
- Eligibility knows about 85 countries and their main tech cities; a place
  outside that list gives "unclear" rather than a guess. Remote postings that
  don't say where remote applies are "unclear" too, and so hidden by default.
- Jobs created before provenance was recorded have `submitted_via = NULL`
  ("unknown") and follow the automatic rules in Discover.
- Closing covers Greenhouse, Lever and Ashby boards, and HN jobs through
  the daily link check (`/api/link-check`, also `pnpm check-links`). An HN post whose
  apply link is a careers page closes only if the post is deleted or marked
  filled. Jobs you add yourself and jobs on dormant boards are never marked
  closed.
- With 11 stages the board scrolls sideways at laptop widths; drag works
  between visible columns (the browser scrolls while dragging near an edge),
  and every card also has a "Move to" select.
- Agency detection reads posting text only. LinkedIn alert jobs have none, so
  an agency posting there shows as "can't tell" until you record it under
  "Who's involved". Duplicate warnings at create and move-to-Applied only
  consider jobs that already have an application.
- LinkedIn: only links and titles from alert emails or pasted URLs. JobFlow
  will not fetch LinkedIn pages (their terms and robots.txt forbid it); paste
  the description yourself.
- The grounding check is literal: it finds numbers, known technologies and
  capitalised names after "at / with / joined / for". A claim in plain words
  ("I led the team") isn't checked; read drafts before approving them.
- Résumés export through the browser's print dialog; there is no built-in
  PDF renderer. Attach the PDF you actually send.
- Prefill knows Greenhouse, Lever and Ashby forms and plain HTML forms.
  Custom widgets (Ashby's yes/no buttons, React comboboxes, location
  autocompletes) are listed as "left for you"; Workday-style multi-page
  flows aren't supported.
- Email reading is phrase-based. An email worded unusually reads as
  "other" (no suggestion), and the quote shows why a suggestion was made.
  Emails are read only from senders on the watch list, so a recruiter
  writing from an unknown personal address isn't seen until they're a
  contact.
- The Gmail script needs its own one-time setup
  (`integrations/gmail-replies/README.md`). Until then, Create Gmail
  draft waits; copying the text and "I sent it" work without it.
- Offers are compared only at exchange rates you type; taxes, contractor
  costs and cost of living aren't included.
- Analytics trusts the status history. Moving an application straight to a
  late stage counts the earlier ones as reached, and an application you
  never moved past Applied counts as "no answer yet".
- The daily digest needs its own Apps Script setup
  (`integrations/daily-digest/README.md`).
