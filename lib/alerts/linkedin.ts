// LinkedIn job-alert emails, forwarded from the owner's Gmail by an Apps
// Script (integrations/gmail-linkedin-alerts). JobFlow reads only what is
// in the email: each job's LinkedIn id, title, company and location. It
// never fetches LinkedIn pages (their terms and robots.txt forbid it).
// Pure; tested in linkedin.test.ts.
//
// An alert lists jobs as blocks: title, company, location, sometimes extra
// lines ("Actively recruiting", "Easy Apply", pay), then a link to
// linkedin.com/comm/jobs/view/<id>/?tracking... The plain-text part is read
// first (most stable); the HTML part is the fallback.

import { decodeEntities } from "@/lib/discovery/ats";
import type { NormalizedJobInput } from "@/lib/ingestion/schema";

export type AlertEmail = {
  /** Gmail message id. */
  id: string;
  from: string;
  subject: string;
  /** When Gmail received it (ISO 8601). */
  date: string;
  text?: string;
  html?: string;
};

export type AlertJob = {
  linkedinId: string;
  title: string;
  company: string;
  location?: string;
  /** Pay as the alert wrote it ("₹20L-₹30L/yr"), kept as text. */
  pay?: string;
  /** Lines the alert added about the job ("Actively recruiting", "Easy Apply"). */
  notes: string[];
};

/** Senders LinkedIn uses for job alerts. Anything else is not read. */
export function isLinkedInAlert(email: Pick<AlertEmail, "from">): boolean {
  const address = (email.from.match(/<([^>]+)>/)?.[1] ?? email.from).trim().toLowerCase();
  return /^(jobalerts-noreply|jobs-noreply|jobs-listings)@linkedin\.com$/.test(address);
}

/** The job id in a LinkedIn job link (/jobs/view/<id>, /comm/jobs/view/<id>, ?currentJobId=<id>). */
export function linkedinJobId(url: string): string | null {
  let u: URL;
  try {
    u = new URL(decodeEntities(url.trim()));
  } catch {
    return null;
  }
  if (!/(^|\.)linkedin\.com$/i.test(u.hostname)) return null;
  const fromPath = u.pathname.match(/\/jobs\/view\/(?:[^/]*?-)?(\d{6,})/)?.[1];
  const id = fromPath ?? u.searchParams.get("currentJobId");
  return id && /^\d{6,}$/.test(id) ? id : null;
}

export function linkedinJobUrl(id: string): string {
  return `https://www.linkedin.com/jobs/view/${id}`;
}

/** Lines LinkedIn adds to a job card that are not its title, company or location. */
const NOTE =
  /^(actively recruiting|actively hiring|easy apply|promoted|be an early applicant|early applicant|top applicant|new|reposted.*|viewed|applied|in your network|fast growing|hiring|\d+ (school |company )?alum(ni|nus|na)?( works? here)?|\d+ connections?( works? here)?|\d+\+? applicants?|over \d+ applicants|apply with resume.*|your profile matches.*|.*matches your (skills|preferences|job preferences).*|\d+ (seconds?|minutes?|hours?|days?|weeks?|months?) ago|just now|response insights.*|\d+% match|.*recently posted.*|.*\b(actively hiring|actively recruiting|is hiring|are hiring|hiring now|response rate|responds? (quickly|within).*|works? here|school alumni?|company alumni?)\b.*)$/i;
const PAY = /([$€£₹]|\b(usd|eur|gbp|inr)\b)\s?\d|\d\s?(k|l|lpa|lakh)\b.*\/(yr|year|mo|month|hr|hour)|\/(yr|hr|mo)\b|\bper (year|hour|month|annum)\b/i;
/** Lines that are the alert's own text, not a job's. */
const CHROME =
  /^(your job alert for .*|\d+\+? new jobs? (match|matches).*|new jobs? (match|matches).*|jobs? you may be interested in|see all jobs.*|view all jobs.*|unsubscribe.*|manage (your )?(job )?alerts?.*|this email was intended for.*|learn why we included this.*|you are receiving.*|©.*|linkedin corporation.*|help:?.*|get the new linkedin.*|\S+@\S+|.*(app store|google play).*)$/i;
const LINK_LINE = /^(?:view job|apply|view|see job|see more)?\s*:?\s*(https?:\/\/\S+)\s*$/i;
const SEPARATOR = /^[-–—_=*·•\s]{5,}$/;

function clean(line: string): string {
  return line.replace(/ /g, " ").replace(/\s+/g, " ").trim();
}

/**
 * Turn a card's lines into a job. `from`: in plain text the card is the
 * block's last lines (the alert's own header can come first); in HTML it
 * starts at the job's first link, so it is the first lines.
 */
