# JobFlow

A self-hosted job search CRM for one person. Add the postings you find, and
JobFlow sorts them against your tech stack, catches duplicates, and tracks
every application from first look to offer.

It never acts for you. Nothing applies to a job, sends an email or messages
anyone without your explicit click.

![Applications board](docs/screenshots/applications-board.png)

## What it does

- **Matches jobs to your stack, without AI.** Rule-based and explainable:
  about 75 technologies with aliases and guards (React vs React Native, Java
  vs JavaScript, Go only when it means the language), "nice to have"
  detection and thresholds you can tune. Each job shows why it got its
  category, and you can override it.
- **Catches duplicates.** The same posting from two sources, or pasted
  twice, is recognised by source id, by cleaned-up URL (tracking parameters
  and LinkedIn link variants removed) or by company, title and location.
- **Filters and sorts.** Relevance, status, workplace, employment type, your
  experience, minimum pay, technologies (all of), date posted, company and
  source, in a list or a sortable table, with server-side paging.
- **Tracks applications.** A Kanban board and a table over the same data.
  Statuses are yours to rename, reorder or extend. Each application keeps
  its applied date, résumé version, salary expectation, cover letter, notes,
  interview and follow-up dates, and a status history the database writes
  itself.

![Jobs table](docs/screenshots/jobs-table.png)

## You run your own copy

There is no hosted service. Each person deploys their own JobFlow and owns
their data and their bill. For personal use the free tiers are usually
enough:

- **Supabase** (database and sign-in): free tier.
- **Vercel** (hosting, optional): Hobby plan. Or run it on your own machine.

JobFlow is single-user by design. Sign-up is limited to the emails you list,
and every table is protected by row-level security, so one deployment can
never read another person's data.

## Set up

You need Node.js 22+, pnpm 10 and the [Supabase CLI](https://supabase.com/docs/guides/local-development/cli/getting-started).

1. **Create a Supabase project** at [supabase.com](https://supabase.com).
2. **Install and configure:**

   ```bash
   pnpm install
   cp .env.example .env.local
   ```

   In `.env.local`, set `NEXT_PUBLIC_SUPABASE_URL` and
   `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` (Project Settings → API), and put
   your own email in `JOBFLOW_ALLOWED_EMAILS`.
3. **Create the database:**

   ```bash
   supabase login
   supabase link --project-ref <your-project-ref>
   supabase db push
   ```

   `link` asks for the database password you chose when creating the project.
4. **Run it:**

   ```bash
   pnpm dev
   ```

   Open http://localhost:3000, create your account, confirm the email, then
   complete onboarding (your profile and your stack).
5. **Lock it down in the Supabase dashboard:**
   - Authentication → URL Configuration: set the Site URL to
     `http://localhost:3000` (or your production URL once deployed), and add
     `http://localhost:3000/**` and `<production url>/**` to Redirect URLs.
     Without them, confirmation and password-reset links fall back to the
     Site URL and lose where they were going.
   - Authentication → Sign In / Providers: once your account exists, turn
     off "Allow new users to sign up".

To deploy, import the repository into Vercel, add the same three environment
variables, and add your Vercel URL to Supabase's URL configuration.

### Automatic collection (optional)

JobFlow can check Greenhouse and Lever job boards every two hours, even
while your laptop is off: Supabase's `pg_cron` calls your deployment's
`/api/collect`, which fetches each board and adds what's new.

1. On Vercel, set `SUPABASE_SECRET_KEY`, `JOBFLOW_OWNER_USER_ID` (your auth
   user id) and `INGEST_WEBHOOK_SECRET` (`openssl rand -hex 32`); see
   `.env.example`.
2. In the Supabase SQL editor, tell the schedule where to call:

   ```sql
   select vault.create_secret('https://<your-app>.vercel.app/api/collect', 'jobflow_collect_url');
   select vault.create_secret('<your INGEST_WEBHOOK_SECRET>', 'jobflow_ingest_secret');
   ```
3. Add the boards you want (the name is the part after
   `job-boards.greenhouse.io/` or `jobs.lever.co/`):

   ```sql
   insert into public.source_configs (user_id, source_type, name, config) values
     ((select id from auth.users where email = 'you@example.com'), 'greenhouse', 'Vercel', '{"board": "vercel"}'),
     ((select id from auth.users where email = 'you@example.com'), 'lever', 'Palantir', '{"site": "palantir", "companyName": "Palantir"}');
   ```

Each run is logged in `source_runs`. To run it now:
`curl -X POST https://<your-app>/api/collect -H "Authorization: Bearer $INGEST_WEBHOOK_SECRET" -d '{"wait":true}'`.

## Tests

```bash
pnpm test        # unit tests: matching, dedup, inference, list state, application rules
pnpm typecheck
pnpm lint
pnpm build
```

The browser tests (`pnpm build && pnpm test:e2e`) drive Google Chrome
against your Supabase project as two dedicated test users. Create them in
the dashboard (Authentication → Add user, auto-confirm) with `@example.test`
addresses, and add their credentials to `.env.local`:

```
E2E_A_EMAIL=e2e-a@example.test
E2E_A_PASSWORD=...
E2E_B_EMAIL=e2e-b@example.test
E2E_B_PASSWORD=...
```

Before each run, the tests delete those two users' own jobs and custom
statuses, signed in as each of them. They refuse to run with any account
that isn't `@example.test`.

## Status

| Milestone | |
| --- | --- |
| 1. Foundation: auth, onboarding, matching, dedup, manual entry | Done |
| 2. Job CRM: applications pipeline, filters, table views, pagination | Done |
| 3. Automatic collection: Greenhouse, Lever, Ashby, Workable, Recruitee, Personio, HN, LinkedIn alert emails; daily HN link check | Done |
| 4. Companies, contacts, outreach drafts, follow-up reminders | Done |
| 5. Interviews and offers, analytics, daily digest email | Done |

Architecture, decisions and known limits are in [DEVELOPMENT.md](DEVELOPMENT.md).

## Stack

Next.js 16 (App Router), React 19, TypeScript, Tailwind 4, shadcn/ui,
Supabase (Postgres, Auth, RLS), Zod, Vitest, Playwright.

## Licence

[MIT](LICENSE)
