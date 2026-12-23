# JobFlow

A self-hosted job search CRM for one person. JobFlow finds postings on
public job boards and Hacker News, sorts them against your tech stack,
catches duplicates, and tracks every application from first look to offer.

It never acts for you. Nothing applies to a job, sends an email or messages
anyone without your explicit click. The matching, the email reading and the
check on your drafts are rules, not an AI model, and each result shows the
rule or phrase behind it.

![Applications board](docs/screenshots/applications-board.png)

## What it does

- **Matches jobs to your stack, without AI.** Rule-based and explainable:
  about 75 technologies with aliases and guards (React vs React Native, Java
  vs JavaScript, Go only when it means the language), "nice to have"
  detection and thresholds you can tune. Each job shows why it got its
  category, and you can override it.
- **Finds jobs on its own.** It reads Hacker News "Who is hiring" threads
  and job posts, follows each company to its careers page, and collects
  from Greenhouse, Lever, Ashby, Workable, Recruitee and Personio boards it
  has verified. Uncertain boards wait for your review on **Sources**. Each
  job is screened for relevance and for whether you can take it (location
  and work authorization). LinkedIn alert emails can be forwarded in too;
  JobFlow never fetches LinkedIn pages.
- **Catches duplicates.** The same posting from two sources, or pasted
  twice, is recognised by source id, by cleaned-up URL (tracking parameters
  and LinkedIn link variants removed) or by company, title and location.
- **Treats recruiter postings as real jobs.** Agency involvement is read
  from the posting, never guessed from the company name. The employer and
  the agency are kept apart, an undisclosed client stays undisclosed, and
  you're warned before applying to the same role twice through different
  agencies. Agency jobs are ranked like any other.
- **Filters and sorts.** Relevance, status, workplace, city (a metro takes
  in its other names and satellite towns: Bangalore is Bengaluru, Navi Mumbai
  is Mumbai, Gurugram is Delhi NCR), employment type, your
  experience, minimum pay, technologies (all of), date posted, company and
  source, in a list or a sortable table, with server-side paging.
- **Tracks applications.** A Kanban board and a table over the same data.
  Statuses are yours to rename, reorder or extend. Each application keeps
  its applied date, résumé version, salary expectation, cover letter, notes,
  interview and follow-up dates, and a status history the database writes
  itself.
- **Writes nothing it can't source.** An experience library of your roles,
  projects and approved answers feeds tailored résumés (printable to PDF),
  cover letters and outreach drafts. Every draft is checked against the
  library: numbers, technologies or years of experience it can't trace are
  blocked until you decide. Keep a base résumé per kind of role (product,
  full stack, backend…) and a new application starts with the one that
  fits the job's title, with the words that decided it; you can change it.
- **Fills forms, never submits.** `pnpm prefill <application id>` opens the
  application form in your own Chrome, fills what it knows from approved
  material and stops. It never presses Submit, ticks consent boxes or
  answers demographic questions. When you submit, it keeps a snapshot of
  what the form held.
- **Reads the replies.** A Gmail script forwards emails about your
  applications. JobFlow reads each one (received, rejection, interview,
  assessment, offer) and suggests moving the application; nothing moves
  until you accept. Outreach becomes a Gmail draft you send yourself.
- **Keeps the rest of the search.** Companies, contacts, follow-up
  reminders, interviews, offers with their answer dates, analytics on your
  pipeline, and a daily digest email of what changed.

![Jobs table](docs/screenshots/jobs-table.png)

![An application with its interviews, notes and materials](docs/screenshots/application-detail.png)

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

JobFlow can find and collect jobs while your laptop is off. Supabase's
`pg_cron` calls your deployment on a schedule:

- `/api/collect` every two hours: fetches each active board and adds
  what's new, and closes postings that left their board;
- `/api/discover` daily: reads Hacker News hiring posts, resolves each
  company to its careers page and job board, and activates the boards it
  can verify (the rest wait on **Sources**);
- a daily check of Hacker News apply links, which closes jobs whose link
  is gone.

1. On Vercel, set `SUPABASE_SECRET_KEY`, `JOBFLOW_OWNER_USER_ID` (your auth
   user id) and `INGEST_WEBHOOK_SECRET` (`openssl rand -hex 32`); see
   `.env.example`.
2. In the Supabase SQL editor, tell the schedule where to call:

   ```sql
   select vault.create_secret('https://<your-app>.vercel.app/api/collect', 'jobflow_collect_url');
   select vault.create_secret('<your INGEST_WEBHOOK_SECRET>', 'jobflow_ingest_secret');
   ```
3. Optionally, add boards by hand (the name is the part after
   `job-boards.greenhouse.io/` or `jobs.lever.co/`):

   ```sql
   insert into public.source_configs (user_id, source_type, name, config) values
     ((select id from auth.users where email = 'you@example.com'), 'greenhouse', 'Vercel', '{"board": "vercel"}'),
     ((select id from auth.users where email = 'you@example.com'), 'lever', 'Palantir', '{"site": "palantir", "companyName": "Palantir"}');
   ```

Each run is logged in `source_runs`. To run collection now:
`curl -X POST https://<your-app>/api/collect -H "Authorization: Bearer $INGEST_WEBHOOK_SECRET" -d '{"wait":true}'`.
`pnpm discover` runs discovery from your machine (a dry run unless you
pass `--write`).

### Gmail and the daily digest (optional)

Three Google Apps Scripts run in your own Google account, free, and talk to
your deployment. Each folder has its own setup steps:

- [`integrations/gmail-linkedin-alerts`](integrations/gmail-linkedin-alerts/README.md):
  forwards LinkedIn job-alert emails, screened like any other source.
- [`integrations/gmail-replies`](integrations/gmail-replies/README.md):
  forwards emails about your applications and creates the Gmail drafts you
  ask for. It has no send call.
- [`integrations/daily-digest`](integrations/daily-digest/README.md):
  emails you, and only you, one summary a day.

## Tests

```bash
pnpm test        # unit tests: matching, dedup, screening, collectors, materials, email reading, digest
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