function cardToJob(id: string, lines: string[], from: "end" | "start"): AlertJob | null {
  const notes: string[] = [];
  let pay: string | undefined;
  const core: string[] = [];
  for (const raw of lines) {
    const line = clean(raw);
    if (!line || CHROME.test(line) || /^https?:\/\//i.test(line)) continue;
    if (NOTE.test(line)) notes.push(line);
    else if (PAY.test(line) && core.length >= 2) pay ??= line;
    else core.push(line);
  }
  // "Acme · Bengaluru, Karnataka, India" on one line.
  const expanded = core.flatMap((l, i) => (i > 0 && / [·•|] /.test(l) ? l.split(/ [·•|] /).map(clean) : [l]));
  const card = from === "end" ? (expanded.length > 3 ? expanded.slice(-3) : expanded) : expanded.slice(0, 3);
  const [title, company, location] = card;
  if (!title || !company) return null;
  return { linkedinId: id, title, company, ...(location ? { location } : {}), ...(pay ? { pay } : {}), notes };
}

/** Jobs in the plain-text part. Pure. */
export function jobsFromText(text: string): AlertJob[] {
  const jobs: AlertJob[] = [];
  let block: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = clean(raw);
    if (SEPARATOR.test(line)) {
      block = [];
      continue;
    }
    const link = line.match(LINK_LINE)?.[1];
    const id = link ? linkedinJobId(link) : null;
    if (id) {
      const job = cardToJob(id, block, "end");
      if (job) jobs.push(job);
      block = [];
      continue;
    }
    if (link) continue; // another link (unsubscribe, settings): not part of a card
    if (line) block.push(line);
  }
  return jobs;
}

const TYPOGRAPHY: Record<string, string> = { middot: "·", bull: "•", ndash: "–", mdash: "—", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", hellip: "…", "amp;middot": "·" };

/** Block-level HTML to lines of text. */
function htmlLines(html: string): string[] {
  return decodeEntities(
    html
      .replace(/<(script|style|head)[\s\S]*?<\/\1>/gi, " ")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/(p|div|td|tr|li|h[1-6]|table|a)>/gi, "\n")
      .replace(/<[^>]+>/g, " ")
      // Typography entities email HTML uses that decodeEntities leaves alone.
      .replace(/&(middot|bull|ndash|mdash|rsquo|lsquo|rdquo|ldquo|hellip|amp;middot);/gi, (_, e: string) => TYPOGRAPHY[e.toLowerCase()] ?? " "),
  )
    .split("\n")
    .map(clean)
    .filter(Boolean);
}

/**
 * Jobs in the HTML part: the HTML is cut at the first link to each job; the
 * piece up to the next job holds its card (title link, company, location).
 * Pure.
 */
export function jobsFromHtml(html: string): AlertJob[] {
  const anchors = [...html.matchAll(/<a\b[^>]*\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')[^>]*>/gi)]
    .map((m) => ({ at: m.index ?? 0, id: linkedinJobId(m[1] ?? m[2] ?? "") }))
    .filter((a): a is { at: number; id: string } => a.id !== null);
  const starts: { at: number; id: string }[] = [];
  for (const a of anchors) if (!starts.some((s) => s.id === a.id)) starts.push(a);
  const jobs: AlertJob[] = [];
  starts.forEach((s, i) => {
    const piece = html.slice(s.at, starts[i + 1]?.at ?? html.length);
    // Only the card itself: a later "View job" button or the footer adds nothing.
    const lines = htmlLines(piece).filter((l) => !/^(view job|apply( now)?|see job|view)$/i.test(l));
    const job = cardToJob(s.id, lines.slice(0, 8), "start");
    if (job) jobs.push(job);
  });
  return jobs;
}

/** Every job in an alert, by LinkedIn id (text first, HTML for anything the text missed). Pure. */
export function parseLinkedInAlert(email: Pick<AlertEmail, "text" | "html">): { jobs: AlertJob[]; problems: string[] } {
  const problems: string[] = [];
  const byId = new Map<string, AlertJob>();
  for (const job of email.text ? jobsFromText(email.text) : []) if (!byId.has(job.linkedinId)) byId.set(job.linkedinId, job);
  for (const job of email.html ? jobsFromHtml(email.html) : []) if (!byId.has(job.linkedinId)) byId.set(job.linkedinId, job);
  if (byId.size === 0) problems.push("No job found in the email");
  const jobs = [...byId.values()].filter((j) => {
    if (j.title.length > 300 || j.company.length > 200) {
      problems.push(`Job ${j.linkedinId}: title or company too long to be real`);
      return false;
    }
    return true;
  });
  return { jobs, problems };
}

/** One alert job in the normalized ingestion shape. Pure. */
export function alertJobToNormalized(job: AlertJob, email: Pick<AlertEmail, "id" | "subject" | "date">): NormalizedJobInput {
  const url = linkedinJobUrl(job.linkedinId);
  return {
    source: "linkedin_email",
    externalId: job.linkedinId,
    title: job.title,
    companyName: job.company,
    location: job.location?.slice(0, 300),
    sourceUrl: url,
    applyUrl: url,
    metadata: {
      alert: email.subject.slice(0, 200),
      gmailMessageId: email.id,
      receivedAt: email.date,
      ...(job.pay ? { pay: job.pay } : {}),
      ...(job.notes.length ? { notes: job.notes } : {}),
    },
    raw: { linkedinId: job.linkedinId, title: job.title, company: job.company, location: job.location ?? null, pay: job.pay ?? null, notes: job.notes },
  };
}
