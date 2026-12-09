# JobFlow: development notes

Architecture, decisions and progress for JobFlow, a private, single-user job
search CRM. Read this before changing anything structural.

## Principles

- **Automate discovery and organisation; never act on the user's behalf.**
  Nothing creates an application, sends an email or sends a LinkedIn message
  without an explicit click.
- **Rule-based matching, no paid AI.** Matching is deterministic TypeScript
  (regex + keyword dictionary + configurable thresholds). See "Why no AI" below.
- **Next.js owns business logic, Supabase owns data, n8n only schedules and
  connects.** The CRM must work with n8n switched off.
- **Real data only.** No mock jobs, no placeholder metrics. Unbuilt modules say
  so plainly (`components/planned-module.tsx`).

## Stack

| Layer | Choice | Notes |
| --- | --- | --- |
| App | Next.js 16.4 (App Router), React 19, TypeScript strict | Cache Components + Partial Prefetching on (scaffold default; mandatory in the next major) |
| UI | Tailwind 4, shadcn/ui (Base UI flavour), Lucide | Base UI uses `render={<Link/>}` instead of `asChild` |
| Data | Supabase Postgres + Auth, RLS on every table | Project `jobflow` (`hfnluhqgsxiusjpmliku`, ap-south-1) |
| Validation | Zod 4 | Every Server Action and the ingestion contract |
| Tests | Vitest | Matching, normalisation, dedup, inference |
| Automation | n8n (self-hosted, Docker) | Milestone 3 |
| Package manager | pnpm 10 | |

## Layout

```
app/
  (auth)/            login, signup, auth actions (allowlisted sign-up)
  auth/              /auth/callback (email confirm, PKCE), /auth/signout
  onboarding/        two-step profile + stack setup
  (app)/             signed-in shell (sidebar) and every module page
    jobs/            discover list, /new manual entry, /[id] detail, actions.ts
    settings/        profile, stack, thresholds, actions.ts
proxy.ts             session refresh + optimistic redirect (Next 16 "proxy" = old middleware)
lib/
  auth.ts            Data Access Layer: getSession / requireUser / requireOnboardedUser
  domain.ts          enums shared with the DB CHECK constraints
  matching/          dictionary.ts, extract.ts, classify.ts (pure) + service.ts (DB)
  ingestion/         schema.ts (normalized job contract), normalize.ts, infer.ts (pure) + ingest.ts (DB)
  jobs/queries.ts    list/detail/overview queries
  supabase/          server client, proxy client, generated database.types.ts
components/          shell, jobs, settings, shadcn ui/
supabase/migrations/ SQL migrations (source of truth for the schema)
```

## Key decisions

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
| applications | Created only by explicit action; one per job |
| contacts, outreach, follow_up_reminders | Milestone 4 |
| activity_log | Append-only history |
| source_configs, source_runs | Milestone 3 collection config and run logs (with idempotency keys) |

To change the schema, add a new migration file and apply it (Supabase CLI:
`supabase link --project-ref hfnluhqgsxiusjpmliku && supabase db push`), then
regenerate types into `lib/supabase/database.types.ts`
(`supabase gen types typescript --project-id hfnluhqgsxiusjpmliku > lib/supabase/database.types.ts`).

## Commands

```bash
pnpm install
cp .env.example .env.local   # then fill in
pnpm dev                     # http://localhost:3000
pnpm test                    # unit tests (matching, dedup, inference)
pnpm typecheck && pnpm lint
pnpm build && pnpm start
```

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

### Milestone 2: Job CRM (next)

Applications pipeline (Kanban + table, status history, dates, résumé version,
cover letter, salary expectation, interview and follow-up dates), "create
application" from a job, table view for jobs, remaining filters (experience,
employment type, salary, technology, date posted, company), pagination.

### Milestone 3: Automation

Source adapters (Greenhouse, Lever, Ashby, Remotive, Arbeitnow) behind one
`SourceAdapter` interface → `ingestJob`; `source_configs` UI; run logging in
`source_runs`; authenticated ingest webhook for n8n; Gmail LinkedIn-alert
parsing; n8n workflows exported to `n8n/`.

**Blocker:** Docker is not installed on this machine, so n8n can't run
locally yet. Options: install Docker Desktop or OrbStack, or use Vercel Cron
for scheduled collection (no Docker needed) and add n8n later.

### Milestone 4: Companies, contacts, outreach, follow-ups
### Milestone 5: Analytics, polish, deployment

## Known limits

- "Today" and "this week" counts use the server clock (UTC on Vercel), not
  your timezone. The date line on Overview does use your timezone.
- The Discover list shows the newest 100 matches; pagination comes in M2.
- LinkedIn: only links and titles from alert emails or pasted URLs. JobFlow
  will not fetch LinkedIn pages (their terms and robots.txt forbid it); paste
  the description yourself.
