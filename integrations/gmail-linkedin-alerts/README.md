# LinkedIn job alerts from Gmail

A Google Apps Script that forwards your LinkedIn job-alert emails to
JobFlow. It runs in your own Google account, reads only emails from
LinkedIn's job-alert addresses, and sends each one once to
`POST /api/alerts/linkedin`. JobFlow reads the jobs listed in the email
(title, company, location, LinkedIn job id) and screens them like any other
source. JobFlow never opens LinkedIn pages.

Free: Apps Script runs on Google's side, so it works while your laptop is off.

## What happens to each alert

- Each job is screened for relevance and for whether you can take it
  (location and work authorization).
- **Passes:** it becomes a job in JobFlow, linked to
  `linkedin.com/jobs/view/<id>`. An alert has no job description, so the
  job shows as Review unless its title names part of your stack. Paste the
  description into the job to have it matched properly.
- **Clearly fails** (a sales title, or US-only): it is kept out of your jobs
  and recorded as screened, the same as postings found on job boards.
- **The company is hiring engineers:** it becomes a lead. Discovery then
  looks for the company's own job board. A board found only by guessing its
  name can reach the Sources review queue, never straight to collecting.
- **What isn't kept:** the email itself (its links can carry LinkedIn
  sign-in tokens). JobFlow stores only the job's clean LinkedIn address.

## Setup (once, about 5 minutes)

1. Set up job alerts on LinkedIn if you haven't (Jobs → search → "Set
   alert"), delivered by email.
2. Open <https://script.google.com> → **New project**. Name it "JobFlow
   alerts".
3. Replace the contents of `Code.gs` with this folder's `Code.gs`. Save.
4. **Project Settings** (gear icon) → **Script properties** → add:
   - `JOBFLOW_URL`: `https://jobflow-omega-taupe.vercel.app`
   - `JOBFLOW_SECRET`: the value of `INGEST_WEBHOOK_SECRET` (in
     `.env.local`, or Vercel → Project → Settings → Environment Variables).
5. Back in the editor, choose **preview** in the function list → **Run**.
   Google asks you to allow access to Gmail and to external requests: allow
   it. (It shows "Google hasn't verified this app": that's normal for your
   own script. Choose Advanced → Go to JobFlow alerts.)
6. Read the log. Each alert lists its jobs as `KEEP` or `drop`, with the
   reason. **Nothing is stored by preview.** If an alert shows
   "No job found in the email", run **sampleForDebugging** and share its
   log (links in it are cut to their path, so it holds no sign-in tokens).
7. When the preview looks right, run **install**. From then on
   **sendNew** runs every hour and sends alerts from the last 3 days that
   weren't sent yet. Sent emails get the Gmail label `JobFlow/sent`.

To stop: run **uninstall**.

## Notes

- Senders read: `jobalerts-noreply@linkedin.com`,
  `jobs-noreply@linkedin.com`, `jobs-listings@linkedin.com`. JobFlow
  checks the sender again and ignores anything else.
- An email sent twice is harmless: JobFlow treats each Gmail message id
  once, and the same job from two alerts is stored once.
- If JobFlow is unreachable, nothing is marked sent; the next hour retries.
- Changing the secret: update `JOBFLOW_SECRET` here too.
