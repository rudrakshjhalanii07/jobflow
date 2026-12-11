// Board verification and the activation policy (docs/ARCHITECTURE.md,
// "Verification and activation", confirmed by the owner 2026-12-09).
//
// A board is ACTIVE (collected automatically) only when all hold:
//   - its API answers with live postings;
//   - company identity and board ownership are confirmed by two independent
//     signals: (1) it is linked from the company's own site or from the
//     company's own hiring post, and (2) the board's name or slug matches
//     the company;
//   - at least one live posting is both relevant (technical fit) and open to
//     the owner (eligibility). One is enough.
// Otherwise:
//   - one identity signal only (incl. slug guesses), with a relevant and
//     open posting -> REVIEW (the owner decides);
//   - both signals, nothing relevant and open -> DORMANT (re-checked monthly);
//   - anything else is not stored as a board (the lead records why).

import { ADAPTERS } from "@/lib/collectors";
import { getJson } from "@/lib/collectors/http";
import type { CollectContext } from "@/lib/collectors/types";
import type { NormalizedJobInput } from "@/lib/ingestion/schema";
import { boardConfig, boardKey, namesMatch, type AtsRef } from "./ats";
import type { Screening } from "./screen";

export type FoundVia =
  | { method: "hn_post"; url: string; postedByCompany: boolean }
  | { method: "careers_page"; url: string; companySite: string }
  | { method: "slug_guess"; url: null };

export type BoardStatus = "active" | "review" | "dormant";

export type ScreenedPosting = { job: NormalizedJobInput; screening: Screening | null };

export type Verification = {
  ref: AtsRef;
  key: string;
  /** The API answered with postings we could read. */
  live: boolean;
  /** The board's own name, when the ATS reports one (Greenhouse). */
  boardName: string | null;
  signals: { ownership: string | null; name: string | null };
  postings: number;
  strong: number;
  kept: number;
  /** Strong postings, for the report and the board's evidence. */
  examples: { title: string; location: string | null; relevance: string; eligibility: string | null; url: string | null }[];
  decision: BoardStatus | "discard";
  confidence: "high" | "medium" | "low";
  reasons: string[];
  /** Every posting with its screening, so an activated board can be ingested without fetching again. */
  screened: ScreenedPosting[];
  config: Record<string, string>;
  error?: string;
};

export function ownershipSignal(via: FoundVia): string | null {
  if (via.method === "careers_page") return `Linked from the company's own site (${via.url})`;
  if (via.method === "hn_post" && via.postedByCompany) return `Linked in the company's own hiring post (${via.url})`;
  return null;
}

export function nameSignal(companyName: string, ref: AtsRef, boardName: string | null, website?: string | null): string | null {
  if (boardName && namesMatch(companyName, boardName)) return `Board name "${boardName}" matches ${companyName}`;
  if (namesMatch(companyName, ref.slug)) return `Board "${ref.slug}" matches ${companyName}`;
  if (website) {
    try {
      const label = new URL(website).hostname.replace(/^www\./, "").split(".")[0];
      if (label.length >= 3 && namesMatch(label, ref.slug)) return `Board "${ref.slug}" matches the company's domain`;
    } catch {
      // ignore
    }
  }
  return null;
}

/** The activation policy as a pure function of the evidence. */
export function decide(input: { live: boolean; ownership: string | null; name: string | null; strong: number }): {
  decision: BoardStatus | "discard";
  confidence: "high" | "medium" | "low";
  reasons: string[];
} {
  const reasons: string[] = [];
  if (!input.live) return { decision: "discard", confidence: "low", reasons: ["The board has no live postings"] };
  const both = Boolean(input.ownership && input.name);
  if (both && input.strong > 0) {
    return { decision: "active", confidence: "high", reasons: [`Identity confirmed twice; ${input.strong} relevant posting(s) open to you`] };
  }
  if (both) return { decision: "dormant", confidence: "high", reasons: ["Identity confirmed; no relevant posting open to you right now"] };
  if (!input.ownership) reasons.push("Not linked from the company's own site or post");
  if (!input.name) reasons.push("Board name does not match the company");
  if (input.strong > 0) {
    return { decision: "review", confidence: input.ownership || input.name ? "medium" : "low", reasons: [...reasons, `${input.strong} relevant posting(s) open to you`] };
  }
  return { decision: "discard", confidence: "low", reasons: [...reasons, "No relevant posting open to you"] };
}

async function greenhouseName(slug: string, ctx: CollectContext): Promise<string | null> {
  try {
    const body = (await getJson(`https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(slug)}`, ctx, "not found")) as { name?: unknown };
    return typeof body?.name === "string" ? body.name : null;
  } catch {
    return null;
  }
}

export async function verifyBoard(
  ref: AtsRef,
  lead: { name: string; website?: string | null },
  via: FoundVia,
  ctx: { fetch: typeof fetch; timeoutMs: number },
  screen: (job: NormalizedJobInput) => Screening | null,
): Promise<Verification> {
  const key = boardKey(ref);
  const config = boardConfig(ref, lead.name);
  const collectCtx: CollectContext = { fetch: ctx.fetch, signal: AbortSignal.timeout(ctx.timeoutMs) };
  const base = { ref, key, config, boardName: null as string | null, postings: 0, strong: 0, kept: 0, examples: [], screened: [] };

  let jobs: NormalizedJobInput[];
  let reportedName: string | null = null;
  try {
    const batch = await ADAPTERS[ref.type].collect(config, collectCtx);
    jobs = batch.jobs;
    reportedName = batch.boardName ?? null;
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    return { ...base, live: false, signals: { ownership: null, name: null }, decision: "discard", confidence: "low", reasons: [error], error };
  }

  const boardName =
    reportedName ?? (ref.type === "greenhouse" ? await greenhouseName(ref.slug, { fetch: ctx.fetch, signal: AbortSignal.timeout(ctx.timeoutMs) }) : null);
  const signals = { ownership: ownershipSignal(via), name: nameSignal(lead.name, ref, boardName, lead.website) };

  const screened = jobs.map((job) => ({ job, screening: screen(job) }));
  const strongOnes = screened.filter((s) => s.screening?.strong);
  const v = decide({ live: jobs.length > 0, ...signals, strong: strongOnes.length });
  return {
    ...base,
    boardName,
    live: jobs.length > 0,
    signals,
    postings: jobs.length,
    strong: strongOnes.length,
    kept: screened.filter((s) => s.screening?.keep).length,
    examples: strongOnes.slice(0, 5).map((s) => ({
      title: String(s.job.title),
      location: (s.job.location as string | undefined) ?? null,
      relevance: s.screening!.relevance,
      eligibility: s.screening!.eligibility,
      url: (s.job.sourceUrl as string | undefined) ?? null,
    })),
    screened,
    ...v,
  };
}
