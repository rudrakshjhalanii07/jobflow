# Application emails and Gmail drafts

A Google Apps Script that connects Gmail to JobFlow's applications and
outreach. It runs in your own Google account, every 15 minutes, and does
three things:

1. **Reads application emails.** It asks JobFlow which senders matter and
   forwards only their emails. The list covers the companies and people
   you applied to or wrote to, ATS and assessment senders (Greenhouse,
   Lever, Ashby, HackerRank…) and your companies' names in subjects.
   JobFlow matches each email to an application and reads it: received,
   rejection, interview, assessment, offer or reply. When an email would
   move the application forward, JobFlow **suggests** the move on
   **Email updates**. Nothing moves until you accept it.
2. **Creates Gmail drafts.** It creates the drafts you asked for in
   JobFlow: approved outreach, after you press "Create Gmail draft". **It
   never sends.** This file has no send call. Open Gmail → Drafts, read the
   draft, and send it yourself.
3. **Notices when you sent a draft.** JobFlow then marks the outreach as
   sent and schedules a follow-up (Settings → Application pipeline). A
   deleted draft puts the outreach back to Approved, so you can ask again.

Free: Apps Script runs on Google's side, so it works while your laptop is off.

## What leaves Gmail, and what JobFlow keeps

- The script decides what to forward **inside your Google account**. It
  forwards an email only when the sender's address or domain is on the
  watch list, the thread is one JobFlow already follows, or the subject
  names one of your companies. Everything else stays in Gmail.
- For a forwarded email: the sender, subject, date, Gmail ids and at most
  20,000 characters of plain text. No attachments, no HTML.
- JobFlow keeps a **snippet of up to 300 characters** of a matched email,
  never the whole email. An email it can't match to an application or
  outreach is dropped, not stored.
- A person who writes to you about an application (not a no-reply robot or
  an ATS) is offered as a contact. Saving it is your click.

## Setup (once, about 5 minutes)

You can add this to the project that already runs the LinkedIn alerts
script (the two files share the script properties), or make a new one.

1. Open <https://script.google.com> and open **JobFlow alerts**, or make a
   **New project** called "JobFlow mail".
2. **+** next to Files → **Script** → name it `Replies` → paste this
   folder's `Replies.gs`. Save.
3. New project only: **Project Settings** → **Script properties** → add
   `JOBFLOW_URL` (`https://jobflow-omega-taupe.vercel.app`) and
   `JOBFLOW_SECRET` (the deployment's `INGEST_WEBHOOK_SECRET`).
4. Choose **mailPreview** in the function list → **Run**. Google asks for
   access to Gmail (read, labels, drafts) and to external requests: allow
   it. ("Google hasn't verified this app" is normal for your own script:
   Advanced → Go to the project.)
5. Read the log. Each watched email shows as `MATCH` (with its kind, how it
   was matched and the suggestion) or `skip`. **Preview stores nothing and
   creates no draft.**
6. When it looks right, run **mailInstall**. From then on **mailSync** runs
   every 15 minutes over the last 2 days of mail. Emails JobFlow matched get
   the Gmail label `JobFlow/read`.

To stop: run **mailUninstall**.

## Notes

- Each Gmail message is sent once (ids kept for 14 days) and stored once
  (JobFlow refuses a second copy).
- If JobFlow is unreachable, nothing is marked as read; the next run retries.
- A draft for an outreach that answers an email (Reply in JobFlow) is
  created as a reply in that Gmail thread; others are new emails to the
  contact's address.
- Changing the secret: update `JOBFLOW_SECRET` here too.
