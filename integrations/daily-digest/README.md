# Daily digest email

A Google Apps Script that emails you one JobFlow summary a day:

- interviews in the next two days;
- offers whose answer date is within three days;
- follow-ups due today or overdue (applications and outreach);
- emails waiting for your decision on **Email updates** (a suggested move,
  or which application an email is about);
- new jobs for you since the last digest (Discover's default view: relevant,
  open to you, not abroad), up to 15 listed;
- jobs the daily Hacker News link check closed or reopened.

Each line links to the page in JobFlow. On a day with nothing new, no email
is sent (set `DIGEST_SEND_EMPTY` to `true` to get one anyway).

**It only ever emails you.** The recipient is the Google account the script
runs as (`Session.getEffectiveUser()`), never an address from JobFlow or a
setting. It sends nothing else, and JobFlow's answer is read-only: building
the digest changes nothing.

Free: Apps Script runs on Google's side, so it works while your laptop is off.

## Setup (once, about 3 minutes)

Use a **new project**, not the Gmail replies one: that script promises it
never sends, and keeping the digest's one send call in its own project
keeps that promise easy to check.

1. Open <https://script.google.com> → **New project** → name it
   "JobFlow digest". Replace `Code.gs` with this folder's `Digest.gs`. Save.
2. **Project Settings**:
   - set the **Time zone** to yours (e.g. Asia/Kolkata), since the digest
     hour follows it;
   - under **Script properties**, add `JOBFLOW_URL`
     (`https://jobflow-omega-taupe.vercel.app`) and `JOBFLOW_SECRET` (the
     deployment's `INGEST_WEBHOOK_SECRET`). Optional: `DIGEST_HOUR` (0–23,
     default 8) and `DIGEST_SEND_EMPTY` (`true`).
3. Choose **digestPreview** → **Run**. Google asks for access to external
   requests and to send email as you: allow it. ("Google hasn't verified
   this app" is normal for your own script: Advanced → Go to the project.)
   The log shows the digest. **Preview sends nothing.**
4. Optional: **digestSendNow** sends one now, to check how it looks.
5. Run **digestInstall**. From then on **digestRun** sends it every day
   around `DIGEST_HOUR`.

To stop: run **digestUninstall**.

## Notes

- "New" means since the last digest that went out (kept in the script's
  properties), at most 7 days back. The first one covers the last 24 hours.
- If JobFlow is unreachable, nothing is sent and the next run covers the gap.
- Changing the secret: update `JOBFLOW_SECRET` here too.
