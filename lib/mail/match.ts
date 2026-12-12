// Which application (or outreach) an email belongs to. Pure. Never guesses:
// when two applications fit equally, the email is kept unlinked and the
// candidates are shown, so the owner picks.

import type { MailKind } from "./classify";

/** Sending domains of applicant-tracking systems and assessment tools. Their mail names the company in the text. */
export const ATS_MAIL_DOMAINS = [
  "greenhouse.io",
  "greenhouse-mail.io",
  "lever.co",
  "hire.lever.co",
  "ashbyhq.com",
  "workablemail.com",
  "workable.com",
  "smartrecruiters.com",
  "recruitee.com",
  "personio.de",
  "personio.com",
  "myworkday.com",
  "workday.com",
  "icims.com",
  "jobvite.com",
  "bamboohr.com",
  "breezy.hr",
  "teamtailor.com",
  "hackerrank.com",
  "hackerearth.com",
  "codility.com",
  "codesignal.com",
  "testgorilla.com",
  "calendly.com",
  "wellfound.com",
  "instahyre.com",
  "naukri.com",
  "cutshort.io",
] as const;

/** Personal-mail domains: never a company's domain. */
export const FREEMAIL_DOMAINS = new Set([
  "gmail.com",
  "googlemail.com",
  "outlook.com",
  "hotmail.com",
  "live.com",
  "yahoo.com",
  "yahoo.co.in",
  "icloud.com",
  "me.com",
  "proton.me",
  "protonmail.com",
  "aol.com",
  "rediffmail.com",
  "zoho.com",
  "gmx.com",
  "hey.com",
]);

/** "Jane Doe <jane@acme.com>" → { name: "Jane Doe", email: "jane@acme.com" }. */
export function parseAddress(raw: string): { name: string | null; email: string } | null {
  const angle = /^\s*"?([^"<]*?)"?\s*<([^>\s]+@[^>\s]+)>\s*$/.exec(raw);
  const email = (angle ? angle[2] : raw.trim()).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return null;
  const name = angle?.[1]?.trim() || null;
  return { name: name && !name.includes("@") ? name : null, email };
}

export function domainOf(email: string): string {
  return email.slice(email.lastIndexOf("@") + 1).toLowerCase();
}

/** Registrable-ish domain: "mail.acme.co.in" → "acme.co.in", "eu.greenhouse.io" → "greenhouse.io". */
export function baseDomain(domain: string): string {
  const parts = domain.toLowerCase().replace(/\.$/, "").split(".");
  if (parts.length <= 2) return parts.join(".");
  const twoLevel = /^(co|com|org|net|ac|gov|edu)$/.test(parts[parts.length - 2]) && parts[parts.length - 1].length === 2;
  return parts.slice(twoLevel ? -3 : -2).join(".");
}

/** A website or domain as stored on a company → its base domain, or null. */
export function websiteDomain(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const host = new URL(/^https?:\/\//i.test(value) ? value : `https://${value}`).hostname;
    const base = baseDomain(host.replace(/^www\./, ""));
    return base.includes(".") && !FREEMAIL_DOMAINS.has(base) ? base : null;
  } catch {
    return null;
  }
}

export function isAtsDomain(domain: string): boolean {
  const base = baseDomain(domain);
  return ATS_MAIL_DOMAINS.some((d) => base === baseDomain(d));
}

