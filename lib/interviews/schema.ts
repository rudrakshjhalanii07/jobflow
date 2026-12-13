// Interviews and offers (Phase 5F): validation for every write, the prep
// sheet JobFlow assembles from your library, and the offer comparison.
// Pure and unit-tested.

import { z } from "zod";
import { EMPLOYMENT_TYPES, WORKPLACE_TYPES } from "@/lib/domain";
import { entryText, technologiesOf } from "@/lib/materials/grounding";
import type { ExperienceEntry } from "@/lib/materials/experience";
import { rankEntries } from "@/lib/materials/templates";

const blank = (v: unknown) => (v === undefined || v === null || (typeof v === "string" && v.trim() === "") ? null : v);
const optionalText = (max: number) => z.preprocess(blank, z.string().trim().max(max, `Keep it under ${max} characters`).nullable());

// --- prep sheet ------------------------------------------------------------------

export const prepSchema = z.object({
  applicationId: z.uuid(),
  research: optionalText(20_000),
  questionsToAsk: optionalText(10_000),
  notes: optionalText(20_000),
});
export type PrepInput = z.infer<typeof prepSchema>;

/** Notes on one interview round (its date's note: who, format, what they asked, how it went). */
export const roundNoteSchema = z.object({ reminderId: z.uuid(), note: optionalText(4000) });

export type StackItem = { slug: string; yours: "core" | "secondary" | "learning" | null };
export type Story = { entryId: string; title: string; organization: string | null; matched: string[]; highlights: string[] };
export type PrepFacts = { stack: StackItem[]; stories: Story[]; gaps: string[] };

/**
 * What to revise, assembled from facts only: the posting's stack against
 * yours, and the library entries (with their own highlights, quoted as you
 * wrote them) that cover most of it. Gaps are the posting's technologies you
 * have no entry for. Nothing here is written by JobFlow.
 */
export function prepFacts(input: {
  jobTechs: { slug: string; optional?: boolean }[];
  entries: ExperienceEntry[];
  stack: Map<string, "core" | "secondary" | "learning" | "excluded">;
  maxStories?: number;
}): PrepFacts {
  const required = input.jobTechs.filter((t) => !t.optional).map((t) => t.slug);
  const all = input.jobTechs.map((t) => t.slug);
  const stack: StackItem[] = all.map((slug) => {
    const c = input.stack.get(slug);
    return { slug, yours: c && c !== "excluded" ? c : null };
  });
  const ranked = rankEntries(input.entries, all).filter((r) => r.matched.length > 0);
  const stories: Story[] = ranked.slice(0, input.maxStories ?? 4).map(({ entry, matched }) => {
    const want = new Set(matched);
    const highlights = entry.highlights.filter((h) => [...technologiesOf(h)].some((s) => want.has(s)));
    return { entryId: entry.id, title: entry.title, organization: entry.organization, matched, highlights: (highlights.length ? highlights : entry.highlights).slice(0, 3) };
  });
  const covered = new Set(input.entries.flatMap((e) => [...technologiesOf(entryText(e), e.technologies)]));
  const gaps = required.filter((s) => !covered.has(s));
  return { stack, stories, gaps };
}

// --- offers ------------------------------------------------------------------------

export const OFFER_STATUSES = ["pending", "negotiating", "accepted", "declined", "expired"] as const;
export type OfferStatus = (typeof OFFER_STATUSES)[number];
export const OFFER_STATUS_LABELS: Record<OfferStatus, string> = {
  pending: "Deciding",
  negotiating: "Negotiating",
  accepted: "Accepted",
  declined: "Declined",
  expired: "Expired",
};

export const BASE_PERIODS = ["year", "month", "hour"] as const;
export type BasePeriod = (typeof BASE_PERIODS)[number];
export const BASE_PERIOD_LABELS: Record<BasePeriod, string> = { year: "per year", month: "per month", hour: "per hour" };
/** Full-time hours in a year (40 × 52), used only to put an hourly rate next to yearly ones; shown as an assumption. */
export const HOURS_PER_YEAR = 2080;

