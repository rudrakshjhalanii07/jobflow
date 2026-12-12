# JobFlow: automated discovery architecture and roadmap

Status: approved 2026-12-09. Plan of record for milestone 3 onward; it
replaces the earlier "step 3 / step 4" list in DEVELOPMENT.md. Phase 1 live
2026-12-09; phases 2 and 3 built 2026-12-10 (see DEVELOPMENT.md), including
closing postings missing from their board (`closed_at`).

## Goal

JobFlow finds opportunities for its owner. The owner evaluates, applies and
talks to people. Nobody keeps a list of companies or job boards by hand.
Manual board configuration exists only as a secondary option (paste a URL).

Hard rules:

- Never submit an application or send outreach automatically. Drafts at
  most, created on an explicit click.
- Legitimate public sources only. No LinkedIn fetching, no scraping against
  a site's terms, no paid APIs or services without the owner's approval.
- Keep the working pipeline: ingestion, dedup, matching, `/api/ingest`,
  `/api/collect`, the Greenhouse and Lever adapters, pg_cron.

## Model

```
 Opportunity sources              Expansion                     Pipeline
 HN "Who is hiring" (monthly) ─┐
 HN job posts (continuous)     ├─► jobs ─► company ─► careers page ─► ATS board ──┐
 LinkedIn alert emails (Gmail) ┘     │                               (verified)   │
                                     │                                            ▼
 Active ATS boards (Greenhouse, ◄────┼──────────── auto-activated or review queue
 Lever, Ashby), adaptive cadence     │
                                     ▼
              screen (role + eligibility) ─► store ─► dedup ─► match ─► dashboard
                                                                          │
                                         contacts ◄── company ◄───────────┘
```

Jobs feed sources and sources feed jobs. Each job names a company; each
company may resolve to an ATS board; each active board yields more jobs.

## Components

### Opportunity sources

- **HN "Who is hiring"**: the monthly thread through the public Algolia HN
  API (no key). Each top-level comment becomes a job (source `hn`, the HN
  comment as its link when no ATS link exists), a company lead, and possibly
  a contact (the author; emails written in the post). Comment HTML escapes
  slashes (`&#x2F;`): decode before extracting links. Re-check the current
  thread daily for new comments.
- **HN job posts**: the `job` tag on the same API, daily.
- **LinkedIn alert emails** via Gmail + Apps Script (POST /api/alerts/linkedin;
  the email is parsed in JobFlow, not in the script): jobs plus company-name
  leads. JobFlow never fetches LinkedIn pages.
- Deferred until the primary loop works: Remotive (terms: attribution,
  link back, max 4 calls/day, 24h delay), Common Crawl index (unreliable,
  stale), SmartRecruiters.

### Company resolver (lead → ATS board)

1. Direct ATS link in the evidence (e.g. `jobs.ashbyhq.com/<org>`).
2. Careers-page discovery: homepage → careers link → Greenhouse, Lever or
   Ashby links or embeds. Plain HTML, robots.txt respected, a few requests
   per company at most.
3. Fallback only: guess board slugs from name/domain and probe the ATS APIs
   (they answer 200 or 404).

### Verification and activation (stricter policy)

A board is **auto-activated** only when all hold (confirmed by the owner,
2026-12-09):

- the ATS board or careers page is verified, and its API returns valid,
  live postings;
- the company identity and the board's ownership are confirmed by two
  independent signals, e.g. linked from the company's own domain (or a
  direct link in an HN post by the company) AND the board's company name or
  website matches the lead;
- at least one live posting is both relevant (matches the technical
  profile) and eligible (open to the owner's location and work
  authorization). One such posting is enough.

Otherwise:

- slug guesses, single-signal identity or name mismatches → **review**;
- verified with nothing relevant and eligible → **dormant** (not collected,
  re-checked monthly);
- rejected by the owner → **rejected**, kept as a tombstone, never suggested again.

### Board lifecycle (`source_configs` changes)

- `status`: active / dormant / review / paused / rejected (replaces `enabled`).
- `board_key` such as `greenhouse:vercel`, `lever:eu:palantir`,
  `ashby:acme`: unique per user, prevents duplicate boards.
- `company_id`, `confidence`, `discovered_via` (method + evidence URL),
  `verified_at`, yield stats, `next_run_at` (adaptive cadence: productive
  boards every 2h, slow ones daily or weekly; 30 days without a relevant and
  eligible posting → dormant).

### Screening before storing