/** Addresses that are an inbox or a robot, not a person you can write to. */
export function isRobotAddress(email: string): boolean {
  const local = email.slice(0, email.indexOf("@"));
  return /^(no-?reply|do-?not-?reply|donotreply|notifications?|mailer|bounce|alerts?|system|support|info|hello|careers?|jobs|recruiting|talent|hiring|hr|team|admin|apply|applications?)([._+-].*)?$/i.test(local);
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Does `name` appear in `text` as whole words? Short or generic names don't count. */
export function mentionsName(text: string, name: string): boolean {
  const n = name.trim();
  if (n.length < 3 || /^(the|inc|ltd|llc|labs?|tech|group|global|company|careers?|jobs|remote|team)$/i.test(n)) return false;
  return new RegExp(`(^|[^\\p{L}\\p{N}])${escape(n)}($|[^\\p{L}\\p{N}])`, "iu").test(text);
}

export type MailCandidate = {
  applicationId: string;
  jobTitle: string;
  /** Employer, agency and posting company names (as shown, not normalised). */
  names: string[];
  /** Base domains of the employer and agency. */
  domains: string[];
  /** Emails of the recruiter and other contacts linked to this application. */
  contactEmails: string[];
  /** Gmail threads already linked to this application. */
  threadIds: string[];
  /** Open applications win ties against closed ones only when nothing else separates them. */
  closed: boolean;
};

export type OutreachThread = { outreachId: string; threadId: string; applicationId: string | null; contactId: string | null; toEmail: string | null };

export type MailMatch = {
  applicationId: string | null;
  outreachId: string | null;
  by: "thread" | "outreach" | "contact" | "domain" | "name" | null;
  candidates: string[];
  reasons: string[];
};

const words = (s: string) =>
  new Set(
    s
      .toLowerCase()
      .split(/[^\p{L}\p{N}+#.]+/u)
      .filter((w) => w.length > 2 && !/^(and|the|for|with|senior|junior|sr|jr|lead|staff|remote|india|full|time|role)$/.test(w)),
  );

/** Several applications at one company: the one whose job title the email names. */
function byTitle(cands: MailCandidate[], text: string): MailCandidate[] {
  if (cands.length < 2) return cands;
  const t = text.toLowerCase();
  const scored = cands.map((c) => {
    const ws = [...words(c.jobTitle)];
    const hits = ws.filter((w) => t.includes(w)).length;
    return { c, score: ws.length ? hits / ws.length : 0, full: t.includes(c.jobTitle.toLowerCase()) };
  });
  const full = scored.filter((s) => s.full);
  if (full.length === 1) return [full[0].c];
  const best = Math.max(...scored.map((s) => s.score));
  if (best < 0.6) return cands;
  const top = scored.filter((s) => s.score === best);
  return top.length === 1 ? [top[0].c] : cands;
}

function settle(cands: MailCandidate[], text: string, by: MailMatch["by"], reason: string): MailMatch {
  let pick = byTitle(cands, text);
  if (pick.length > 1) {
    const open = pick.filter((c) => !c.closed);
    if (open.length === 1) pick = open;
  }
  if (pick.length === 1) return { applicationId: pick[0].applicationId, outreachId: null, by, candidates: [], reasons: [reason] };
  return { applicationId: null, outreachId: null, by, candidates: pick.map((c) => c.applicationId), reasons: [`${reason}, but ${pick.length} applications fit`] };
}

/**
 * Links an email to an application, strongest evidence first: a thread
 * already linked, an outreach thread, a known contact, the company's own
 * domain, then the company's name in an ATS email (or anywhere in the subject).
 */
export function matchMail(
  mail: { fromEmail: string; threadId: string; subject: string; text: string },
  candidates: MailCandidate[],
  outreach: OutreachThread[],
): MailMatch {
  const none: MailMatch = { applicationId: null, outreachId: null, by: null, candidates: [], reasons: [] };
  const text = `${mail.subject}\n${mail.text.slice(0, 4000)}`;

  const thread = candidates.filter((c) => c.threadIds.includes(mail.threadId));
  if (thread.length === 1) return { applicationId: thread[0].applicationId, outreachId: null, by: "thread", candidates: [], reasons: ["Same email thread as earlier mail about this application"] };

  const out = outreach.find((o) => o.threadId === mail.threadId);
  if (out) return { applicationId: out.applicationId, outreachId: out.outreachId, by: "outreach", candidates: [], reasons: ["A reply in the thread of your outreach"] };

  const byContact = candidates.filter((c) => c.contactEmails.includes(mail.fromEmail));
  if (byContact.length) return settle(byContact, text, "contact", `From ${mail.fromEmail}, a contact on this application`);
  const outByContact = outreach.filter((o) => o.toEmail === mail.fromEmail);
  if (outByContact.length === 1) return { applicationId: outByContact[0].applicationId, outreachId: outByContact[0].outreachId, by: "outreach", candidates: [], reasons: [`From ${mail.fromEmail}, whom you wrote to`] };

  const domain = baseDomain(domainOf(mail.fromEmail));
  if (!FREEMAIL_DOMAINS.has(domain) && !isAtsDomain(domain)) {
    const byDomain = candidates.filter((c) => c.domains.includes(domain));
    if (byDomain.length) return settle(byDomain, text, "domain", `From the company's own domain (${domain})`);
  }

  // By name: in an ATS email the company is named in the text; from anyone
  // else, only a name in the subject counts (a newsletter may mention anyone).
  const where = isAtsDomain(domain) ? text : mail.subject;
  const byName = candidates.filter((c) => c.names.some((n) => mentionsName(where, n)));
  if (byName.length) {
    const name = byName[0].names.find((n) => mentionsName(where, n)) ?? "the company";
    return settle(byName, text, "name", isAtsDomain(domain) ? `${domain} email naming ${name}` : `Subject names ${name}`);
  }
  return none;
}

// --- suggested status --------------------------------------------------------------

/** How far along a stage is. Custom stages count as just after Applied. */
const RANK: Record<string, number> = {
  discovered: 0,
  shortlisted: 1,
  interested: 1,
  preparing: 2,
  ready_for_review: 3,
  applied: 4,
  outreach_sent: 4,
  assessment: 5,
  interview: 6,
  offer: 7,
};

export type SuggestedStatusKey = "applied" | "assessment" | "interview" | "offer" | "rejected";

/**
 * The stage an email suggests moving to, or null when it would not move the
 * application forward (or it's already closed). Never applied by itself.
 */
export function suggestedStatus(kind: MailKind, current: { system_key: string | null; is_closed: boolean }): SuggestedStatusKey | null {
  if (current.is_closed) return null;
  const rank = current.system_key ? (RANK[current.system_key] ?? 4) : 4;
  switch (kind) {
    case "rejection":
      return "rejected";
    case "offer":
      return rank < 7 ? "offer" : null;
    case "interview":
      return rank < 6 ? "interview" : null;
    case "assessment":
      return rank < 5 ? "assessment" : null;
    case "received":
      return rank < 4 ? "applied" : null;
    default:
      return null;
  }
}

/** A person worth keeping as a contact: a named sender at a company, not a robot or an ATS. */
export function contactFromSender(from: { name: string | null; email: string }): { name: string; email: string } | null {
  const domain = domainOf(from.email);
  if (!from.name || isRobotAddress(from.email) || isAtsDomain(domain)) return null;
  const name = from.name.replace(/\s*\(.*?\)\s*/g, " ").replace(/\s+(via|from|at)\s+.+$/i, "").trim();
  if (name.length < 2 || /@/.test(name)) return null;
  return { name: name.slice(0, 200), email: from.email };
}