const money = z.preprocess(
  (v) => (v === undefined || v === null ? null : typeof v === "string" ? v.replace(/[,\s_]/g, "") || null : v),
  z.coerce.number({ error: "Enter a number" }).min(0, "Can't be negative").max(1e12, "Too large").nullable(),
);
const day = z.preprocess(blank, z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter a date").nullable());

export const offerSchema = z.object({
  applicationId: z.uuid(),
  currency: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{3}$/, "Use a three-letter code, e.g. INR or USD"),
  baseAmount: money.refine((v) => v !== null, "Enter the base pay"),
  basePeriod: z.enum(BASE_PERIODS),
  bonusAmount: money,
  signingBonus: money,
  equitySummary: optionalText(500),
  equityAnnualValue: money,
  benefits: optionalText(4000),
  workplaceType: z.preprocess(blank, z.enum(WORKPLACE_TYPES).nullable()),
  location: optionalText(200),
  employmentType: z.preprocess(blank, z.enum(EMPLOYMENT_TYPES).nullable()),
  startDate: day,
  decisionDeadline: day,
  receivedOn: day,
  status: z.enum(OFFER_STATUSES),
  notes: optionalText(10_000),
});
export type OfferInput = z.infer<typeof offerSchema>;

export type OfferMoney = {
  currency: string;
  base_amount: number;
  base_period: string;
  bonus_amount: number | null;
  signing_bonus: number | null;
  equity_annual_value: number | null;
};

export type OfferTotals = {
  currency: string;
  annualBase: number;
  /** Base + yearly bonus + your yearly equity estimate: what repeats each year. */
  recurring: number;
  /** Recurring + signing bonus. */
  firstYear: number;
  hourlyAssumed: boolean;
};

export function offerTotals(o: OfferMoney): OfferTotals {
  const base = Number(o.base_amount);
  const annualBase = o.base_period === "month" ? base * 12 : o.base_period === "hour" ? base * HOURS_PER_YEAR : base;
  const recurring = annualBase + Number(o.bonus_amount ?? 0) + Number(o.equity_annual_value ?? 0);
  return { currency: o.currency, annualBase, recurring, firstYear: recurring + Number(o.signing_bonus ?? 0), hourlyAssumed: o.base_period === "hour" };
}

/** Rates typed on the comparison page: 1 unit of the key currency = `rate` of the home currency. */
export function parseRates(params: Record<string, string | string[] | undefined>, home: string): Map<string, number> {
  const rates = new Map<string, number>([[home, 1]]);
  for (const [k, v] of Object.entries(params)) {
    const m = /^rate_([A-Z]{3})$/.exec(k);
    const n = Number(Array.isArray(v) ? v[0] : v);
    if (m && m[1] !== home && Number.isFinite(n) && n > 0 && n < 1e7) rates.set(m[1], n);
  }
  return rates;
}

/** An amount in the home currency, or null when you haven't given that currency's rate. JobFlow never looks rates up. */
export function convert(amount: number, currency: string, rates: Map<string, number>): number | null {
  const r = rates.get(currency);
  return r === undefined ? null : amount * r;
}

/** The currency most offers are in: the one the comparison converts to. */
export function homeCurrency(offers: { currency: string }[], fallback = "INR"): string {
  const counts = new Map<string, number>();
  for (const o of offers) counts.set(o.currency, (counts.get(o.currency) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? fallback;
}

export function formatMoney(amount: number, currency: string): string {
  try {
    return new Intl.NumberFormat("en", { style: "currency", currency, maximumFractionDigits: 0 }).format(amount);
  } catch {
    return `${currency} ${Math.round(amount).toLocaleString("en")}`;
  }
}

/** Whole days from today to a deadline day (negative when passed). */
export function daysUntil(day: string, today: string): number {
  return Math.round((Date.parse(`${day.slice(0, 10)}T00:00:00Z`) - Date.parse(`${today.slice(0, 10)}T00:00:00Z`)) / 86_400_000);
}