Automatically found postings that clearly fail the relevance or eligibility
screen are not stored as jobs. They are recorded as a lightweight "seen" row
(source id, canonical URL, company, title, first seen, screening reason, rule
version), used for dedup and skipped on later runs, and re-evaluated when the
profile, technologies, location preferences or rules change. Screening
history is kept, never discarded. Jobs the owner submits are never screened
out. Postings missing from their board on two
consecutive runs get `jobs.closed_at`.

### Eligibility classifier

Separate from relevance, built the same way (rules + reasons + manual override):

- structured fields first (Lever workplaceType/country/allLocations; Ashby
  isRemote/address/secondaryLocations; Greenhouse location/offices);
- then text rules ("US only", "must be authorized to work in", regions,
  time-zone overlap, "visa sponsorship available", "no sponsorship");
- output: eligible / likely / unclear / not eligible, with reasons.
- New profile fields: country of residence, countries where authorized to
  work, needs sponsorship elsewhere, relocation (where), time-zone overlap.

Eligibility rules for a profile (rule version 2):

- any location in a country where the owner is authorized to work
  (onsite, hybrid or remote) → eligible, given willingness to relocate there;
- remote open to that country, worldwide, or a region containing it → eligible;
- remote restricted to other countries → not eligible, unless the employer
  hires international contractors (Deel, employer of record, "contractors
  worldwide") and the profile takes contractor work (on by default): then
  eligible when the contractor hiring covers the owner's country, likely when
  it is open-ended;
- remote limited only by time zones ("4 hours overlap with EST") → unclear,
  never ruled out;
- onsite/hybrid elsewhere: "sponsorship available" → likely; relocation help
  without a sponsorship statement → likely ("confirm visa sponsorship"); "no
  sponsorship" or an authorization requirement → not eligible; silent → unclear;
- a board's office list or the company's headquarters alone never makes a job
  not eligible: with no other location signal it is unclear.

Each verdict also records a **route**, separate from the verdict: remote (from
home), in country (on-site/hybrid where the owner may work) or abroad
(relocation with sponsorship or relocation help).

The dashboard defaults to (highly relevant OR relevant) AND (eligible OR
likely) AND route not abroad. Review, Location unclear and Abroad have their
own tabs. Jobs the owner submits (form, pasted URL, LinkedIn URL) are always
shown. Built in Phase 1, extended for global remote work: see DEVELOPMENT.md,
"Eligibility and provenance".

### Contacts (free signals only)

HN post authors and emails written in posts; names and emails in job
postings; company team/about pages; public GitHub org members. Pattern-
guessed emails are stored as unverified leads and never presented as
verified; only check the domain's MX, never probe mailboxes. LinkedIn: a prefilled search link the owner opens. Every
contact carries source and confidence. No paid email finders.

## Daily experience

Overview: new opportunities that are relevant and open to the owner, with
reasons, eligibility, freshness, the apply link and known contacts →
shortlist / ignore / "not eligible" → "Create application" (explicit) with
checklist, résumé version, templates and contacts → "Draft outreach" makes a
Gmail draft on click, never sends → board and follow-up reminders. Weekly:
Sources health (review queue, newly active, dormant, failing).

## Roadmap

Each phase ships working and is verified against real data before the next.

1. **Eligibility**: profile fields, classifier, dashboard default, backfill
   of existing jobs. First, because auto-activation depends on it.
2. **Board lifecycle + Ashby**: `source_configs` changes, Ashby adapter
   (`api.ashbyhq.com/posting-api/job-board/<org>`), screening before
   storing, closing missing postings, yield and cadence, Sources health page.
3. **Discovery**: HN source, company resolver, `/api/discover` on a daily
   pg_cron job, the activation policy above.
4. **LinkedIn alerts via Gmail**, feeding jobs and leads.
5. **Contacts and outreach**: discovery, contacts UI, templates, Gmail
   drafts, Follow-ups page. Built 2026-12-12 as Phase 5E, together with
   5C (local form prefill that stops before Submit, with submission
   snapshots) and 5D (Gmail emails → suggested status changes, drafts
   only). See DEVELOPMENT.md.
6. **Later**: Remotive, Common Crawl, SmartRecruiters, daily digest, analytics.

## Housekeeping carried over

- The `@example.test` accounts hold test data: user A has four test
  `source_configs`, their `source_runs` and 91 collected jobs from verifying
  step 2, plus jobs left by the last e2e run. They are isolated by account
  (`profiles.is_test_account`) and kept for e2e testing; nothing is deleted
  until the owner explicitly approves a cleanup. (Destructive SQL through the
  Supabase MCP is declined in this environment.)
