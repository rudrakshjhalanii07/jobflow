// The daily digest email: what changed since the last one. Pure and
// unit-tested; lib/digest/service.ts gathers the data, GET /api/digest serves
// the result, and the Apps Script in integrations/daily-digest emails it to
// your own address.

export type DigestJob = { id: string; title: string; company: string; location: string | null; relevance: string | null };
export type DigestFollowUp = { id: string; kind: string; title: string; dueAt: string; overdue: boolean; context: string; href: string };
export type DigestMail = { id: string; subject: string; from: string; decision: string };
export type DigestOffer = { applicationId: string; employer: string; deadline: string; days: number };
export type DigestLinkCheck = { closed: number; reopened: number; flagged: number } | null;

export type DigestData = {
  since: string;
  appUrl: string;
  timeZone: string | null;
  jobs: { total: number; items: DigestJob[] };
  followUps: DigestFollowUp[];
  interviews: DigestFollowUp[];
  mail: DigestMail[];
  offers: DigestOffer[];
  linkCheck: DigestLinkCheck;
};

export type Digest = { empty: boolean; subject: string; text: string; html: string; counts: Record<string, number> };

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

function when(iso: string, timeZone: string | null): string {
  try {
    return new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: timeZone ?? "UTC" }).format(new Date(iso));
  } catch {
    return new Date(iso).toISOString().slice(0, 16).replace("T", " ");
  }
}

const RELEVANCE: Record<string, string> = { highly_relevant: "highly relevant", relevant: "relevant" };

type Line = { text: string; href?: string; note?: string };
type Section = { title: string; lines: Line[]; more?: Line };

export function buildDigest(d: DigestData): Digest {
  const url = (path: string) => `${d.appUrl.replace(/\/+$/, "")}${path}`;
  const sections: Section[] = [];
  const counts = {
    jobs: d.jobs.total,
    followUps: d.followUps.length,
    interviews: d.interviews.length,
    mail: d.mail.length,
    offers: d.offers.length,
    closed: d.linkCheck?.closed ?? 0,
  };

  if (d.interviews.length) {
    sections.push({ title: "Interviews in the next two days", lines: d.interviews.map((i) => ({ text: `${i.title}: ${i.context}`, note: when(i.dueAt, d.timeZone), href: url(i.href) })) });
  }
  if (d.offers.length) {
    sections.push({
      title: "Offers waiting for your answer",
      lines: d.offers.map((o) => ({ text: o.employer, note: o.days < 0 ? "answer date passed" : o.days === 0 ? "answer today" : `answer in ${plural(o.days, "day")}`, href: url(`/applications/${o.applicationId}#offer`) })),
    });
  }
  if (d.followUps.length) {
    sections.push({
      title: "Follow-ups due",
      lines: d.followUps.map((f) => ({ text: `${f.title}: ${f.context}`, note: f.overdue ? "overdue" : "today", href: url(f.href) })),
      more: { text: "All follow-ups", href: url("/follow-ups") },
    });
  }
  if (d.mail.length) {
    sections.push({
      title: "Emails waiting for a decision",
      lines: d.mail.map((m) => ({ text: m.subject || "(no subject)", note: `${m.from}: ${m.decision}` })),
      more: { text: "Decide on Email updates", href: url("/inbox") },
    });
  }
  if (d.jobs.total) {
    sections.push({
      title: `New jobs for you (${d.jobs.total})`,
      lines: d.jobs.items.map((j) => ({ text: `${j.title}, ${j.company}`, note: [j.location, j.relevance && RELEVANCE[j.relevance]].filter(Boolean).join(" · ") || undefined, href: url(`/jobs/${j.id}`) })),
      more: d.jobs.total > d.jobs.items.length ? { text: `${d.jobs.total - d.jobs.items.length} more in Discover`, href: url("/jobs") } : undefined,
    });
  }
  if (d.linkCheck && d.linkCheck.closed + d.linkCheck.reopened > 0) {
    sections.push({
      title: "Hacker News link check",
      lines: [
        {
          text: [d.linkCheck.closed && `${plural(d.linkCheck.closed, "job")} closed (post deleted or filled, or the posting is gone)`, d.linkCheck.reopened && `${plural(d.linkCheck.reopened, "job")} reopened`]
            .filter(Boolean)
            .join("; "),
        },
      ],
    });
  }

  const empty = sections.length === 0;
  const headline = [
    counts.interviews && plural(counts.interviews, "interview"),
    counts.offers && plural(counts.offers, "offer") + " to answer",
    counts.followUps && plural(counts.followUps, "follow-up") + " due",
    counts.mail && plural(counts.mail, "email") + " to decide",
    counts.jobs && plural(counts.jobs, "new job"),
  ].filter(Boolean) as string[];
  const subject = empty ? "JobFlow: nothing new today" : `JobFlow: ${headline.join(", ")}`;

  const text = [
    empty ? "Nothing new since the last digest." : null,
    ...sections.map((s) =>
      [
        s.title.toUpperCase(),
        ...s.lines.map((l) => `- ${l.text}${l.note ? ` (${l.note})` : ""}${l.href ? `\n  ${l.href}` : ""}`),
        s.more ? `${s.more.text}: ${s.more.href}` : null,
      ]
        .filter(Boolean)
        .join("\n"),
    ),
    `Open JobFlow: ${url("/")}`,
    "JobFlow never sends, submits or moves anything for you. This digest goes only to you.",
  ]
    .filter(Boolean)
    .join("\n\n");

  const link = (l: Line) => (l.href ? `<a href="${escapeHtml(l.href)}" style="color:#2f5a3e">${escapeHtml(l.text)}</a>` : escapeHtml(l.text));
  const html = [
    `<div style="font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;font-size:14px;line-height:1.5;color:#1f2420;max-width:600px">`,
    empty ? `<p>Nothing new since the last digest.</p>` : "",
    ...sections.map(
      (s) =>
        `<h2 style="font-size:15px;margin:20px 0 6px">${escapeHtml(s.title)}</h2><ul style="margin:0;padding-left:18px">${s.lines
          .map((l) => `<li style="margin:4px 0">${link(l)}${l.note ? ` <span style="color:#6b716c">· ${escapeHtml(l.note)}</span>` : ""}</li>`)
          .join("")}</ul>${s.more ? `<p style="margin:6px 0 0">${link(s.more)}</p>` : ""}`,
    ),
    `<p style="margin-top:24px;color:#6b716c;font-size:12px"><a href="${escapeHtml(url("/"))}" style="color:#6b716c">Open JobFlow</a>. JobFlow never sends, submits or moves anything for you. This digest goes only to you.</p>`,
    `</div>`,
  ].join("");

  return { empty, subject, text, html, counts };
}
