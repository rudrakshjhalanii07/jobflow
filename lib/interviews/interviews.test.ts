import { describe, expect, it } from "vitest";
import type { ExperienceEntry } from "@/lib/materials/experience";
import { convert, daysUntil, formatMoney, homeCurrency, offerSchema, offerTotals, parseRates, prepFacts } from "./schema";

const entry = (id: string, e: Partial<ExperienceEntry>): ExperienceEntry => ({
  id,
  kind: "role",
  title: "Engineer",
  organization: null,
  location: null,
  start_date: null,
  end_date: null,
  is_current: false,
  summary: null,
  highlights: [],
  technologies: [],
  url: null,
  position: 0,
  ...e,
});

describe("prepFacts", () => {
  const entries = [
    entry("a", { title: "Backend engineer", organization: "Acme", technologies: ["postgresql"], highlights: ["Cut query time by 40% in PostgreSQL", "Ran the on-call rota"] }),
    entry("b", { title: "Side project", technologies: ["react"], highlights: ["Built a React dashboard"] }),
    entry("c", { title: "Writer", highlights: ["Wrote docs"] }),
  ];
  const stack = new Map<string, "core" | "secondary" | "learning" | "excluded">([
    ["react", "core"],
    ["go", "excluded"],
  ]);
  const facts = prepFacts({
    jobTechs: [{ slug: "postgresql" }, { slug: "react" }, { slug: "go" }, { slug: "kubernetes", optional: true }],
    entries,
    stack,
  });
  it("marks which of the posting's technologies are yours (excluded counts as not)", () => {
    expect(facts.stack).toEqual([
      { slug: "postgresql", yours: null },
      { slug: "react", yours: "core" },
      { slug: "go", yours: null },
      { slug: "kubernetes", yours: null },
    ]);
  });
  it("quotes stories from entries that cover the stack, with their matching highlights", () => {
    expect(facts.stories.map((s) => s.entryId)).toEqual(["a", "b"]);
    expect(facts.stories[0].highlights).toEqual(["Cut query time by 40% in PostgreSQL"]);
  });
  it("lists required technologies no entry covers as gaps; optional ones aren't gaps", () => {
    expect(facts.gaps).toEqual(["go"]);
  });
});

describe("offers", () => {
  it("annualises base pay and adds bonus, equity and signing", () => {
    expect(offerTotals({ currency: "INR", base_amount: 200000, base_period: "month", bonus_amount: 300000, signing_bonus: 100000, equity_annual_value: null })).toEqual({
      currency: "INR",
      annualBase: 2400000,
      recurring: 2700000,
      firstYear: 2800000,
      hourlyAssumed: false,
    });
    expect(offerTotals({ currency: "USD", base_amount: 50, base_period: "hour", bonus_amount: null, signing_bonus: null, equity_annual_value: 1000 })).toMatchObject({
      annualBase: 104000,
      recurring: 105000,
      hourlyAssumed: true,
    });
  });
  it("converts only with a rate you gave", () => {
    const rates = parseRates({ rate_USD: "84.5", rate_EUR: "-1", rate_xx: "3", other: "2" }, "INR");
    expect([...rates]).toEqual([
      ["INR", 1],
      ["USD", 84.5],
    ]);
    expect(convert(100, "USD", rates)).toBe(8450);
    expect(convert(100, "EUR", rates)).toBeNull();
    expect(convert(100, "INR", rates)).toBe(100);
  });
  it("compares in the currency most offers use", () => {
    expect(homeCurrency([{ currency: "USD" }, { currency: "INR" }, { currency: "INR" }])).toBe("INR");
    expect(homeCurrency([])).toBe("INR");
  });
  it("validates the form: currency code, required base, plain numbers with separators", () => {
    const base = { applicationId: "11111111-1111-4111-8111-111111111111", currency: "usd", baseAmount: "1,20,000", basePeriod: "year", status: "pending" };
    const ok = offerSchema.safeParse(base);
    expect(ok.success && ok.data).toMatchObject({ currency: "USD", baseAmount: 120000, bonusAmount: null, startDate: null });
    expect(offerSchema.safeParse({ ...base, baseAmount: "" }).success).toBe(false);
    expect(offerSchema.safeParse({ ...base, currency: "rupees" }).success).toBe(false);
    expect(offerSchema.safeParse({ ...base, bonusAmount: "-5" }).success).toBe(false);
    expect(offerSchema.safeParse({ ...base, decisionDeadline: "next week" }).success).toBe(false);
  });
  it("counts days to a deadline and formats money", () => {
    expect(daysUntil("2026-12-16", "2026-12-13")).toBe(3);
    expect(daysUntil("2026-12-12", "2026-12-13")).toBe(-1);
    expect(formatMoney(2400000, "INR")).toMatch(/2,400,000/);
  });
});
