# JobFlow

A private, single-user job search CRM. It collects job postings, sorts them
against your tech stack with deterministic rules (no paid AI), removes
duplicates, and keeps applications, contacts and outreach in one place.
Applying and sending messages always stay manual.

## Setup

```bash
pnpm install
cp .env.example .env.local    # Supabase URL + publishable key, and your email in JOBFLOW_ALLOWED_EMAILS
pnpm dev
```

Open http://localhost:3000, create your account (confirm the email), then
complete onboarding.

Supabase dashboard settings to check once:

- **Authentication → URL Configuration:** Site URL is `http://localhost:3000`
  for local use. Add your production URL and `<url>/auth/callback` when you deploy.
- **Authentication → Sign In / Providers:** after your account exists, turn off
  "Allow new users to sign up".

## Scripts

| Command | What it does |
| --- | --- |
| `pnpm dev` | Dev server |
| `pnpm test` | Unit tests (matching, dedup, inference) |
| `pnpm typecheck` | Route types + `tsc` |
| `pnpm lint` | ESLint |
| `pnpm build` | Production build |

See [DEVELOPMENT.md](DEVELOPMENT.md) for architecture, decisions and progress.
