// Company resolver: lead -> verified ATS boards (docs/ARCHITECTURE.md,
// "Company resolver"). In order:
//   1. ATS links written in the company's own post;
//   2. the company's own site: homepage -> careers page -> board link or embed;
//   3. fallback only when 1 and 2 found no board: guess slugs from the name
//      and domain and ask the ATS APIs. A guess is never trusted on its own:
//      at best it goes to review.

import { normalizeCompanyName } from "@/lib/ingestion/normalize";
import type { NormalizedJobInput } from "@/lib/ingestion/schema";
import { boardKey, slugGuesses, type AtsRef, type AtsType } from "./ats";
import { scanCompanySite } from "./careers";
import type { Screening } from "./screen";
import type { CompanyLead } from "./types";
import { decide, verifyBoard, type FoundVia, type Verification } from "./verify";
import type { WebContext } from "./web";

export type LeadResolution = {
  lead: CompanyLead;
  boards: Verification[];
  outcome: "resolved" | "no_board";
  steps: string[];
};

const GUESS_TYPES: AtsType[] = ["ashby", "greenhouse", "lever"];

/** Merge leads that name the same company (a company can post twice). */
export function mergeLeads(leads: CompanyLead[]): CompanyLead[] {
  const byName = new Map<string, CompanyLead>();
  for (const lead of leads) {
    const key = normalizeCompanyName(lead.name) || lead.name.toLowerCase();
    const prev = byName.get(key);
    if (!prev) {
      byName.set(key, { ...lead, ats: [...lead.ats], contacts: { ...lead.contacts, emails: [...lead.contacts.emails] } });
      continue;
    }
    const keys = new Set(prev.ats.map(boardKey));
    for (const r of lead.ats) if (!keys.has(boardKey(r))) prev.ats.push(r);
    prev.website ??= lead.website;
    prev.contacts.emails = [...new Set([...prev.contacts.emails, ...lead.contacts.emails])];
  }
  return [...byName.values()];
}

export async function resolveLead(
  lead: CompanyLead,
  web: WebContext,
  screen: (job: NormalizedJobInput) => Screening | null,
  options: { guess?: boolean } = {},
): Promise<LeadResolution> {
  const steps: string[] = [];
  const boards: Verification[] = [];
  const tried = new Set<string>();
  const ctx = { fetch: web.fetch, timeoutMs: web.timeoutMs * 2 };

  const verify = async (ref: AtsRef, via: FoundVia) => {
    const key = boardKey(ref);
    if (tried.has(key)) return;
    tried.add(key);
    web.requests += ref.type === "greenhouse" ? 2 : 1;
    const v = await verifyBoard(ref, lead, via, ctx, screen);
    boards.push(v);
    steps.push(`${key}: ${v.decision}${v.error ? ` (${v.error})` : ` (${v.postings} postings, ${v.strong} relevant and open)`}`);
  };

  // 1. Links in the company's own post.
  for (const ref of lead.ats) await verify(ref, { method: "hn_post", url: lead.evidenceUrl, postedByCompany: lead.postedByCompany });

  // 2. The company's own site.
  if (lead.website && !boards.some((b) => b.decision === "active")) {
    const scan = await scanCompanySite(lead.website, web);
    steps.push(`site ${new URL(lead.website).hostname}: read ${scan.pagesRead.length} page(s)${scan.notes.length ? `; ${scan.notes.join("; ")}` : ""}`);
    for (const ref of scan.boards) {
      const key = boardKey(ref);
      if (tried.has(key)) {
        // Already verified from the post; the site is a second ownership source, which only helps a board in review.
        const prev = boards.find((b) => b.key === key);
        if (prev && !prev.signals.ownership) {
          prev.signals.ownership = `Linked from the company's own site (${scan.foundOn.get(key)})`;
          Object.assign(prev, decide({ live: prev.live, ...prev.signals, strong: prev.strong }));
        }
        continue;
      }
      await verify(ref, { method: "careers_page", url: scan.foundOn.get(key) ?? lead.website, companySite: lead.website });
    }
  }

  // 3. Slug guesses, only when nothing pointed at a board at all.
  if (options.guess !== false && boards.length === 0) {
    const guesses = slugGuesses(lead.name, lead.website ? new URL(lead.website).hostname : null).slice(0, 2);
    for (const slug of guesses) for (const type of GUESS_TYPES) await verify({ type, slug }, { method: "slug_guess", url: null });
  }

  const kept = boards.filter((b) => b.decision !== "discard");
  return { lead, boards, outcome: kept.length ? "resolved" : "no_board", steps };
}

/** Run `fn` over `items` with at most `limit` at once, stopping new work after `deadline`. */
export async function pool<T, R>(items: T[], limit: number, deadline: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  let next = 0;
  const worker = async () => {
    while (next < items.length && Date.now() < deadline) {
      const item = items[next++];
      out.push(await fn(item));
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}
